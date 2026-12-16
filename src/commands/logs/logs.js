import { NO_PERMISSION_MESSAGE } from '../../handlers/commandInteraction.js';
import { createOfficerCommand } from '../../lib/command.js';
import { sendPrivate } from '../../lib/discord/privateReply.js';
import { hasLogsRole, isOfficer } from '../../lib/membership.js';
import { truncate } from '../../lib/text.js';
import { importReport } from '../../logs/handlers/importReport.js';
import { deleteReport, listReports } from '../../logs/handlers/manageReports.js';
import { consumablesQuery, enchantsQuery } from '../../logs/handlers/queries.js';
import { plural, pullChoice, reportChoice } from '../../logs/format.js';
import { RETENTION_DAYS } from '../../logs/retention.js';
import { DEFAULT_RAID_RESET } from '../../loot/raidWeeks.js';

export const NOT_CONFIGURED_MESSAGE =
  'The /logs commands are not set up for this server: add `logsRoleIds` for it in config.json.';
export const UNAVAILABLE_MESSAGE =
  'The /logs commands are off: the bot has no Warcraft Logs API client, or its logs database ' +
  'could not be opened. Ask whoever runs the bot to check its logs.';

const AUTOCOMPLETE_LIMIT = 25;
const CHOICE_NAME_LIMIT = 100;

// The report, boss and pull options shared by the queries.
function addScopeOptions(subcommand) {
  return subcommand
    .addIntegerOption((option) =>
      option
        .setName('report')
        .setDescription('The report (default: the most recent raid)')
        .setAutocomplete(true),
    )
    .addIntegerOption((option) =>
      option.setName('boss').setDescription('Only this boss, all pulls').setAutocomplete(true),
    )
    .addIntegerOption((option) =>
      option.setName('pull').setDescription('Only this boss pull').setAutocomplete(true),
    );
}

function playerOption(required) {
  return (option) =>
    option
      .setName('player')
      .setDescription(required ? 'Player name' : 'Only this player')
      .setMaxLength(100)
      .setRequired(required)
      .setAutocomplete(true);
}

const data = createOfficerCommand(
  'logs',
  'Import Warcraft Logs reports and look up consumables and enchants.',
)
  .addSubcommand((subcommand) =>
    subcommand
      .setName('import')
      .setDescription('Import a Warcraft Logs report.')
      .addStringOption((option) =>
        option
          .setName('report')
          .setDescription('The report link or code')
          .setMaxLength(200)
          .setRequired(true),
      ),
  )
  .addSubcommandGroup((group) =>
    group
      .setName('reports')
      .setDescription('Manage imported reports.')
      .addSubcommand((subcommand) =>
        subcommand.setName('list').setDescription('List imported reports.'),
      )
      .addSubcommand((subcommand) =>
        subcommand
          .setName('delete')
          .setDescription('Delete an imported report.')
          .addIntegerOption((option) =>
            option
              .setName('id')
              .setDescription('The report to delete')
              .setRequired(true)
              .setAutocomplete(true),
          ),
      ),
  )
  .addSubcommand((subcommand) =>
    addScopeOptions(
      subcommand
        .setName('consumables')
        .setDescription('Consumables used by the raid or one player.')
        .addStringOption(playerOption(false)),
    ),
  )
  .addSubcommand((subcommand) =>
    addScopeOptions(
      subcommand
        .setName('enchants')
        .setDescription("A player's enchants.")
        .addStringOption(playerOption(true)),
    ),
  );

const SCOPE_HELP =
  'Scope: `report` (default: the most recent raid), `boss` (all pulls of one boss) and `pull` ' +
  '(one boss pull). All three autocomplete from the chosen report.';

const help = {
  description:
    'Answers questions about a raid night from its [Warcraft Logs](https://www.warcraftlogs.com) ' +
    'report: which consumables the raid or a player used, and which enchants a player has. ' +
    'Import the report with `/logs import`, then ask with `/logs consumables` and ' +
    `\`/logs enchants\`. Reports are kept for ${RETENTION_DAYS} days.\n\n` +
    'Replies are visible only to you. Long results have **Previous**/**Next** buttons, and ' +
    '**Download CSV** sends the full result as a file. The buttons stop working after 10 minutes.',
  examples: [
    {
      usage: '/logs import report:https://forever.warcraftlogs.com/reports/<code>',
      description: 'Import a report.',
    },
    { usage: '/logs consumables', description: 'Consumables per player in the latest raid.' },
    { usage: '/logs enchants player:Thrall', description: "Thrall's enchants in the latest raid." },
  ],
  subcommands: {
    import: {
      description:
        'Reads a report from Warcraft Logs, shows what it found, and stores it when you press ' +
        '**Import**. Paste the report link or its code. The report must be public or unlisted. ' +
        'Importing a report again replaces the stored copy, for example after the log finished ' +
        `uploading. Raids more than ${RETENTION_DAYS} days old are not imported.`,
      examples: [
        {
          usage: '/logs import report:https://forever.warcraftlogs.com/reports/<code>',
          description: 'Import a report.',
        },
      ],
    },
    reports: { description: 'List or delete imported reports.' },
    'reports list': {
      description: 'Lists the imported reports with their numbers, newest raid first.',
      examples: [{ usage: '/logs reports list', description: 'List the reports.' }],
    },
    'reports delete': {
      description: 'Deletes a report and everything imported with it, after asking you to confirm.',
      examples: [{ usage: '/logs reports delete id:3', description: 'Delete report #3.' }],
    },
    consumables: {
      description:
        'Without `player`: every player with the number of consumables they used and the buffs ' +
        'they had at boss pulls, most uses first. With `player`: each consumable that player ' +
        'used and how often, and at how many boss pulls they had its buff.\n\n' +
        'Uses are counted from the casts in the log; for a boss or pull, uses from 30 seconds ' +
        'before the pull to its end count. Buffs (flasks, elixirs, food, weapon oils and ' +
        'stones) are checked at the start of each boss pull.\n\n' +
        SCOPE_HELP,
      examples: [
        { usage: '/logs consumables', description: 'The whole raid, latest report.' },
        {
          usage: '/logs consumables boss:<boss> player:Thrall',
          description: 'What Thrall used on every pull of one boss.',
        },
      ],
    },
    enchants: {
      description:
        "Lists a player's gear and enchants at the start of a boss pull (their last pull in the " +
        'scope), with how many enchantable slots are enchanted and which are missing. ' +
        'Enchantable slots are head, shoulders, back, chest, wrists, hands, legs, feet and main ' +
        'hand, plus the off hand when it is enchanted.\n\n' +
        SCOPE_HELP,
      examples: [
        { usage: '/logs enchants player:Thrall', description: "Thrall's enchants." },
        {
          usage: '/logs enchants player:Thrall pull:<pull>',
          description: "Thrall's enchants on one pull.",
        },
      ],
    },
  },
};

const handlers = {
  import: importReport,
  'reports list': listReports,
  'reports delete': deleteReport,
  consumables: consumablesQuery,
  enchants: enchantsQuery,
};

// Returns the context /logs handlers need, or a message explaining why the user cannot use them.
function logsContext(interaction, context) {
  const { store, api } = interaction.client.logs ?? {};
  if (!store || !api) return { error: UNAVAILABLE_MESSAGE };
  if (!context.guildConfig.logsRoleIds) return { error: NOT_CONFIGURED_MESSAGE };
  if (!hasLogsRole(context.member, context.guildConfig)) return { error: NO_PERMISSION_MESSAGE };
  return { context: { ...context, store, api } };
}

function subcommandKey(options) {
  const group = options.getSubcommandGroup(false);
  const subcommand = options.getSubcommand();
  return group ? `${group} ${subcommand}` : subcommand;
}

export default {
  data,
  help,

  // Members with one of the server's logsRoleIds. In a server without them, Officers may still
  // run /logs so it can tell them it is not set up.
  canUse(member, guildConfig) {
    return guildConfig.logsRoleIds
      ? hasLogsRole(member, guildConfig)
      : isOfficer(member, guildConfig);
  },

  async execute(interaction, context) {
    const { error, context: logsCtx } = logsContext(interaction, context);
    if (error) {
      await sendPrivate(interaction, { content: error });
      return;
    }
    const key = subcommandKey(interaction.options);
    const handler = handlers[key];
    if (!handler) throw new Error(`Unknown /logs subcommand "${key}"`);
    await handler(interaction, logsCtx);
  },

  async autocomplete(interaction, context) {
    const { error, context: logsCtx } = logsContext(interaction, context);
    if (error) {
      await interaction.respond([]);
      return;
    }
    await interaction.respond(suggest(interaction, logsCtx).slice(0, AUTOCOMPLETE_LIMIT));
  },
};

// The report a query's autocomplete works on: the chosen one, else the most recent.
function chosenReport(interaction, { guild, store }) {
  const id = Number(interaction.options.getInteger('report'));
  return id ? store.getReport(guild.id, id) : store.latestReport(guild.id);
}

// Autocomplete choices for the focused option.
function suggest(interaction, context) {
  const { guild, guildConfig, store } = context;
  const focused = interaction.options.getFocused(true);
  const text = String(focused.value).trim().toLowerCase();
  const matches = (name) => name.toLowerCase().includes(text);

  switch (focused.name) {
    case 'report':
    case 'id': {
      const timeZone = (guildConfig.raidReset ?? DEFAULT_RAID_RESET).timeZone;
      return store
        .listReports(guild.id)
        .map((report) => ({ name: choiceName(reportChoice(report, timeZone)), value: report.id }))
        .filter((choice) => matches(choice.name));
    }

    case 'boss': {
      const report = chosenReport(interaction, context);
      if (!report) return [];
      return store
        .bosses(report.id)
        .map((boss) => ({
          name: choiceName(
            `${boss.name} · ${plural(boss.pulls, 'pull')}, ${plural(boss.kills, 'kill')}`,
          ),
          value: boss.encounterId,
        }))
        .filter((choice) => matches(choice.name));
    }

    case 'pull': {
      const report = chosenReport(interaction, context);
      if (!report) return [];
      const boss = interaction.options.getInteger('boss');
      return store
        .pulls(report.id, boss || null)
        .map((pull) => ({ name: choiceName(pullChoice(pull)), value: pull.fightId }))
        .filter((choice) => matches(choice.name));
    }

    case 'player': {
      const report = chosenReport(interaction, context);
      if (!report) return [];
      return store
        .searchPlayers(report.id, String(focused.value).trim())
        .map((name) => ({ name: choiceName(name), value: name }));
    }

    default:
      return [];
  }
}

function choiceName(text) {
  return truncate(text, CHOICE_NAME_LIMIT);
}
