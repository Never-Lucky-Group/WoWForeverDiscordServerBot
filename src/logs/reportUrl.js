// Report codes are short runs of letters and digits, e.g. "aB3dE5fG7hJ9kL1m".
const CODE = /^[A-Za-z0-9]{8,40}$/;
const REPORT_PATH = /\/reports\/([A-Za-z0-9]{8,40})(?:[/?#]|$)/;

// The report code in `text`: a bare code or a Warcraft Logs report link on any of its sites, e.g.
// https://forever.warcraftlogs.com/reports/aB3dE5fG7hJ9kL1m#fight=3. Null if there is none.
export function parseReportCode(text) {
  const value = String(text ?? '').trim();
  if (CODE.test(value)) return value;

  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const host = url.hostname.toLowerCase();
  if (host !== 'warcraftlogs.com' && !host.endsWith('.warcraftlogs.com')) return null;
  return REPORT_PATH.exec(url.pathname)?.[1] ?? null;
}
