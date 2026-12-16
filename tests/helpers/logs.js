import { vi } from 'vitest';
import { openLogsDatabase } from '../../src/logs/database.js';
import { LogsStore } from '../../src/logs/store.js';
import { GUILD_A, USER_ID, fakeMember } from './fakes.js';
import { FakeCollector } from './lootInteraction.js';

export const DEV_ROLE_ID = '500000000000000012';
export const LOGS_GUILD = { ...GUILD_A, logsRoleIds: [GUILD_A.officerRoleId, DEV_ROLE_ID] };

export const REPORT_CODE = 'aB3dE5fG7hJ9kL1m';
// 2026-12-11 14:40 UTC, in milliseconds.
export const REPORT_START_MS = 1_797_000_000_000;

// Thrall's gear at each Onyxia pull: 7 of the 10 enchantable slots enchanted (missing legs, wrists
// and hands), a sharpening stone on the main hand and an unenchanted off hand.
function thrallGear() {
  const gear = Array.from({ length: 19 }, (_, slot) => ({ id: 1000 + slot }));
  gear[3] = { id: 0 }; // no shirt
  gear[0].permanentEnchant = 2543;
  gear[1].permanentEnchant = 925;
  gear[2].permanentEnchant = 2606;
  gear[4].permanentEnchant = 1891;
  gear[7].permanentEnchant = 911;
  gear[14].permanentEnchant = 849;
  gear[15].permanentEnchant = 1900;
  gear[15].temporaryEnchant = 2506;
  return gear;
}

// What the Warcraft Logs API returns for the sample report: two Onyxia pulls (a wipe, then a
// kill) around trash, and three players, two of them named Thrall on different servers.
export const RAW_REPORT = {
  code: REPORT_CODE,
  title: 'Onyxia night',
  startTime: REPORT_START_MS,
  endTime: REPORT_START_MS + 600_000,
  zone: { id: 1001, name: "Onyxia's Lair" },
  fights: [
    { id: 1, encounterID: 0, name: 'Trash', kill: null, startTime: 0, endTime: 20_000 },
    { id: 2, encounterID: 1084, name: 'Onyxia', kill: false, startTime: 60_000, endTime: 120_000 },
    { id: 3, encounterID: 0, name: 'Trash', kill: null, startTime: 130_000, endTime: 140_000 },
    { id: 5, encounterID: 1084, name: 'Onyxia', kill: true, startTime: 300_000, endTime: 500_000 },
  ],
  actors: [
    { id: 10, name: 'Thrall', server: 'Forever', subType: 'Warrior' },
    { id: 11, name: 'Jaina', server: 'Forever', subType: 'Mage' },
    { id: 12, name: 'Thrall', server: 'Otherrealm', subType: 'Shaman' },
  ],
};

export const RAW_CASTS = [
  // A potion 10 seconds before the first pull, during trash: counts toward that pull.
  { type: 'cast', timestamp: 50_000, sourceID: 10, abilityGameID: 17534, fight: 3 },
  { type: 'begincast', timestamp: 100_000, sourceID: 10, abilityGameID: 17534, fight: 2 },
  { type: 'cast', timestamp: 100_000, sourceID: 10, abilityGameID: 17534, fight: 2 },
  // A flask during the first trash: only counts for the whole raid.
  { type: 'cast', timestamp: 10_000, sourceID: 11, abilityGameID: 17628, fight: 1 },
  { type: 'cast', timestamp: 400_000, sourceID: 11, abilityGameID: 17531, fight: 5 },
  // Not a consumable.
  { type: 'cast', timestamp: 400_000, sourceID: 11, abilityGameID: 99_999, fight: 5 },
];

export const RAW_COMBATANT_INFO = [
  {
    type: 'combatantinfo',
    fight: 2,
    sourceID: 10,
    auras: [{ ability: 17626, name: 'Flask of the Titans' }, { ability: 1234 }],
    gear: thrallGear(),
  },
  {
    type: 'combatantinfo',
    fight: 5,
    sourceID: 10,
    auras: [{ ability: 17626 }, { ability: 17538 }],
    gear: thrallGear(),
  },
  // A second snapshot of the same player and pull is ignored.
  { type: 'combatantinfo', fight: 5, sourceID: 10, auras: [{ ability: 11405 }], gear: [] },
  {
    type: 'combatantinfo',
    fight: 2,
    sourceID: 11,
    auras: [{ ability: 17628 }],
    gear: [{ id: 2000 }],
  },
  {
    type: 'combatantinfo',
    fight: 5,
    sourceID: 11,
    auras: [{ ability: 17628 }, { ability: 18194 }],
    gear: [{ id: 2000, permanentEnchant: 2544 }],
  },
  // Trash fights have no snapshot the bot uses.
  { type: 'combatantinfo', fight: 3, sourceID: 11, auras: [{ ability: 17531 }], gear: [] },
];

// A fake WarcraftLogsClient serving the sample report.
export function fakeApi({
  report = RAW_REPORT,
  casts = RAW_CASTS,
  info = RAW_COMBATANT_INFO,
} = {}) {
  return {
    getReport: vi.fn(async () => report),
    getEvents: vi.fn(async (_code, { dataType }) => (dataType === 'Casts' ? casts : info)),
  };
}

export function memoryLogsStore() {
  return new LogsStore(openLogsDatabase(':memory:'));
}

// A /logs interaction from a member holding `roles`. `message` is the message every reply
// returns; its awaitMessageComponent resolves with `button` (set via `pressButton`).
export function fakeLogsInteraction({
  store,
  api = fakeApi(),
  options,
  roles = [GUILD_A.officerRoleId],
  guildConfig = LOGS_GUILD,
}) {
  const collectors = [];
  let pending = null;
  const message = {
    id: '600000000000000001',
    createMessageComponentCollector: vi.fn(() => {
      const collector = new FakeCollector();
      collectors.push(collector);
      return collector;
    }),
    awaitMessageComponent: vi.fn(
      () =>
        new Promise((resolve, reject) => {
          pending = { resolve, reject };
        }),
    ),
  };
  const interaction = {
    id: '400000000000000001',
    commandName: 'logs',
    user: { id: USER_ID },
    client: { logs: { store, api } },
    options,
    replied: false,
    deferred: false,
    reply: vi.fn(() => {
      interaction.replied = true;
      return Promise.resolve({ resource: { message } });
    }),
    deferReply: vi.fn(() => {
      interaction.deferred = true;
      return Promise.resolve();
    }),
    editReply: vi.fn(() => {
      interaction.replied = true;
      return Promise.resolve(message);
    }),
    followUp: vi.fn(() => Promise.resolve(message)),
    respond: vi.fn(() => Promise.resolve()),
  };
  const member = fakeMember(USER_ID, roles);
  const context = { guild: { id: guildConfig.id, name: 'Guild A' }, member, guildConfig };
  return {
    interaction,
    context,
    message,
    collectors,
    // Waits until the command is waiting for a button, then answers with `button` (or a timeout
    // when it is null).
    async pressButton(button) {
      await vi.waitFor(() => {
        if (!pending) throw new Error('Not waiting for a button yet');
      });
      if (button) pending.resolve(button);
      else pending.reject(new Error('time'));
    },
  };
}
