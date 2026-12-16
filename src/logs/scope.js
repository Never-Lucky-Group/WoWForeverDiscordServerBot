import { pullLabel } from './format.js';

// Thrown when a query's report, boss or pull options do not fit together. The message is shown to
// the user.
export class ScopeError extends Error {
  name = 'ScopeError';
}

// Reads the report, boss and pull options of a /logs query:
//   { report, scope, description }
// report defaults to the most recent import. scope is null for the whole report or
// { fightIds } for some boss pulls (see LogsStore). description is e.g. "Onyxia #2 (kill)".
export function readScope(options, { guildId, store }) {
  const reportId = options.getInteger('report');
  const report =
    reportId === null ? store.latestReport(guildId) : store.getReport(guildId, reportId);
  if (!report) {
    throw new ScopeError(
      reportId === null
        ? 'No reports have been imported yet. Use `/logs import` first.'
        : `Report #${reportId} was not found. Reports are kept for 28 days.`,
    );
  }

  const encounterId = options.getInteger('boss');
  const fightId = options.getInteger('pull');

  if (fightId !== null) {
    const pull = store.getPull(report.id, fightId);
    if (!pull) {
      throw new ScopeError(
        `That pull is not in report #${report.id}. Pick one from the list that appears as you type.`,
      );
    }
    if (encounterId !== null && pull.encounterId !== encounterId) {
      throw new ScopeError('That pull is not a pull of the chosen boss.');
    }
    return { report, scope: { fightIds: [pull.fightId] }, description: pullLabel(pull) };
  }

  if (encounterId !== null) {
    const pulls = store.pulls(report.id, encounterId);
    if (pulls.length === 0) {
      throw new ScopeError(
        `That boss is not in report #${report.id}. Pick one from the list that appears as you type.`,
      );
    }
    const kills = pulls.filter((pull) => pull.kill).length;
    return {
      report,
      scope: { fightIds: pulls.map((pull) => pull.fightId) },
      description: `${pulls[0].name}, all ${pulls.length} pull${pulls.length === 1 ? '' : 's'} (${kills} kill${kills === 1 ? '' : 's'})`,
    };
  }

  return { report, scope: null, description: 'whole raid' };
}
