import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import logs, { NOT_CONFIGURED_MESSAGE, UNAVAILABLE_MESSAGE } from '../src/commands/logs/logs.js';
import { NO_PERMISSION_MESSAGE } from '../src/handlers/commandInteraction.js';
import { INVALID_REPORT_MESSAGE } from '../src/logs/handlers/importReport.js';
import { fetchReport } from '../src/logs/importer.js';
import { WarcraftLogsError } from '../src/logs/wclClient.js';
import { GUILD_A, USER_ID, fakeMember } from './helpers/fakes.js';
import {
  DEV_ROLE_ID,
  LOGS_GUILD,
  REPORT_CODE,
  REPORT_START_MS,
  fakeApi,
  fakeLogsInteraction,
  memoryLogsStore,
} from './helpers/logs.js';
import { fakeComponent, fakeOptions, lastMessage } from './helpers/lootInteraction.js';

const INTERACTION_ID = '400000000000000001';

async function storeWithReport() {
  const store = memoryLogsStore();
  const data = await fetchReport(fakeApi(), REPORT_CODE);
  const { reportId } = store.saveReport({ guildId: GUILD_A.id, importedBy: USER_ID, data });
  return { store, reportId };
}

async function run(subcommand, values, { store, group, ...rest } = {}) {
  const setup = fakeLogsInteraction({
    store: store ?? (await storeWithReport()).store,
    options: fakeOptions(subcommand, values, { group }),
    ...rest,
  });
  await logs.execute(setup.interaction, setup.context);
  return { ...setup, sent: lastMessage(setup.interaction) };
}

describe('/logs definition', () => {
  it('registers as an Officer command with every subcommand', () => {
    const json = logs.data.toJSON();
    expect(json).toMatchObject({ name: 'logs', default_member_permissions: '0' });
    expect(json.options.map((option) => option.name)).toEqual([
      'import',
      'reports',
      'consumables',
      'enchants',
    ]);
  });
});

describe('/logs permissions', () => {
  const member = (roles) => fakeMember(USER_ID, roles);

  it('may be used by members with any of the logs roles', () => {
    expect(logs.canUse(member([GUILD_A.officerRoleId]), LOGS_GUILD)).toBe(true);
    expect(logs.canUse(member([DEV_ROLE_ID]), LOGS_GUILD)).toBe(true);
    expect(logs.canUse(member([]), LOGS_GUILD)).toBe(false);
  });

  it('may be used by Officers in a server without logs roles, to say it is not set up', async () => {
    expect(logs.canUse(member([GUILD_A.officerRoleId]), GUILD_A)).toBe(true);
    expect(logs.canUse(member([DEV_ROLE_ID]), GUILD_A)).toBe(false);
    const { sent } = await run('consumables', {}, { guildConfig: GUILD_A });
    expect(sent.content).toBe(NOT_CONFIGURED_MESSAGE);
  });

  it('refuses members without a logs role', async () => {
    const { sent } = await run('consumables', {}, { roles: [] });
    expect(sent.content).toBe(NO_PERMISSION_MESSAGE);
  });

  it('is off without a Warcraft Logs client or database', async () => {
    const { sent } = await run('consumables', {}, { api: null });
    expect(sent.content).toBe(UNAVAILABLE_MESSAGE);
    const setup = fakeLogsInteraction({ store: null, options: fakeOptions('consumables') });
    await logs.execute(setup.interaction, setup.context);
    expect(lastMessage(setup.interaction).content).toBe(UNAVAILABLE_MESSAGE);
  });
});

describe('/logs import', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(REPORT_START_MS + 24 * 3600_000);
  });
  afterEach(() => vi.useRealTimers());

  const ids = {
    confirm: `logs-import:confirm:${INTERACTION_ID}`,
    cancel: `logs-import:cancel:${INTERACTION_ID}`,
  };

  function startImport(
    store,
    { api, report = `https://forever.warcraftlogs.com/reports/${REPORT_CODE}` } = {},
  ) {
    const setup = fakeLogsInteraction({
      store,
      api: api ?? fakeApi(),
      options: fakeOptions('import', { report }),
    });
    const done = logs.execute(setup.interaction, setup.context);
    return { ...setup, done };
  }

  it('rejects text that is not a report', async () => {
    const { sent, interaction } = await run('import', { report: 'hello there' });
    expect(sent.content).toBe(INVALID_REPORT_MESSAGE);
    expect(interaction.client.logs.api.getReport).not.toHaveBeenCalled();
  });

  it('shows what it found and stores the report when Import is pressed', async () => {
    const store = memoryLogsStore();
    const setup = startImport(store);
    const button = fakeComponent(ids.confirm);
    await setup.pressButton(button);
    await setup.done;

    const preview = setup.interaction.editReply.mock.calls[0][0];
    expect(preview.content).toContain("**Onyxia night** · Onyxia's Lair");
    expect(preview.content).toContain('3 players · 4 consumable uses found');
    expect(preview.content).toContain('- Onyxia: 2 pulls, 1 kill');
    expect(store.listReports(GUILD_A.id)).toHaveLength(1);
    expect(button.update.mock.calls[0][0].content).toMatch(/^Imported the report as \*\*#1\*\*\./);
  });

  it('stores nothing when cancelled or when no one answers', async () => {
    const store = memoryLogsStore();
    const cancelled = startImport(store);
    const cancel = fakeComponent(ids.cancel);
    await cancelled.pressButton(cancel);
    await cancelled.done;
    expect(cancel.update.mock.calls[0][0].content).toMatch(/cancelled/);

    const ignored = startImport(store);
    await ignored.pressButton(null);
    await ignored.done;
    expect(lastMessage(ignored.interaction).content).toMatch(/in time/);
    expect(store.listReports(GUILD_A.id)).toEqual([]);
  });

  it('offers to replace a report imported before', async () => {
    const { store, reportId } = await storeWithReport();
    const setup = startImport(store, { report: REPORT_CODE });
    const button = fakeComponent(ids.confirm);
    await setup.pressButton(button);
    await setup.done;
    const preview = setup.interaction.editReply.mock.calls[0][0];
    expect(preview.content).toContain(`already imported as #${reportId}`);
    expect(preview.components[0].toJSON().components[0].label).toBe(`Replace #${reportId}`);
    expect(button.update.mock.calls[0][0].content).toContain(`replaces report #${reportId}`);
    expect(store.listReports(GUILD_A.id)).toHaveLength(1);
  });

  it('explains a private or missing report', async () => {
    const api = fakeApi();
    api.getReport.mockRejectedValueOnce(new WarcraftLogsError('nope', { kind: 'private' }));
    const { sent } = await run('import', { report: REPORT_CODE }, { api });
    expect(sent.content).toMatch(/is private/);
  });

  it('refuses a raid older than the retention period', async () => {
    vi.setSystemTime(REPORT_START_MS + 40 * 24 * 3600_000);
    const store = memoryLogsStore();
    const { sent } = await run('import', { report: REPORT_CODE }, { store });
    expect(sent.content).toMatch(/more than 28 days old/);
    expect(store.listReports(GUILD_A.id)).toEqual([]);
  });
});

describe('/logs consumables', () => {
  it('lists every player in the latest report, most uses first', async () => {
    const { sent } = await run('consumables', {});
    const lines = sent.content.split('\n');
    expect(lines[0]).toMatch(
      /^\*\*Consumables\*\* · whole raid · report #1 \(Onyxia's Lair, <t:\d+:d>\) · 2 players/,
    );
    // Equal uses are sorted by name.
    expect(lines[1]).toBe(
      '**Jaina** (Mage) · 2 uses: Flask of Supreme Power ×1, Major Mana Potion ×1 · at pulls: ' +
        'Flask of Supreme Power 2/2, Nightfin Soup 1/2',
    );
    expect(lines[2]).toBe(
      '**Thrall** (Warrior) · 2 uses: Major Healing Potion ×2 · at pulls: ' +
        'Flask of the Titans 2/2, Elixir of the Mongoose 1/2, Elemental Sharpening Stone 2/2',
    );
  });

  it("lists one player's consumables for one pull", async () => {
    const { sent } = await run('consumables', { player: 'jaina', pull: 5 });
    const lines = sent.content.split('\n');
    expect(lines[0]).toBe(
      "**Jaina-Forever** · consumables · Onyxia #2 (kill) · report #1 (Onyxia's Lair, " +
        `<t:${REPORT_START_MS / 1000}:d>): **1 use**, present at 1 boss pull.`,
    );
    expect(lines.slice(1)).toEqual([
      'Flask: **Flask of Supreme Power** · active at 1/1 pulls',
      'Potion: **Major Mana Potion** · used 1×',
      'Food: **Nightfin Soup** · active at 1/1 pulls',
    ]);
  });

  it('asks for the server when two players share a name', async () => {
    const { sent } = await run('consumables', { player: 'Thrall' });
    expect(sent.content).toMatch(/Thrall-Forever, Thrall-Otherrealm/);
  });

  it.each([
    [{ report: 99 }, /Report #99 was not found/],
    [{ boss: 1 }, /That boss is not in report #1/],
    [{ pull: 3 }, /That pull is not in report #1/],
    [{ player: 'Arthas' }, /No player named \*\*Arthas\*\*/],
  ])('explains invalid options %o', async (values, message) => {
    const { sent } = await run('consumables', values);
    expect(sent.content).toMatch(message);
  });

  it('says when nothing has been imported', async () => {
    const { sent } = await run('consumables', {}, { store: memoryLogsStore() });
    expect(sent.content).toMatch(/No reports have been imported yet/);
  });
});

describe('/logs enchants', () => {
  it("counts a player's enchanted slots and lists the missing ones", async () => {
    const { sent } = await run('enchants', { player: 'Thrall-Forever' });
    const lines = sent.content.split('\n');
    expect(lines[0]).toBe(
      '**Thrall-Forever** · enchants at **Onyxia #2 (kill)** (their last boss pull) · ' +
        `report #1 (Onyxia's Lair, <t:${REPORT_START_MS / 1000}:d>)`,
    );
    expect(lines[1]).toBe('**7 of 10** enchantable slots enchanted. Missing: Legs, Wrists, Hands.');
    expect(lines).toContain('Main hand · item 1015 · Crusader · Elemental Sharpening Stone');
    expect(lines).toContain('Legs · item 1006 · **no enchant**');
    expect(lines).toContain('Neck · item 1001 · Enchant #925');
    // The unenchanted off hand is not counted or shown.
    expect(lines.some((line) => line.startsWith('Off hand'))).toBe(false);
  });

  it('says when a player has no gear recorded', async () => {
    const { sent } = await run('enchants', { player: 'Thrall-Otherrealm' });
    expect(sent.content).toMatch(/No gear was recorded/);
  });
});

describe('/logs reports', () => {
  it('lists the imported reports', async () => {
    const { sent } = await run('list', {}, { group: 'reports' });
    expect(sent.content).toContain('**Warcraft Logs reports** (1)');
    expect(sent.content).toContain(`\`${REPORT_CODE}\``);
  });

  it('deletes a report after confirmation', async () => {
    const { store, reportId } = await storeWithReport();
    const setup = fakeLogsInteraction({
      store,
      options: fakeOptions('delete', { id: reportId }, { group: 'reports' }),
    });
    const done = logs.execute(setup.interaction, setup.context);
    setup.message.awaitMessageComponent.mockResolvedValueOnce(
      fakeComponent(`logs-delete:confirm:${INTERACTION_ID}`),
    );
    await done;
    expect(store.listReports(GUILD_A.id)).toEqual([]);
  });
});

describe('/logs autocomplete', () => {
  async function suggest(subcommand, focused, values = {}) {
    const { store } = await storeWithReport();
    const setup = fakeLogsInteraction({
      store,
      options: fakeOptions(subcommand, values, { focused }),
    });
    await logs.autocomplete(setup.interaction, setup.context);
    return setup.interaction.respond.mock.calls[0][0];
  }

  it('suggests reports, bosses, pulls and players', async () => {
    expect(await suggest('consumables', { name: 'report', value: 'ony' })).toEqual([
      { name: "#1 · 2026-12-11 · Onyxia's Lair · Onyxia night", value: 1 },
    ]);
    expect(await suggest('consumables', { name: 'boss', value: '' })).toEqual([
      { name: 'Onyxia · 2 pulls, 1 kill', value: 1084 },
    ]);
    expect(await suggest('consumables', { name: 'pull', value: 'kill' })).toEqual([
      { name: 'Onyxia #2 · kill · 3:20', value: 5 },
    ]);
    expect(await suggest('enchants', { name: 'player', value: 'ja' })).toEqual([
      { name: 'Jaina', value: 'Jaina' },
    ]);
  });
});
