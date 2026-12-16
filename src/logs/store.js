import { transaction } from './database.js';

// Uses this long before a boss pull starts count toward that pull, so pre-pull potions and
// last-second buffs are included.
export const PREPULL_MS = 30_000;
const SEARCH_LIMIT = 25;

const REPORT_COLUMNS = `
  r.id, r.code, r.title, r.zone, r.started_at AS startedAt, r.ended_at AS endedAt,
  r.imported_by AS importedBy, r.imported_at AS importedAt`;

const FIGHT_COLUMNS = `
  f.fight_id AS fightId, f.encounter_id AS encounterId, f.name, f.kill, f.pull,
  f.start_ms AS startMs, f.end_ms AS endMs`;

// All reads and writes of imported Warcraft Logs data. Report methods are scoped to one Discord
// guild; the others take a report ID the caller got from a guild-scoped method. Times are Unix
// seconds unless they end in Ms. Booleans are stored and returned as 0 or 1.
//
// A scope selects the boss pulls a query covers: { fightIds } for some pulls, or null for the whole
// report (every use, trash included; buffs and gear only exist for boss pulls).
export class LogsStore {
  constructor(db) {
    this.db = db;
  }

  // Stores the output of fetchReport(), replacing the guild's earlier import of the same report.
  // Returns { reportId, replacedId } (replacedId is null when it was not imported before).
  saveReport({ guildId, importedBy, data, now = nowSeconds() }) {
    return transaction(this.db, () => {
      const previous = this.findReportByCode(guildId, data.report.code);
      if (previous) this.db.prepare('DELETE FROM reports WHERE id = ?').run(previous.id);

      const { report } = data;
      const { lastInsertRowid } = this.db
        .prepare(
          `INSERT INTO reports
             (guild_id, code, title, zone, started_at, ended_at, imported_by, imported_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          guildId,
          report.code,
          report.title,
          report.zone,
          report.startedAt,
          report.endedAt,
          importedBy,
          now,
        );
      const reportId = Number(lastInsertRowid);

      const insertFight = this.db.prepare(
        `INSERT INTO fights (report_id, fight_id, encounter_id, name, kill, pull, start_ms, end_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const fight of data.fights) {
        insertFight.run(
          reportId,
          fight.fightId,
          fight.encounterId,
          fight.name,
          fight.kill ? 1 : 0,
          fight.pull,
          fight.startMs,
          fight.endMs,
        );
      }

      const insertPlayer = this.db.prepare(
        'INSERT OR IGNORE INTO players (report_id, actor_id, name, server, class) VALUES (?, ?, ?, ?, ?)',
      );
      for (const player of data.players) {
        insertPlayer.run(reportId, player.actorId, player.name, player.server, player.className);
      }

      const insertUse = this.db.prepare(
        `INSERT INTO consumable_uses (report_id, fight_id, actor_id, spell_id, timestamp_ms)
         VALUES (?, ?, ?, ?, ?)`,
      );
      for (const use of data.uses) {
        insertUse.run(reportId, use.fightId, use.actorId, use.spellId, use.timestampMs);
      }

      const insertAura = this.db.prepare(
        `INSERT OR IGNORE INTO pull_auras (report_id, fight_id, actor_id, spell_id, weapon)
         VALUES (?, ?, ?, ?, ?)`,
      );
      for (const aura of data.auras) {
        insertAura.run(reportId, aura.fightId, aura.actorId, aura.spellId, aura.weapon ? 1 : 0);
      }

      const insertGear = this.db.prepare(
        `INSERT OR IGNORE INTO pull_gear
           (report_id, fight_id, actor_id, slot, item_id, permanent_enchant, temporary_enchant)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const item of data.gear) {
        insertGear.run(
          reportId,
          item.fightId,
          item.actorId,
          item.slot,
          item.itemId,
          item.permanentEnchant,
          item.temporaryEnchant,
        );
      }

      return { reportId, replacedId: previous?.id ?? null };
    });
  }

  findReportByCode(guildId, code) {
    return (
      this.db
        .prepare(`SELECT ${REPORT_COLUMNS} FROM reports r WHERE r.guild_id = ? AND r.code = ?`)
        .get(guildId, code) ?? null
    );
  }

  getReport(guildId, reportId) {
    return (
      this.db
        .prepare(`SELECT ${REPORT_COLUMNS} FROM reports r WHERE r.guild_id = ? AND r.id = ?`)
        .get(guildId, reportId) ?? null
    );
  }

  // The most recent report by raid start, or null.
  latestReport(guildId) {
    return (
      this.db
        .prepare(
          `SELECT ${REPORT_COLUMNS} FROM reports r WHERE r.guild_id = ?
           ORDER BY r.started_at DESC, r.id DESC LIMIT 1`,
        )
        .get(guildId) ?? null
    );
  }

  // Every report, newest raid first, with its numbers of boss pulls, kills and players.
  listReports(guildId) {
    return this.db
      .prepare(
        `SELECT ${REPORT_COLUMNS},
           (SELECT COUNT(*) FROM fights f WHERE f.report_id = r.id) AS pullCount,
           (SELECT COUNT(*) FROM fights f WHERE f.report_id = r.id AND f.kill = 1) AS killCount,
           (SELECT COUNT(*) FROM players p WHERE p.report_id = r.id) AS playerCount
         FROM reports r WHERE r.guild_id = ?
         ORDER BY r.started_at DESC, r.id DESC`,
      )
      .all(guildId);
  }

  // Deletes a report and everything imported with it. Returns whether it existed.
  deleteReport(guildId, reportId) {
    const { changes } = this.db
      .prepare('DELETE FROM reports WHERE guild_id = ? AND id = ?')
      .run(guildId, reportId);
    return changes > 0;
  }

  // Deletes every report, in every guild, whose raid started before `cutoff`. Returns how many.
  deleteReportsBefore(cutoff) {
    return Number(this.db.prepare('DELETE FROM reports WHERE started_at < ?').run(cutoff).changes);
  }

  // The report's bosses in the order first pulled: [{ encounterId, name, pulls, kills }].
  bosses(reportId) {
    return this.db
      .prepare(
        `SELECT encounter_id AS encounterId, name, COUNT(*) AS pulls, SUM(kill) AS kills
         FROM fights WHERE report_id = ?
         GROUP BY encounter_id ORDER BY MIN(start_ms)`,
      )
      .all(reportId);
  }

  // The report's boss pulls in order, only those of `encounterId` if given.
  pulls(reportId, encounterId = null) {
    return this.db
      .prepare(
        `SELECT ${FIGHT_COLUMNS} FROM fights f
         WHERE f.report_id = ? AND (? IS NULL OR f.encounter_id = ?)
         ORDER BY f.start_ms`,
      )
      .all(reportId, encounterId, encounterId);
  }

  getPull(reportId, fightId) {
    return (
      this.db
        .prepare(`SELECT ${FIGHT_COLUMNS} FROM fights f WHERE f.report_id = ? AND f.fight_id = ?`)
        .get(reportId, fightId) ?? null
    );
  }

  // Players whose name contains `text`, for autocomplete.
  searchPlayers(reportId, text) {
    return this.db
      .prepare(
        `SELECT DISTINCT name FROM players
         WHERE report_id = ? AND name LIKE ? ESCAPE '\\'
         ORDER BY name COLLATE NOCASE LIMIT ?`,
      )
      .all(reportId, `%${escapeLike(text)}%`, SEARCH_LIMIT)
      .map((row) => row.name);
  }

  // Players named `name` (any case, with or without -Server).
  findPlayers(reportId, name) {
    const [character, server] = splitName(name);
    return this.db
      .prepare(
        `SELECT actor_id AS actorId, name, server, class AS className FROM players
         WHERE report_id = ? AND name = ? COLLATE NOCASE
           AND (? IS NULL OR server = ? COLLATE NOCASE)
         ORDER BY actor_id`,
      )
      .all(reportId, character, server, server);
  }

  findPlayerById(reportId, actorId) {
    return (
      this.db
        .prepare(
          `SELECT actor_id AS actorId, name, server, class AS className FROM players
           WHERE report_id = ? AND actor_id = ?`,
        )
        .get(reportId, actorId) ?? null
    );
  }

  // Consumable uses per player and spell in `scope`, optionally for one player:
  // [{ actorId, name, server, className, spellId, uses }].
  consumableUses(reportId, scope, actorId = null) {
    const { clause, params } = useFilter(scope);
    return this.db
      .prepare(
        `SELECT u.actor_id AS actorId, p.name, p.server, p.class AS className,
                u.spell_id AS spellId, COUNT(*) AS uses
         FROM consumable_uses u
         JOIN players p ON p.report_id = u.report_id AND p.actor_id = u.actor_id
         WHERE u.report_id = ? AND (? IS NULL OR u.actor_id = ?) ${clause}
         GROUP BY u.actor_id, u.spell_id`,
      )
      .all(reportId, actorId, actorId, ...params);
  }

  // How many pulls in `scope` each player had each consumable buff or weapon enchant at the start
  // of: [{ actorId, name, server, className, spellId, weapon, pulls }].
  pullBuffs(reportId, scope, actorId = null) {
    const { clause, params } = fightFilter(scope, 'a.fight_id');
    return this.db
      .prepare(
        `SELECT a.actor_id AS actorId, p.name, p.server, p.class AS className,
                a.spell_id AS spellId, a.weapon, COUNT(*) AS pulls
         FROM pull_auras a
         JOIN players p ON p.report_id = a.report_id AND p.actor_id = a.actor_id
         WHERE a.report_id = ? ${clause} AND (? IS NULL OR a.actor_id = ?)
         GROUP BY a.actor_id, a.spell_id, a.weapon`,
      )
      .all(reportId, ...params, actorId, actorId);
  }

  // How many pulls in `scope` each player was present for (had gear recorded):
  // Map of actorId → pulls.
  pullsPresent(reportId, scope) {
    const { clause, params } = fightFilter(scope, 'g.fight_id');
    const rows = this.db
      .prepare(
        `SELECT g.actor_id AS actorId, COUNT(DISTINCT g.fight_id) AS pulls
         FROM pull_gear g WHERE g.report_id = ? ${clause}
         GROUP BY g.actor_id`,
      )
      .all(reportId, ...params);
    return new Map(rows.map((row) => [row.actorId, row.pulls]));
  }

  // The last pull in `scope` the player was present for, or null.
  lastPullWithGear(reportId, actorId, scope) {
    const { clause, params } = fightFilter(scope, 'f.fight_id');
    return (
      this.db
        .prepare(
          `SELECT ${FIGHT_COLUMNS} FROM fights f
           WHERE f.report_id = ? ${clause}
             AND EXISTS (SELECT 1 FROM pull_gear g
                         WHERE g.report_id = f.report_id AND g.fight_id = f.fight_id
                           AND g.actor_id = ?)
           ORDER BY f.start_ms DESC LIMIT 1`,
        )
        .get(reportId, ...params, actorId) ?? null
    );
  }

  // The player's gear at the start of a pull, by slot:
  // [{ slot, itemId, permanentEnchant, temporaryEnchant }].
  gear(reportId, fightId, actorId) {
    return this.db
      .prepare(
        `SELECT slot, item_id AS itemId, permanent_enchant AS permanentEnchant,
                temporary_enchant AS temporaryEnchant
         FROM pull_gear WHERE report_id = ? AND fight_id = ? AND actor_id = ?
         ORDER BY slot`,
      )
      .all(reportId, fightId, actorId);
  }
}

// SQL limiting a fight ID column to the scope's pulls.
function fightFilter(scope, column) {
  if (!scope) return { clause: '', params: [] };
  return { clause: `AND ${column} IN (${placeholders(scope.fightIds)})`, params: scope.fightIds };
}

// SQL limiting consumable uses (alias u) to the scope's pulls, by time: from PREPULL_MS before a
// pull starts until it ends. A use is counted once even if two pulls' windows overlap.
function useFilter(scope) {
  if (!scope) return { clause: '', params: [] };
  return {
    clause: `AND EXISTS (SELECT 1 FROM fights f
                         WHERE f.report_id = u.report_id
                           AND f.fight_id IN (${placeholders(scope.fightIds)})
                           AND u.timestamp_ms BETWEEN f.start_ms - ${PREPULL_MS} AND f.end_ms)`,
    params: scope.fightIds,
  };
}

// "Name-Server" → ['Name', 'Server']; "Name" → ['Name', null].
function splitName(text) {
  const value = text.trim();
  const dash = value.indexOf('-');
  if (dash <= 0) return [value, null];
  return [value.slice(0, dash), value.slice(dash + 1) || null];
}

function placeholders(values) {
  return values.map(() => '?').join(', ') || 'NULL';
}

function escapeLike(text) {
  return text.replace(/[\\%_]/g, (character) => `\\${character}`);
}

function nowSeconds() {
  return Math.floor(Date.now() / 1000);
}
