// Client for the Warcraft Logs v2 GraphQL API (https://www.warcraftlogs.com/v2-api-docs/warcraft/).
// It signs in with an API client's ID and secret (OAuth client credentials), caches the token until
// shortly before it expires, and never logs either.

const TIMEOUT_MS = 30_000;
// Renew the token this long before Warcraft Logs says it expires.
const TOKEN_MARGIN_MS = 5 * 60_000;
// One events page holds up to `limit` events; more pages than this for one request means a report
// far bigger than a raid night.
export const MAX_EVENT_PAGES = 50;
export const EVENT_PAGE_LIMIT = 10_000;
const ERROR_TEXT_LIMIT = 200;

export class WarcraftLogsError extends Error {
  name = 'WarcraftLogsError';

  // `kind` is 'not-found', 'private', 'rate-limit', 'auth' or 'failed'.
  constructor(message, { kind = 'failed', status, cause } = {}) {
    super(message, { cause });
    this.kind = kind;
    this.status = status;
  }
}

const REPORT_QUERY = `
query Report($code: String!) {
  reportData {
    report(code: $code) {
      code
      title
      startTime
      endTime
      visibility
      zone { id name }
      fights {
        id
        encounterID
        name
        kill
        startTime
        endTime
        friendlyPlayers
      }
      masterData {
        actors(type: "Player") { id name server subType }
      }
    }
  }
}`;

const EVENTS_QUERY = `
query Events(
  $code: String!
  $startTime: Float!
  $endTime: Float!
  $dataType: EventDataType!
  $filter: String
  $limit: Int!
) {
  reportData {
    report(code: $code) {
      events(
        startTime: $startTime
        endTime: $endTime
        dataType: $dataType
        hostilityType: Friendlies
        filterExpression: $filter
        limit: $limit
      ) {
        data
        nextPageTimestamp
      }
    }
  }
}`;

export class WarcraftLogsClient {
  #token = null;
  #tokenExpiresAt = 0;
  #tokenRequest = null;

  constructor({
    clientId,
    clientSecret,
    apiUrl,
    tokenUrl,
    fetch = globalThis.fetch,
    timeoutMs = TIMEOUT_MS,
    now = () => Date.now(),
  }) {
    this.clientId = clientId;
    this.clientSecret = clientSecret;
    this.apiUrl = apiUrl;
    this.tokenUrl = tokenUrl;
    this.fetch = fetch;
    this.timeoutMs = timeoutMs;
    this.now = now;
  }

  // The report's summary: { code, title, startTime, endTime, zone, fights, actors }. Times are
  // milliseconds; fight times are relative to the report's startTime.
  async getReport(code) {
    const data = await this.query(REPORT_QUERY, { code });
    const report = data?.reportData?.report;
    if (!report) {
      throw new WarcraftLogsError(`Warcraft Logs has no report "${code}".`, { kind: 'not-found' });
    }
    return {
      code: report.code,
      title: report.title ?? '',
      startTime: report.startTime,
      endTime: report.endTime,
      zone: report.zone ?? null,
      fights: report.fights ?? [],
      actors: report.masterData?.actors ?? [],
    };
  }

  // Every friendly event of `dataType` (e.g. 'Casts', 'CombatantInfo') between startTime and
  // endTime (milliseconds relative to the report start), following pagination. `filter` is a
  // Warcraft Logs filter expression such as "ability.id IN (1, 2)".
  async getEvents(code, { startTime, endTime, dataType, filter = null }) {
    const events = [];
    let from = startTime;
    for (let page = 0; page < MAX_EVENT_PAGES; page++) {
      const data = await this.query(EVENTS_QUERY, {
        code,
        startTime: from,
        endTime,
        dataType,
        filter,
        limit: EVENT_PAGE_LIMIT,
      });
      const paginator = data?.reportData?.report?.events;
      if (!paginator) {
        throw new WarcraftLogsError(`Warcraft Logs has no report "${code}".`, {
          kind: 'not-found',
        });
      }
      if (Array.isArray(paginator.data)) events.push(...paginator.data);
      const next = paginator.nextPageTimestamp;
      if (next === null || next === undefined || next <= from) return events;
      from = next;
    }
    throw new WarcraftLogsError('The report has too many events to import.');
  }

  // Runs a GraphQL query and returns its `data`.
  async query(query, variables) {
    const token = await this.accessToken();
    const body = await this.request(this.apiUrl, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, variables }),
    });
    if (Array.isArray(body?.errors) && body.errors.length > 0) {
      const message = String(body.errors[0]?.message ?? 'Unknown error');
      const kind = /permission|private/i.test(message)
        ? 'private'
        : /does not exist|not found|no report/i.test(message)
          ? 'not-found'
          : 'failed';
      throw new WarcraftLogsError(
        `Warcraft Logs refused the request: ${message.slice(0, ERROR_TEXT_LIMIT)}`,
        { kind },
      );
    }
    return body?.data ?? null;
  }

  async accessToken() {
    if (this.#token && this.now() < this.#tokenExpiresAt) return this.#token;
    // Concurrent commands share one token request.
    this.#tokenRequest ??= this.#requestToken().finally(() => {
      this.#tokenRequest = null;
    });
    return this.#tokenRequest;
  }

  async #requestToken() {
    const credentials = Buffer.from(`${this.clientId}:${this.clientSecret}`).toString('base64');
    let body;
    try {
      body = await this.request(this.tokenUrl, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${credentials}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: 'grant_type=client_credentials',
      });
    } catch (error) {
      if (error instanceof WarcraftLogsError && (error.status === 400 || error.status === 401)) {
        throw new WarcraftLogsError(
          'Warcraft Logs rejected the API client. Check WCL_CLIENT_ID and WCL_CLIENT_SECRET.',
          { kind: 'auth', status: error.status },
        );
      }
      throw error;
    }
    if (typeof body?.access_token !== 'string') {
      throw new WarcraftLogsError('Warcraft Logs did not return an access token.', {
        kind: 'auth',
      });
    }
    const lifetimeMs = Number(body.expires_in) * 1000;
    this.#token = body.access_token;
    this.#tokenExpiresAt =
      this.now() + (Number.isFinite(lifetimeMs) ? Math.max(0, lifetimeMs - TOKEN_MARGIN_MS) : 0);
    return this.#token;
  }

  async request(url, init) {
    let response;
    try {
      response = await this.fetch(url, { ...init, signal: AbortSignal.timeout(this.timeoutMs) });
    } catch (error) {
      const reason = error?.name === 'TimeoutError' ? 'timed out' : 'failed';
      throw new WarcraftLogsError(`The Warcraft Logs request ${reason}.`, { cause: error });
    }

    const text = await response.text();
    if (response.status === 429) {
      throw new WarcraftLogsError(
        'The bot has used up its Warcraft Logs API allowance for now. Try again later.',
        { kind: 'rate-limit', status: 429 },
      );
    }
    if (response.status === 401 && url === this.apiUrl) {
      // The token was revoked or expired early: get a new one next time.
      this.#token = null;
    }
    if (!response.ok) {
      throw new WarcraftLogsError(
        `Warcraft Logs returned HTTP ${response.status}: ${text.slice(0, ERROR_TEXT_LIMIT)}`,
        { status: response.status },
      );
    }
    try {
      return text ? JSON.parse(text) : null;
    } catch (error) {
      throw new WarcraftLogsError('Warcraft Logs returned a response that is not JSON.', {
        status: response.status,
        cause: error,
      });
    }
  }
}
