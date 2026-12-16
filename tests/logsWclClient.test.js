import { describe, expect, it, vi } from 'vitest';
import { parseReportCode } from '../src/logs/reportUrl.js';
import { WarcraftLogsClient, WarcraftLogsError } from '../src/logs/wclClient.js';

const CODE = 'aB3dE5fG7hJ9kL1m';

describe('parseReportCode', () => {
  it.each([
    [CODE, CODE],
    [`  ${CODE} `, CODE],
    [`https://forever.warcraftlogs.com/reports/${CODE}`, CODE],
    [`https://www.warcraftlogs.com/reports/${CODE}#fight=5&type=damage-done`, CODE],
    [`https://classic.warcraftlogs.com/reports/${CODE}/`, CODE],
    [`https://warcraftlogs.com/reports/${CODE}?fight=last`, CODE],
  ])('reads %s', (text, expected) => {
    expect(parseReportCode(text)).toBe(expected);
  });

  it.each([
    [''],
    ['short'],
    ['not a code!'],
    [`https://example.com/reports/${CODE}`],
    [`https://warcraftlogs.com.evil.example/reports/${CODE}`],
    [`ftp://www.warcraftlogs.com/reports/${CODE}`],
    ['https://www.warcraftlogs.com/character/eu/realm/name'],
    [null],
  ])('rejects %s', (text) => {
    expect(parseReportCode(text)).toBeNull();
  });
});

function response(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  };
}

const URLS = { apiUrl: 'https://wcl.test/api/v2/client', tokenUrl: 'https://wcl.test/oauth/token' };

// A client whose fetch answers token requests with a token and API requests with `answers` in
// order.
function makeClient(answers, { now = () => 0 } = {}) {
  const queue = [...answers];
  const fetch = vi.fn(async (url) => {
    if (url === URLS.tokenUrl) return response({ access_token: 'token-1', expires_in: 3600 });
    const next = queue.shift();
    if (!next) throw new Error('Unexpected request');
    return next;
  });
  const client = new WarcraftLogsClient({
    clientId: 'id',
    clientSecret: 'secret',
    ...URLS,
    fetch,
    now,
  });
  return { client, fetch };
}

describe('WarcraftLogsClient', () => {
  it('signs in with client credentials and sends the token with queries', async () => {
    const { client, fetch } = makeClient([
      response({ data: { reportData: { report: { code: CODE, title: 'Raid', fights: [] } } } }),
    ]);

    const report = await client.getReport(CODE);

    expect(report).toMatchObject({ code: CODE, title: 'Raid', fights: [], actors: [] });
    const [tokenUrl, tokenInit] = fetch.mock.calls[0];
    expect(tokenUrl).toBe(URLS.tokenUrl);
    expect(tokenInit.headers.Authorization).toBe(
      `Basic ${Buffer.from('id:secret').toString('base64')}`,
    );
    expect(tokenInit.body).toBe('grant_type=client_credentials');
    const [apiUrl, apiInit] = fetch.mock.calls[1];
    expect(apiUrl).toBe(URLS.apiUrl);
    expect(apiInit.headers.Authorization).toBe('Bearer token-1');
    expect(JSON.parse(apiInit.body).variables).toEqual({ code: CODE });
  });

  it('reuses the token until shortly before it expires', async () => {
    let time = 0;
    const answer = () =>
      response({ data: { reportData: { report: { code: CODE, title: '', fights: [] } } } });
    const { client, fetch } = makeClient([answer(), answer(), answer()], { now: () => time });

    await client.getReport(CODE);
    time = 30 * 60_000;
    await client.getReport(CODE);
    time = 58 * 60_000;
    await client.getReport(CODE);

    const tokenRequests = fetch.mock.calls.filter(([url]) => url === URLS.tokenUrl);
    expect(tokenRequests).toHaveLength(2);
  });

  it('follows event pages until there is no next page', async () => {
    const page = (data, next) =>
      response({ data: { reportData: { report: { events: { data, nextPageTimestamp: next } } } } });
    const { client, fetch } = makeClient([page([{ a: 1 }], 500), page([{ a: 2 }], null)]);

    const events = await client.getEvents(CODE, {
      startTime: 0,
      endTime: 1000,
      dataType: 'Casts',
      filter: 'ability.id IN (1)',
    });

    expect(events).toEqual([{ a: 1 }, { a: 2 }]);
    const second = JSON.parse(fetch.mock.calls[2][1].body).variables;
    expect(second).toMatchObject({ startTime: 500, endTime: 1000, dataType: 'Casts' });
  });

  it.each([
    ['a missing report', { data: { reportData: { report: null } } }, 200, 'not-found'],
    [
      'a private report',
      { errors: [{ message: 'You do not have permission to view this report.' }] },
      200,
      'private',
    ],
    ['the rate limit', 'Too Many Requests', 429, 'rate-limit'],
    ['a server error', 'oops', 500, 'failed'],
    ['a response that is not JSON', 'not json', 200, 'failed'],
  ])('reports %s', async (_label, body, status, kind) => {
    const { client } = makeClient([response(body, status)]);
    const error = await client.getReport(CODE).catch((caught) => caught);
    expect(error).toBeInstanceOf(WarcraftLogsError);
    expect(error.kind).toBe(kind);
  });

  it('reports a rejected API client without the secret', async () => {
    const fetch = vi.fn(async () => response({ error: 'invalid_client' }, 401));
    const client = new WarcraftLogsClient({
      clientId: 'id',
      clientSecret: 'super-secret',
      ...URLS,
      fetch,
    });
    const error = await client.getReport(CODE).catch((caught) => caught);
    expect(error.kind).toBe('auth');
    expect(error.message).not.toContain('super-secret');
  });

  it('reports a network failure or timeout', async () => {
    const fetch = vi.fn(async () => {
      throw Object.assign(new Error('timeout'), { name: 'TimeoutError' });
    });
    const client = new WarcraftLogsClient({ clientId: 'id', clientSecret: 's', ...URLS, fetch });
    await expect(client.getReport(CODE)).rejects.toThrow(/timed out/);
  });
});
