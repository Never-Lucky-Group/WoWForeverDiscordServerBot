import { openSqliteDatabase, transaction } from '../lib/sqlite.js';

// Schema migrations, applied in order by openSqliteDatabase(). Append new migrations to the end and
// never edit one that has shipped.
const MIGRATIONS = [
  `
  -- One imported Warcraft Logs report. AUTOINCREMENT so a deleted report's number is never reused:
  -- a delete prompt left open must not act on a newer report.
  CREATE TABLE reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    code TEXT NOT NULL,              -- Warcraft Logs report code
    title TEXT NOT NULL,
    zone TEXT,
    started_at INTEGER NOT NULL,     -- Unix seconds
    ended_at INTEGER NOT NULL,       -- Unix seconds
    imported_by TEXT NOT NULL,       -- Discord user ID
    imported_at INTEGER NOT NULL,    -- Unix seconds
    UNIQUE (guild_id, code)
  );
  CREATE INDEX reports_guild ON reports (guild_id, started_at);

  -- A boss pull. pull counts the pulls of the same boss in the report from 1.
  CREATE TABLE fights (
    report_id INTEGER NOT NULL REFERENCES reports (id) ON DELETE CASCADE,
    fight_id INTEGER NOT NULL,       -- Warcraft Logs fight ID
    encounter_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    kill INTEGER NOT NULL,
    pull INTEGER NOT NULL,
    start_ms INTEGER NOT NULL,       -- milliseconds from the report start
    end_ms INTEGER NOT NULL,
    PRIMARY KEY (report_id, fight_id)
  );

  CREATE TABLE players (
    report_id INTEGER NOT NULL REFERENCES reports (id) ON DELETE CASCADE,
    actor_id INTEGER NOT NULL,       -- Warcraft Logs actor ID, unique within the report
    name TEXT NOT NULL,
    server TEXT,
    class TEXT,
    PRIMARY KEY (report_id, actor_id)
  );
  CREATE INDEX players_name ON players (name COLLATE NOCASE);

  -- One use (cast) of a consumable. fight_id is Warcraft Logs' fight, which may be trash.
  CREATE TABLE consumable_uses (
    report_id INTEGER NOT NULL REFERENCES reports (id) ON DELETE CASCADE,
    fight_id INTEGER,
    actor_id INTEGER NOT NULL,
    spell_id INTEGER NOT NULL,
    timestamp_ms INTEGER NOT NULL
  );
  CREATE INDEX consumable_uses_report ON consumable_uses (report_id, actor_id);

  -- A consumable buff, or a temporary weapon enchant (weapon = 1, spell_id is the enchant ID), a
  -- player had at the start of a boss pull.
  CREATE TABLE pull_auras (
    report_id INTEGER NOT NULL,
    fight_id INTEGER NOT NULL,
    actor_id INTEGER NOT NULL,
    spell_id INTEGER NOT NULL,
    weapon INTEGER NOT NULL,
    PRIMARY KEY (report_id, fight_id, actor_id, spell_id, weapon),
    FOREIGN KEY (report_id, fight_id) REFERENCES fights (report_id, fight_id) ON DELETE CASCADE
  );

  -- An equipped item at the start of a boss pull. slot is the index in Warcraft Logs' gear list.
  CREATE TABLE pull_gear (
    report_id INTEGER NOT NULL,
    fight_id INTEGER NOT NULL,
    actor_id INTEGER NOT NULL,
    slot INTEGER NOT NULL,
    item_id INTEGER NOT NULL,
    permanent_enchant INTEGER,
    temporary_enchant INTEGER,
    PRIMARY KEY (report_id, fight_id, actor_id, slot),
    FOREIGN KEY (report_id, fight_id) REFERENCES fights (report_id, fight_id) ON DELETE CASCADE
  );
  `,
];

// Opens (creating if needed) the logs database at `filePath` and brings its schema up to date.
// Pass ':memory:' for a throwaway database.
export function openLogsDatabase(filePath) {
  return openSqliteDatabase(filePath, MIGRATIONS, 'logs');
}

export { transaction };
