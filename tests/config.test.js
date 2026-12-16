import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ConfigError,
  loadBotConfig,
  loadEnv,
  loadWarcraftLogsEnv,
  parseBotConfig,
} from '../src/config.js';
import { GUILD_A, GUILD_B } from './helpers/fakes.js';

const validEnv = { DISCORD_TOKEN: 'token', DISCORD_CLIENT_ID: '123456789012345678' };

describe('loadEnv', () => {
  it('parses required values and applies defaults', () => {
    expect(loadEnv(validEnv)).toEqual({
      token: 'token',
      clientId: '123456789012345678',
      logLevel: 'info',
      configPath: 'config.json',
      lootDbPath: 'data/loot.sqlite',
      raidsDbPath: 'data/raids.sqlite',
      logsDbPath: 'data/logs.sqlite',
      raidHelperApiKeys: new Map(),
      warcraftLogs: null,
      version: 'dev',
    });
  });

  it('reads Raid-Helper API keys as a map of server ID to key', () => {
    const env = loadEnv({
      ...validEnv,
      RAID_HELPER_API_KEYS: `{"${GUILD_A.id}":" key-a ","${GUILD_B.id}":"key-b"}`,
    });
    expect(env.raidHelperApiKeys).toEqual(
      new Map([
        [GUILD_A.id, 'key-a'],
        [GUILD_B.id, 'key-b'],
      ]),
    );
    expect(loadEnv({ ...validEnv, RAID_HELPER_API_KEYS: '' }).raidHelperApiKeys).toEqual(new Map());
  });

  it.each([
    ['not JSON', '{oops', /JSON object/],
    ['a key that is not a server ID', '{"abc":"key"}', ConfigError],
    ['an empty API key', `{"${GUILD_A.id}":" "}`, /must not be empty/],
    ['a list', '["key"]', ConfigError],
  ])('rejects RAID_HELPER_API_KEYS that is %s', (_label, value, expected) => {
    expect(() => loadEnv({ ...validEnv, RAID_HELPER_API_KEYS: value })).toThrow(expected);
  });

  it('never puts an API key in the error message', () => {
    const error = (() => {
      try {
        loadEnv({ ...validEnv, RAID_HELPER_API_KEYS: '{"abc":"super-secret"}' });
      } catch (caught) {
        return caught;
      }
    })();
    expect(error.message).not.toContain('super-secret');
  });

  it('treats empty optional values as unset', () => {
    const env = loadEnv({ ...validEnv, LOG_LEVEL: '', BOT_CONFIG_PATH: '', LOOT_DB_PATH: '' });
    expect(env.logLevel).toBe('info');
    expect(env.configPath).toBe('config.json');
    expect(env.lootDbPath).toBe('data/loot.sqlite');
  });

  it('reads the Warcraft Logs API client, with default URLs', () => {
    const env = loadEnv({ ...validEnv, WCL_CLIENT_ID: ' id ', WCL_CLIENT_SECRET: 'secret' });
    expect(env.warcraftLogs).toEqual({
      clientId: 'id',
      clientSecret: 'secret',
      apiUrl: 'https://www.warcraftlogs.com/api/v2/client',
      tokenUrl: 'https://www.warcraftlogs.com/oauth/token',
    });
    const custom = loadEnv({
      ...validEnv,
      WCL_CLIENT_ID: 'id',
      WCL_CLIENT_SECRET: 'secret',
      WCL_API_URL: 'https://classic.warcraftlogs.com/api/v2/client',
    });
    expect(custom.warcraftLogs.apiUrl).toBe('https://classic.warcraftlogs.com/api/v2/client');
  });

  it('needs both the Warcraft Logs client ID and secret', () => {
    expect(() => loadEnv({ ...validEnv, WCL_CLIENT_ID: 'id' })).toThrow(/both WCL_CLIENT_ID/);
    expect(() => loadEnv({ ...validEnv, WCL_CLIENT_SECRET: 'secret' })).toThrow(ConfigError);
    expect(() =>
      loadEnv({ ...validEnv, WCL_CLIENT_ID: 'id', WCL_CLIENT_SECRET: 's', WCL_API_URL: 'nope' }),
    ).toThrow(ConfigError);
  });

  it('reads the release version, defaulting to dev when the image passed none', () => {
    expect(loadEnv({ ...validEnv, BOT_VERSION: '0.4.0' }).version).toBe('0.4.0');
    expect(loadEnv({ ...validEnv, BOT_VERSION: '' }).version).toBe('dev');
  });

  it('accepts overrides', () => {
    const env = loadEnv({ ...validEnv, LOG_LEVEL: 'debug', BOT_CONFIG_PATH: '/etc/bot.json' });
    expect(env.logLevel).toBe('debug');
    expect(env.configPath).toBe('/etc/bot.json');
  });

  it.each([
    ['missing token', { DISCORD_CLIENT_ID: validEnv.DISCORD_CLIENT_ID }],
    ['empty token', { ...validEnv, DISCORD_TOKEN: '' }],
    ['non-numeric client ID', { ...validEnv, DISCORD_CLIENT_ID: 'abc' }],
    ['unknown log level', { ...validEnv, LOG_LEVEL: 'verbose' }],
  ])('rejects %s', (_label, source) => {
    expect(() => loadEnv(source)).toThrow(ConfigError);
  });
});

describe('loadWarcraftLogsEnv', () => {
  it('reads the Warcraft Logs client without the Discord variables', () => {
    expect(loadWarcraftLogsEnv({ WCL_CLIENT_ID: 'id', WCL_CLIENT_SECRET: 'secret' })).toEqual({
      clientId: 'id',
      clientSecret: 'secret',
      apiUrl: 'https://www.warcraftlogs.com/api/v2/client',
      tokenUrl: 'https://www.warcraftlogs.com/oauth/token',
    });
  });

  it('returns null when no client is set', () => {
    expect(loadWarcraftLogsEnv({})).toBeNull();
  });

  it('rejects an ID without a secret', () => {
    expect(() => loadWarcraftLogsEnv({ WCL_CLIENT_ID: 'id' })).toThrow(ConfigError);
  });
});

describe('parseBotConfig', () => {
  it('returns the allowlist keyed by guild ID', () => {
    const config = parseBotConfig({ guilds: [GUILD_A, GUILD_B] });
    expect([...config.guilds.keys()]).toEqual([GUILD_A.id, GUILD_B.id]);
    expect(config.guilds.get(GUILD_A.id)).toEqual(GUILD_A);
  });

  it('allows the name to be omitted', () => {
    const config = parseBotConfig({
      guilds: [{ id: GUILD_A.id, officerRoleId: GUILD_A.officerRoleId }],
    });
    expect(config.guilds.get(GUILD_A.id)?.name).toBeUndefined();
  });

  it('rejects an empty allowlist', () => {
    expect(() => parseBotConfig({ guilds: [] })).toThrow(/At least one guild/);
  });

  it('rejects duplicate guild IDs', () => {
    expect(() => parseBotConfig({ guilds: [GUILD_A, GUILD_A] })).toThrow(/unique/);
  });

  it('rejects invalid IDs', () => {
    expect(() => parseBotConfig({ guilds: [{ ...GUILD_A, officerRoleId: 'Officer' }] })).toThrow(
      ConfigError,
    );
  });

  it('rejects the @everyone role as the Officer role', () => {
    expect(() => parseBotConfig({ guilds: [{ ...GUILD_A, officerRoleId: GUILD_A.id }] })).toThrow(
      /@everyone/,
    );
  });

  it('accepts an optional join role', () => {
    const joinRoleId = '400000000000000001';
    const config = parseBotConfig({ guilds: [{ ...GUILD_A, joinRoleId }, GUILD_B] });
    expect(config.guilds.get(GUILD_A.id)?.joinRoleId).toBe(joinRoleId);
    expect(config.guilds.get(GUILD_B.id)?.joinRoleId).toBeUndefined();
  });

  it('rejects the @everyone role as the join role', () => {
    expect(() => parseBotConfig({ guilds: [{ ...GUILD_A, joinRoleId: GUILD_A.id }] })).toThrow(
      /joinRoleId is the @everyone role/,
    );
  });

  it('rejects the Officer role as the join role', () => {
    expect(() =>
      parseBotConfig({ guilds: [{ ...GUILD_A, joinRoleId: GUILD_A.officerRoleId }] }),
    ).toThrow(/must not be the Officer role/);
  });

  describe('loot settings', () => {
    const lootRoleId = '500000000000000001';
    const raidReset = { weekday: 'wednesday', time: '04:00', timeZone: 'Europe/London' };

    it('accepts a loot role, raids and a raid reset', () => {
      const guild = { ...GUILD_A, lootRoleId, raids: ['Molten Core', 'Onyxia'], raidReset };
      expect(parseBotConfig({ guilds: [guild] }).guilds.get(GUILD_A.id)).toEqual(guild);
    });

    it('trims raid names', () => {
      const config = parseBotConfig({ guilds: [{ ...GUILD_A, raids: ['  Molten Core '] }] });
      expect(config.guilds.get(GUILD_A.id)?.raids).toEqual(['Molten Core']);
    });

    it.each([
      ['the @everyone role as the loot role', { lootRoleId: GUILD_A.id }, /@everyone/],
      [
        'the join role as the loot role',
        { lootRoleId, joinRoleId: lootRoleId },
        /must not be the join role/,
      ],
      ['an empty raid list', { raids: [] }, ConfigError],
      ['duplicate raids (any case)', { raids: ['Onyxia', 'onyxia'] }, /unique/],
      [
        'more than 25 raids',
        { raids: Array.from({ length: 26 }, (_, i) => `Raid ${i}`) },
        ConfigError,
      ],
      ['a raid name over 100 characters', { raids: ['x'.repeat(101)] }, ConfigError],
      ['an unknown weekday', { raidReset: { ...raidReset, weekday: 'tues' } }, ConfigError],
      ['a 12-hour time', { raidReset: { ...raidReset, time: '3:00 PM' } }, /24-hour/],
      ['an unknown time zone', { raidReset: { ...raidReset, timeZone: 'Mars/Base' } }, /IANA/],
    ])('rejects %s', (_label, extra, expected) => {
      expect(() => parseBotConfig({ guilds: [{ ...GUILD_A, ...extra }] })).toThrow(expected);
    });
  });

  describe('logs settings', () => {
    const devRoleId = '500000000000000012';

    it('accepts a list of roles that may use /logs', () => {
      const guild = { ...GUILD_A, logsRoleIds: [GUILD_A.officerRoleId, devRoleId] };
      expect(parseBotConfig({ guilds: [guild] }).guilds.get(GUILD_A.id)).toEqual(guild);
    });

    it.each([
      ['an empty list', { logsRoleIds: [] }, ConfigError],
      ['duplicate roles', { logsRoleIds: [devRoleId, devRoleId] }, /unique/],
      ['the @everyone role', { logsRoleIds: [GUILD_A.id] }, /@everyone/],
      [
        'the join role',
        { logsRoleIds: [devRoleId], joinRoleId: devRoleId },
        /must not include the join role/,
      ],
      ['an invalid ID', { logsRoleIds: ['Dev'] }, ConfigError],
    ])('rejects %s', (_label, extra, expected) => {
      expect(() => parseBotConfig({ guilds: [{ ...GUILD_A, ...extra }] })).toThrow(expected);
    });
  });

  it('rejects the old raidHelper block, which moved to /raidsetup', () => {
    expect(() => parseBotConfig({ guilds: [{ ...GUILD_A, raidHelper: { events: [] } }] })).toThrow(
      /raidHelper settings moved to \/raidsetup/,
    );
  });

  it('rejects unknown keys so typos are caught', () => {
    expect(() =>
      parseBotConfig({ guilds: [{ id: GUILD_A.id, officerRoleID: GUILD_A.officerRoleId }] }),
    ).toThrow(ConfigError);
  });
});

describe('loadBotConfig', () => {
  async function writeTempConfig(contents) {
    const dir = await mkdtemp(path.join(tmpdir(), 'bot-config-'));
    const file = path.join(dir, 'config.json');
    await writeFile(file, contents);
    return file;
  }

  it('reads and validates a config file', async () => {
    const file = await writeTempConfig(JSON.stringify({ guilds: [GUILD_A] }));
    const config = await loadBotConfig(file);
    expect(config.guilds.has(GUILD_A.id)).toBe(true);
  });

  it('explains how to create a missing config file', async () => {
    await expect(loadBotConfig('/nonexistent/config.json')).rejects.toThrow(/config.example.json/);
  });

  it('rejects invalid JSON', async () => {
    const file = await writeTempConfig('{ not json');
    await expect(loadBotConfig(file)).rejects.toThrow(/not valid JSON/);
  });
});
