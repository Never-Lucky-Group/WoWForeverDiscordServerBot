import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  escapeMarkdown,
} from 'discord.js';
import { deferPrivate, sendPrivate } from '../../lib/discord/privateReply.js';
import { logger } from '../../lib/logger.js';
import { discordTime, plural } from '../format.js';
import { fetchReport } from '../importer.js';
import { parseReportCode } from '../reportUrl.js';
import { RETENTION_DAYS, RETENTION_SECONDS } from '../retention.js';
import { WarcraftLogsError } from '../wclClient.js';

// How long the officer has to press Import.
export const CONFIRM_TIMEOUT_MS = 5 * 60_000;

export const INVALID_REPORT_MESSAGE =
  'That is not a Warcraft Logs report. Paste the report link, such as ' +
  '`https://forever.warcraftlogs.com/reports/<code>`, or just its code.';

// What to tell the officer when Warcraft Logs refuses or fails.
export function warcraftLogsErrorText(error, code) {
  switch (error.kind) {
    case 'not-found':
      return `Warcraft Logs has no report \`${code}\`. Check the link.`;
    case 'private':
      return (
        `Report \`${code}\` is private, so the bot cannot read it. Make it public or unlisted on ` +
        'Warcraft Logs, then try again.'
      );
    case 'rate-limit':
      return error.message;
    case 'auth':
      return 'The bot could not sign in to Warcraft Logs. Ask whoever runs the bot to check its API client.';
    default:
      return 'Warcraft Logs could not be reached or returned an error. Try again in a few minutes.';
  }
}

// /logs import
export async function importReport(interaction, { guild, store, api }, now = Date.now) {
  const code = parseReportCode(interaction.options.getString('report', true));
  if (!code) {
    await sendPrivate(interaction, { content: INVALID_REPORT_MESSAGE });
    return;
  }

  await deferPrivate(interaction);

  let data;
  try {
    data = await fetchReport(api, code);
  } catch (error) {
    if (!(error instanceof WarcraftLogsError)) throw error;
    logger.warn({ err: error, code, guildId: guild.id }, 'Could not fetch a Warcraft Logs report');
    await sendPrivate(interaction, { content: warcraftLogsErrorText(error, code) });
    return;
  }

  if (data.report.startedAt < Math.floor(now() / 1000) - RETENTION_SECONDS) {
    await sendPrivate(interaction, {
      content:
        `This raid is more than ${RETENTION_DAYS} days old. Reports are kept for ` +
        `${RETENTION_DAYS} days, so it was not imported.`,
    });
    return;
  }

  const existing = store.findReportByCode(guild.id, data.report.code);
  const ids = {
    confirm: `logs-import:confirm:${interaction.id}`,
    cancel: `logs-import:cancel:${interaction.id}`,
  };
  const reply = await sendPrivate(interaction, {
    content: previewText(data, existing),
    components: [
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(ids.confirm)
          .setLabel(existing ? `Replace #${existing.id}` : 'Import')
          .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
          .setCustomId(ids.cancel)
          .setLabel('Cancel')
          .setStyle(ButtonStyle.Secondary),
      ),
    ],
  });

  let button;
  try {
    button = await reply.message.awaitMessageComponent({
      componentType: ComponentType.Button,
      filter: (i) => i.user.id === interaction.user.id && Object.values(ids).includes(i.customId),
      time: CONFIRM_TIMEOUT_MS,
    });
  } catch {
    await reply
      .edit({ content: 'Nothing was imported: no one pressed Import in time.', components: [] })
      .catch((error) => logger.debug({ err: error }, 'Could not expire the import prompt'));
    return;
  }

  if (button.customId === ids.cancel) {
    await button.update({ content: 'Import cancelled. Nothing was stored.', components: [] });
    return;
  }

  let saved;
  try {
    saved = store.saveReport({ guildId: guild.id, importedBy: interaction.user.id, data });
  } catch (error) {
    // saveReport() runs in a transaction, so a failure stores nothing.
    logger.error({ err: error, guildId: guild.id, code }, 'Failed to store a Warcraft Logs report');
    await button.update({ content: 'Something went wrong; nothing was imported.', components: [] });
    return;
  }
  const { reportId, replacedId } = saved;
  logger.info(
    {
      guildId: guild.id,
      reportId,
      replacedId,
      code: data.report.code,
      userId: interaction.user.id,
    },
    'Imported a Warcraft Logs report',
  );
  const replaced = replacedId ? ` It replaces report #${replacedId}.` : '';
  await button.update({
    content:
      `Imported the report as **#${reportId}**.${replaced} Ask about it with ` +
      '`/logs consumables` and `/logs enchants`.',
    components: [],
  });
}

function previewText(data, existing) {
  const { report, fights, players, uses } = data;
  const bosses = new Map();
  for (const fight of fights) {
    const entry = bosses.get(fight.encounterId) ?? { name: fight.name, pulls: 0, kills: 0 };
    entry.pulls += 1;
    if (fight.kill) entry.kills += 1;
    bosses.set(fight.encounterId, entry);
  }
  const bossLines = [...bosses.values()].map(
    (boss) =>
      `- ${escapeMarkdown(boss.name)}: ${plural(boss.pulls, 'pull')}, ${plural(boss.kills, 'kill')}`,
  );

  const lines = [
    `**${escapeMarkdown(report.title || 'Untitled report')}** · ` +
      `${escapeMarkdown(report.zone ?? 'Unknown zone')} · ${discordTime(report.startedAt)}`,
    `${plural(players.length, 'player')} · ${plural(uses.length, 'consumable use')} found`,
    ...(bossLines.length > 0
      ? bossLines
      : ['No boss pulls: only consumable uses can be looked up, not buffs or gear.']),
  ];
  if (existing) {
    lines.push(
      '',
      `This report was already imported as #${existing.id} on ${discordTime(existing.importedAt, 'd')}. ` +
        'Importing it again replaces that copy with the latest data from Warcraft Logs.',
    );
  }
  lines.push('', `Press **Import** to store it. Reports are deleted after ${RETENTION_DAYS} days.`);
  return lines.join('\n').slice(0, 2000);
}
