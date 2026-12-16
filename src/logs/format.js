import { escapeMarkdown } from 'discord.js';
import { localDate } from '../lib/time.js';

// Text helpers shared by the /logs handlers and autocomplete.

export function discordTime(seconds, style = 'f') {
  return `<t:${seconds}:${style}>`;
}

export function plural(count, word, words = `${word}s`) {
  return `${count} ${count === 1 ? word : words}`;
}

// "3:21" for a fight lasting 201 seconds.
export function duration(ms) {
  const seconds = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

// "Onyxia #2 (kill)".
export function pullLabel(pull) {
  return `${pull.name} #${pull.pull} (${pull.kill ? 'kill' : 'wipe'})`;
}

// "Onyxia #2 · kill · 3:21", for autocomplete.
export function pullChoice(pull) {
  return `${pull.name} #${pull.pull} · ${pull.kill ? 'kill' : 'wipe'} · ${duration(pull.endMs - pull.startMs)}`;
}

// "Report #3 (Onyxia's Lair, <date>)" in a reply.
export function reportLabel(report) {
  const zone = report.zone ? `${escapeMarkdown(report.zone)}, ` : '';
  return `report #${report.id} (${zone}${discordTime(report.startedAt, 'd')})`;
}

// "#3 · 2026-12-10 · Onyxia's Lair · Title", for autocomplete. `timeZone` sets the date.
export function reportChoice(report, timeZone) {
  return [`#${report.id}`, localDate(report.startedAt, timeZone), report.zone, report.title]
    .filter(Boolean)
    .join(' · ');
}

// One line describing a report, for /logs reports list and confirmations.
export function describeReport(report) {
  const counts =
    report.pullCount === undefined
      ? ''
      : ` · ${plural(report.pullCount, 'boss pull')} (${plural(report.killCount ?? 0, 'kill')}) · ` +
        plural(report.playerCount, 'player');
  return (
    `**#${report.id}** · ${discordTime(report.startedAt, 'd')} · ` +
    `${escapeMarkdown(report.zone ?? 'Unknown zone')} · ${escapeMarkdown(report.title || 'Untitled')}` +
    `${counts} · \`${report.code}\` · imported by <@${report.importedBy}>`
  );
}

// "Thrall-Server", or "Thrall" when the server is unknown.
export function playerName(player) {
  return player.server ? `${player.name}-${player.server}` : player.name;
}

export function fileSafe(text) {
  return (
    String(text)
      .replace(/[^\w-]+/g, '_')
      .slice(0, 50) || 'logs'
  );
}
