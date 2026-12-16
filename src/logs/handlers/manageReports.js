import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ComponentType } from 'discord.js';
import { isoTime, toCsv } from '../../lib/csv.js';
import { sendPaged } from '../../lib/discord/pager.js';
import { sendPrivate } from '../../lib/discord/privateReply.js';
import { logger } from '../../lib/logger.js';
import { describeReport } from '../format.js';
import { RETENTION_DAYS } from '../retention.js';

export const DELETE_CONFIRM_TIMEOUT_MS = 60_000;

// /logs reports list
export async function listReports(interaction, { guild, store }) {
  const reports = store.listReports(guild.id);
  await sendPaged(interaction, {
    header: `**Warcraft Logs reports** (${reports.length}), newest raid first. Reports are kept for ${RETENTION_DAYS} days.`,
    lines: reports.map(describeReport),
    emptyText: 'No reports have been imported yet. Use `/logs import` to add one.',
    csv: {
      fileName: 'logs-reports.csv',
      build: () =>
        toCsv(
          [
            { header: 'report_id', value: (report) => report.id },
            { header: 'code', value: (report) => report.code },
            { header: 'title', value: (report) => report.title },
            { header: 'zone', value: (report) => report.zone },
            { header: 'started_at', value: (report) => isoTime(report.startedAt) },
            { header: 'boss_pulls', value: (report) => report.pullCount },
            { header: 'kills', value: (report) => report.killCount },
            { header: 'players', value: (report) => report.playerCount },
            { header: 'imported_by', value: (report) => report.importedBy },
            { header: 'imported_at', value: (report) => isoTime(report.importedAt) },
          ],
          reports,
        ),
    },
  });
}

// /logs reports delete
export async function deleteReport(interaction, { guild, store }) {
  const reportId = interaction.options.getInteger('id', true);
  const report = store.listReports(guild.id).find((entry) => entry.id === reportId);
  if (!report) {
    await sendPrivate(interaction, { content: `Report #${reportId} was not found.` });
    return;
  }

  const ids = {
    confirm: `logs-delete:confirm:${interaction.id}`,
    cancel: `logs-delete:cancel:${interaction.id}`,
  };
  const reply = await sendPrivate(interaction, {
    content: `Delete this report and everything imported with it?\n${describeReport(report)}`,
    components: [
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(ids.confirm)
          .setLabel('Delete')
          .setStyle(ButtonStyle.Danger),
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
      time: DELETE_CONFIRM_TIMEOUT_MS,
    });
  } catch {
    await reply.edit({
      content: 'Nothing was deleted: the confirmation timed out.',
      components: [],
    });
    return;
  }

  if (button.customId === ids.cancel) {
    await button.update({ content: 'Nothing was deleted.', components: [] });
    return;
  }

  if (!store.deleteReport(guild.id, reportId)) {
    await button.update({ content: `Report #${reportId} was already deleted.`, components: [] });
    return;
  }
  logger.info(
    { guildId: guild.id, reportId, userId: interaction.user.id },
    'Deleted a Warcraft Logs report',
  );
  await button.update({
    content: `Deleted report #${reportId}. Import it again with \`/logs import\` if you need it.`,
    components: [],
  });
}
