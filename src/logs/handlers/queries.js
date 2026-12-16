import { escapeMarkdown } from 'discord.js';
import { toCsv } from '../../lib/csv.js';
import { sendPaged } from '../../lib/discord/pager.js';
import { sendPrivate } from '../../lib/discord/privateReply.js';
import {
  CONSUMABLES,
  WEAPON_ENCHANTS,
  categoryLabel,
  categoryOrder,
} from '../catalog/consumables.js';
import { enchantName, isEnchantable, slotName } from '../catalog/enchants.js';
import { fileSafe, playerName, plural, pullLabel, reportLabel } from '../format.js';
import { ScopeError, readScope } from '../scope.js';

// Reads the scope options and the optional (or required) player option, replying with the reason
// when they are invalid. Returns { report, scope, description, player } or null.
async function readQuery(interaction, { guild, store }, { playerRequired = false } = {}) {
  let resolved;
  try {
    resolved = readScope(interaction.options, { guildId: guild.id, store });
  } catch (error) {
    if (!(error instanceof ScopeError)) throw error;
    await sendPrivate(interaction, { content: error.message });
    return null;
  }

  const name = interaction.options.getString('player', playerRequired)?.trim();
  if (!name) return { ...resolved, player: null };

  const players = store.findPlayers(resolved.report.id, name);
  if (players.length === 0) {
    await sendPrivate(interaction, {
      content:
        `No player named **${escapeMarkdown(name)}** is in ${reportLabel(resolved.report)}. ` +
        'Player names autocomplete from the report.',
    });
    return null;
  }
  if (players.length > 1) {
    await sendPrivate(interaction, {
      content:
        `Several players named **${escapeMarkdown(name)}** are in the report: ` +
        `${players.map((player) => escapeMarkdown(playerName(player))).join(', ')}. ` +
        'Add the server, such as `Name-Server`.',
    });
    return null;
  }
  return { ...resolved, player: players[0] };
}

// The consumable for a use or buff row.
function consumableOf(row) {
  return (
    (row.weapon ? WEAPON_ENCHANTS : CONSUMABLES).get(row.spellId) ?? {
      id: row.spellId,
      name: `Spell #${row.spellId}`,
      category: 'other',
    }
  );
}

// Combines uses and pull buffs into one entry per player and consumable:
// Map of actorId → { player, present, items: Map of key → { consumable, uses, pulls } }.
function collect(uses, buffs, present) {
  const players = new Map();
  const entry = (row) => {
    let player = players.get(row.actorId);
    if (!player) {
      player = { player: row, present: present.get(row.actorId) ?? 0, items: new Map() };
      players.set(row.actorId, player);
    }
    // By name, so items that share one (WoW Forever's many "Well Fed" foods) are one line.
    const consumable = consumableOf(row);
    const key = `${consumable.category}:${consumable.name}`;
    let item = player.items.get(key);
    if (!item) {
      item = { consumable, uses: 0, pulls: 0 };
      player.items.set(key, item);
    }
    return item;
  };
  for (const row of uses) entry(row).uses += row.uses;
  for (const row of buffs) entry(row).pulls += row.pulls;
  return players;
}

function sortedItems(items) {
  return [...items.values()].sort(
    (a, b) =>
      categoryOrder(a.consumable.category) - categoryOrder(b.consumable.category) ||
      a.consumable.name.localeCompare(b.consumable.name),
  );
}

function totalUses(entry) {
  let total = 0;
  for (const item of entry.items.values()) total += item.uses;
  return total;
}

const CONSUMABLE_CSV_COLUMNS = [
  { header: 'player', value: (row) => row.player.name },
  { header: 'server', value: (row) => row.player.server },
  { header: 'class', value: (row) => row.player.className },
  { header: 'category', value: (row) => categoryLabel(row.consumable.category) },
  { header: 'consumable', value: (row) => row.consumable.name },
  { header: 'id', value: (row) => row.consumable.id },
  { header: 'uses', value: (row) => row.uses },
  { header: 'pulls_with_buff', value: (row) => row.pulls },
  { header: 'pulls_present', value: (row) => row.present },
];

function csvRows(players) {
  const rows = [];
  for (const entry of players.values()) {
    for (const item of sortedItems(entry.items)) {
      rows.push({ player: entry.player, present: entry.present, ...item });
    }
  }
  return rows;
}

// "used 3×", "at 5/6 pulls" or both.
function itemDetail(item, present) {
  const parts = [];
  if (item.uses > 0) parts.push(`used ${item.uses}×`);
  if (item.pulls > 0) parts.push(`active at ${item.pulls}/${present} pulls`);
  return parts.join(' · ');
}

// /logs consumables
export async function consumablesQuery(interaction, context) {
  const query = await readQuery(interaction, context);
  if (!query) return;
  const { store } = context;
  const { report, scope, description, player } = query;
  const actorId = player?.actorId ?? null;

  const present = store.pullsPresent(report.id, scope);
  const players = collect(
    store.consumableUses(report.id, scope, actorId),
    store.pullBuffs(report.id, scope, actorId),
    present,
  );
  const where = `${description} · ${reportLabel(report)}`;

  if (player) {
    const entry = players.get(actorId);
    const items = entry ? sortedItems(entry.items) : [];
    const shownPresent = present.get(actorId) ?? 0;
    await sendPaged(interaction, {
      header:
        `**${escapeMarkdown(playerName(player))}** · consumables · ${where}: ` +
        `**${plural(entry ? totalUses(entry) : 0, 'use')}**` +
        (scope || shownPresent > 0 ? `, present at ${plural(shownPresent, 'boss pull')}.` : '.'),
      lines: items.map(
        (item) =>
          `${categoryLabel(item.consumable.category)}: **${escapeMarkdown(item.consumable.name)}** · ` +
          itemDetail(item, shownPresent),
      ),
      emptyText: 'No consumables found.',
      csv: {
        fileName: `consumables-${report.id}-${fileSafe(player.name)}.csv`,
        build: () =>
          toCsv(CONSUMABLE_CSV_COLUMNS, entry ? csvRows(new Map([[actorId, entry]])) : []),
      },
    });
    return;
  }

  // Players present at a pull in scope who used nothing are listed too.
  for (const [presentActorId, pulls] of present) {
    if (players.has(presentActorId) || pulls === 0) continue;
    const row = store.findPlayerById(report.id, presentActorId);
    if (row) players.set(presentActorId, { player: row, present: pulls, items: new Map() });
  }
  const entries = [...players.values()].sort(
    (a, b) => totalUses(b) - totalUses(a) || a.player.name.localeCompare(b.player.name),
  );

  await sendPaged(interaction, {
    header: `**Consumables** · ${where} · ${plural(entries.length, 'player')}, most uses first:`,
    lines: entries.map((entry) => playerLine(entry)),
    emptyText: 'No consumables found.',
    csv: {
      fileName: `consumables-${report.id}.csv`,
      build: () => toCsv(CONSUMABLE_CSV_COLUMNS, csvRows(players)),
    },
  });
}

// "**Thrall** (Warrior) · 4 uses: Major Healing Potion ×3, … · buffs at pulls: Flask … 5/6"
function playerLine(entry) {
  const items = sortedItems(entry.items);
  const used = items
    .filter((item) => item.uses > 0)
    .map((item) => `${escapeMarkdown(item.consumable.name)} ×${item.uses}`);
  const buffs = items
    .filter((item) => item.pulls > 0)
    .map((item) => `${escapeMarkdown(item.consumable.name)} ${item.pulls}/${entry.present}`);
  const className = entry.player.className ? ` (${entry.player.className})` : '';
  const parts = [`**${escapeMarkdown(entry.player.name)}**${className}`];
  parts.push(
    used.length > 0 ? `${plural(totalUses(entry), 'use')}: ${used.join(', ')}` : 'no uses',
  );
  if (buffs.length > 0) parts.push(`at pulls: ${buffs.join(', ')}`);
  return parts.join(' · ');
}

// /logs enchants
export async function enchantsQuery(interaction, context) {
  const query = await readQuery(interaction, context, { playerRequired: true });
  if (!query) return;
  const { store } = context;
  const { report, scope, description, player } = query;
  const name = escapeMarkdown(playerName(player));

  const pull = store.lastPullWithGear(report.id, player.actorId, scope);
  if (!pull) {
    await sendPrivate(interaction, {
      content:
        `No gear was recorded for **${name}** (${description} · ${reportLabel(report)}). ` +
        'Warcraft Logs records gear at the start of each boss pull.',
    });
    return;
  }

  const gear = store.gear(report.id, pull.fightId, player.actorId);
  const counted = gear.filter((item) => isEnchantable(item.slot, item));
  const enchanted = counted.filter((item) => item.permanentEnchant);
  const missing = counted
    .filter((item) => !item.permanentEnchant)
    .map((item) => slotName(item.slot));
  const shown = gear.filter(
    (item) => isEnchantable(item.slot, item) || item.permanentEnchant || item.temporaryEnchant,
  );

  const lastOf = !scope
    ? ' (their last boss pull)'
    : scope.fightIds.length > 1
      ? ' (their last pull of that boss)'
      : '';
  const summary =
    `**${enchanted.length} of ${counted.length}** enchantable slots enchanted` +
    (missing.length > 0 ? `. Missing: ${missing.join(', ')}.` : '.');

  await sendPaged(interaction, {
    header:
      `**${name}** · enchants at **${escapeMarkdown(pullLabel(pull))}**${lastOf} · ` +
      `${reportLabel(report)}\n${summary}`,
    lines: shown.map((item) => {
      const enchant = item.permanentEnchant
        ? escapeMarkdown(enchantName(item.permanentEnchant))
        : '**no enchant**';
      const temporary = item.temporaryEnchant
        ? ` · ${escapeMarkdown(WEAPON_ENCHANTS.get(item.temporaryEnchant)?.name ?? `Temporary enchant #${item.temporaryEnchant}`)}`
        : '';
      return `${slotName(item.slot)} · item ${item.itemId} · ${enchant}${temporary}`;
    }),
    emptyText: 'No enchantable gear was recorded.',
    csv: {
      fileName: `enchants-${report.id}-${fileSafe(player.name)}.csv`,
      build: () =>
        toCsv(
          [
            { header: 'slot', value: (item) => slotName(item.slot) },
            { header: 'item_id', value: (item) => item.itemId },
            { header: 'enchant_id', value: (item) => item.permanentEnchant },
            {
              header: 'enchant',
              value: (item) => (item.permanentEnchant ? enchantName(item.permanentEnchant) : ''),
            },
            { header: 'temporary_enchant_id', value: (item) => item.temporaryEnchant },
            { header: 'enchantable', value: (item) => (isEnchantable(item.slot, item) ? 1 : 0) },
          ],
          gear,
        ),
    },
  });
}
