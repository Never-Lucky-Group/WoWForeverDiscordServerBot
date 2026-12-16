import { describe, expect, it } from 'vitest';
import { fetchReport } from '../src/logs/importer.js';
import { purgeOldReports, RETENTION_SECONDS } from '../src/logs/retention.js';
import { GUILD_A, GUILD_B, USER_ID } from './helpers/fakes.js';
import { REPORT_CODE, REPORT_START_MS, fakeApi, memoryLogsStore } from './helpers/logs.js';

const START = REPORT_START_MS / 1000;

describe('fetchReport', () => {
  it('reads boss pulls, players, consumable uses, buffs and gear', async () => {
    const api = fakeApi();
    const data = await fetchReport(api, REPORT_CODE);

    expect(data.report).toEqual({
      code: REPORT_CODE,
      title: 'Onyxia night',
      zone: "Onyxia's Lair",
      startedAt: START,
      endedAt: START + 600,
    });
    expect(data.fights).toEqual([
      expect.objectContaining({ fightId: 2, encounterId: 1084, pull: 1, kill: false }),
      expect.objectContaining({ fightId: 5, encounterId: 1084, pull: 2, kill: true }),
    ]);
    expect(data.players.map((player) => player.actorId)).toEqual([10, 11, 12]);
    // Only casts of known consumables, not cast bars or other spells.
    expect(data.uses).toHaveLength(4);
    expect(data.uses[0]).toEqual({ fightId: 3, actorId: 10, spellId: 17534, timestampMs: 50_000 });

    // Asks for casts of the known consumables only.
    const castsCall = api.getEvents.mock.calls.find(([, options]) => options.dataType === 'Casts');
    expect(castsCall[1]).toMatchObject({ startTime: 0, endTime: 600_000 });
    expect(castsCall[1].filter).toMatch(/^ability\.id IN \(\d+(, \d+)*\)$/);

    // One snapshot per player and boss pull; the duplicate and the trash snapshot are ignored.
    const thrallPull5 = data.auras.filter((aura) => aura.actorId === 10 && aura.fightId === 5);
    expect(thrallPull5).toEqual([
      { fightId: 5, actorId: 10, spellId: 17626, weapon: false },
      { fightId: 5, actorId: 10, spellId: 17538, weapon: false },
      { fightId: 5, actorId: 10, spellId: 2506, weapon: true },
    ]);
    expect(data.auras.some((aura) => aura.fightId === 3)).toBe(false);
    // The empty shirt slot is skipped.
    expect(data.gear.filter((item) => item.actorId === 10 && item.fightId === 2)).toHaveLength(18);
  });

  it('skips combatant info when the report has no boss pulls', async () => {
    const api = fakeApi({
      report: {
        code: REPORT_CODE,
        title: '',
        startTime: REPORT_START_MS,
        endTime: REPORT_START_MS + 1000,
        zone: null,
        fights: [],
        actors: [],
      },
    });
    const data = await fetchReport(api, REPORT_CODE);
    expect(data.fights).toEqual([]);
    expect(api.getEvents).toHaveBeenCalledTimes(1);
  });
});

async function storeWithReport(guildId = GUILD_A.id) {
  const store = memoryLogsStore();
  const data = await fetchReport(fakeApi(), REPORT_CODE);
  const { reportId } = store.saveReport({ guildId, importedBy: USER_ID, data, now: START + 3600 });
  return { store, reportId, data };
}

describe('LogsStore', () => {
  it('stores a report and lists it with its counts', async () => {
    const { store, reportId } = await storeWithReport();
    expect(store.listReports(GUILD_A.id)).toEqual([
      expect.objectContaining({
        id: reportId,
        code: REPORT_CODE,
        zone: "Onyxia's Lair",
        startedAt: START,
        importedBy: USER_ID,
        pullCount: 2,
        killCount: 1,
        playerCount: 3,
      }),
    ]);
    expect(store.latestReport(GUILD_A.id).id).toBe(reportId);
    expect(store.listReports(GUILD_B.id)).toEqual([]);
    expect(store.getReport(GUILD_B.id, reportId)).toBeNull();
  });

  it('replaces an earlier import of the same report', async () => {
    const { store, reportId, data } = await storeWithReport();
    const result = store.saveReport({ guildId: GUILD_A.id, importedBy: USER_ID, data });
    expect(result.replacedId).toBe(reportId);
    expect(result.reportId).not.toBe(reportId);
    expect(store.listReports(GUILD_A.id)).toHaveLength(1);
    expect(store.consumableUses(result.reportId, null)).toHaveLength(3);
    // The old rows are gone.
    expect(store.consumableUses(reportId, null)).toEqual([]);
  });

  it('keeps the same report separately for each server', async () => {
    const { store, data } = await storeWithReport();
    const other = store.saveReport({ guildId: GUILD_B.id, importedBy: USER_ID, data });
    expect(other.replacedId).toBeNull();
    expect(store.listReports(GUILD_A.id)).toHaveLength(1);
  });

  it('lists bosses and pulls in order', async () => {
    const { store, reportId } = await storeWithReport();
    expect(store.bosses(reportId)).toEqual([
      { encounterId: 1084, name: 'Onyxia', pulls: 2, kills: 1 },
    ]);
    expect(store.pulls(reportId).map((pull) => pull.fightId)).toEqual([2, 5]);
    expect(store.pulls(reportId, 999)).toEqual([]);
    expect(store.getPull(reportId, 5)).toMatchObject({ pull: 2, kill: 1 });
    expect(store.getPull(reportId, 3)).toBeNull();
  });

  it('finds players by name, with or without the server', async () => {
    const { store, reportId } = await storeWithReport();
    expect(store.findPlayers(reportId, 'jaina')).toEqual([
      { actorId: 11, name: 'Jaina', server: 'Forever', className: 'Mage' },
    ]);
    expect(store.findPlayers(reportId, 'Thrall').map((player) => player.actorId)).toEqual([10, 12]);
    expect(store.findPlayers(reportId, 'thrall-otherrealm').map((p) => p.actorId)).toEqual([12]);
    expect(store.findPlayers(reportId, 'Arthas')).toEqual([]);
    expect(store.searchPlayers(reportId, 'th')).toEqual(['Thrall']);
    expect(store.searchPlayers(reportId, '%')).toEqual([]);
  });

  it('counts consumable uses for the whole raid, a boss or a pull', async () => {
    const { store, reportId } = await storeWithReport();
    const uses = (scope, actorId) =>
      store
        .consumableUses(reportId, scope, actorId)
        .map((row) => [row.actorId, row.spellId, row.uses])
        .sort((a, b) => a[0] - b[0] || a[1] - b[1]);

    expect(uses(null)).toEqual([
      [10, 17534, 2],
      [11, 17531, 1],
      [11, 17628, 1],
    ]);
    // The potion 10 seconds before the first pull counts; the flask during early trash does not.
    expect(uses({ fightIds: [2, 5] })).toEqual([
      [10, 17534, 2],
      [11, 17531, 1],
    ]);
    expect(uses({ fightIds: [5] })).toEqual([[11, 17531, 1]]);
    expect(uses(null, 11)).toEqual([
      [11, 17531, 1],
      [11, 17628, 1],
    ]);
  });

  it('counts buffs at pulls and the pulls each player was present for', async () => {
    const { store, reportId } = await storeWithReport();
    const thrall = store
      .pullBuffs(reportId, null, 10)
      .map((row) => [row.spellId, row.weapon, row.pulls])
      .sort((a, b) => a[0] - b[0]);
    expect(thrall).toEqual([
      [2506, 1, 2],
      [17538, 0, 1],
      [17626, 0, 2],
    ]);
    expect(store.pullBuffs(reportId, { fightIds: [2] }, 10)).toHaveLength(2);
    expect(store.pullsPresent(reportId, null)).toEqual(
      new Map([
        [10, 2],
        [11, 2],
      ]),
    );
    expect(store.pullsPresent(reportId, { fightIds: [5] }).get(10)).toBe(1);
  });

  it("finds a player's gear at their last pull in scope", async () => {
    const { store, reportId } = await storeWithReport();
    expect(store.lastPullWithGear(reportId, 10, null).fightId).toBe(5);
    expect(store.lastPullWithGear(reportId, 10, { fightIds: [2] }).fightId).toBe(2);
    expect(store.lastPullWithGear(reportId, 12, null)).toBeNull();
    const gear = store.gear(reportId, 5, 10);
    expect(gear).toHaveLength(18);
    expect(gear.find((item) => item.slot === 15)).toEqual({
      slot: 15,
      itemId: 1015,
      permanentEnchant: 1900,
      temporaryEnchant: 2506,
    });
  });

  it('deletes a report with everything imported with it', async () => {
    const { store, reportId } = await storeWithReport();
    expect(store.deleteReport(GUILD_B.id, reportId)).toBe(false);
    expect(store.deleteReport(GUILD_A.id, reportId)).toBe(true);
    expect(store.deleteReport(GUILD_A.id, reportId)).toBe(false);
    for (const table of ['fights', 'players', 'consumable_uses', 'pull_auras', 'pull_gear']) {
      expect(store.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n).toBe(0);
    }
  });
});

describe('purgeOldReports', () => {
  it(`deletes reports whose raid started more than ${RETENTION_SECONDS / 86400} days ago`, async () => {
    const { store } = await storeWithReport();
    const cutoffMs = (START + RETENTION_SECONDS) * 1000;
    expect(purgeOldReports(store, cutoffMs)).toBe(0);
    expect(purgeOldReports(store, cutoffMs + 1000)).toBe(1);
    expect(store.listReports(GUILD_A.id)).toEqual([]);
  });
});
