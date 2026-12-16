// Lists what a Warcraft Logs report holds, to help fill in src/logs/catalog/:
//   - every spell players cast, with how often, marking those already in CONSUMABLES;
//   - every buff players had at the start of a boss pull;
//   - every permanent and temporary enchant ID on their gear.
//
// Usage: npm run logs:discover -- <report link or code>
// Needs WCL_CLIENT_ID and WCL_CLIENT_SECRET in .env. Prints to the console; changes nothing.

import { loadWarcraftLogsEnv } from '../config.js';
import { CONSUMABLES, WEAPON_ENCHANTS } from './catalog/consumables.js';
import { ENCHANT_NAMES } from './catalog/enchants.js';
import { parseReportCode } from './reportUrl.js';
import { WarcraftLogsClient } from './wclClient.js';

const ABILITIES_QUERY = `
query Abilities($code: String!) {
  reportData { report(code: $code) { masterData { abilities { gameID name } } } }
}`;

async function main() {
  const code = parseReportCode(process.argv[2]);
  if (!code) {
    console.error('Usage: npm run logs:discover -- <report link or code>');
    process.exit(1);
  }
  const warcraftLogs = loadWarcraftLogsEnv();
  if (!warcraftLogs) {
    console.error('Set WCL_CLIENT_ID and WCL_CLIENT_SECRET in .env first.');
    process.exit(1);
  }
  const client = new WarcraftLogsClient(warcraftLogs);

  const report = await client.getReport(code);
  const span = { startTime: 0, endTime: report.endTime - report.startTime };
  const [abilitiesData, casts, combatantInfo] = await Promise.all([
    client.query(ABILITIES_QUERY, { code }),
    client.getEvents(code, { ...span, dataType: 'Casts' }),
    client.getEvents(code, { ...span, dataType: 'CombatantInfo' }),
  ]);
  const abilityNames = new Map(
    (abilitiesData?.reportData?.report?.masterData?.abilities ?? []).map((ability) => [
      ability.gameID,
      ability.name,
    ]),
  );

  const castCounts = countBy(
    casts.filter((event) => event.type === 'cast'),
    (event) => event.abilityGameID,
  );
  const auraCounts = new Map();
  const permanent = new Map();
  const temporary = new Map();
  for (const event of combatantInfo) {
    for (const aura of event.auras ?? []) {
      const entry = auraCounts.get(aura.ability) ?? { name: aura.name, count: 0 };
      entry.count += 1;
      auraCounts.set(aura.ability, entry);
    }
    for (const item of event.gear ?? []) {
      if (item?.permanentEnchant) increment(permanent, item.permanentEnchant);
      if (item?.temporaryEnchant) increment(temporary, item.temporaryEnchant);
    }
  }

  console.log(`Report ${report.code}: ${report.title} (${report.zone?.name ?? 'unknown zone'})\n`);

  console.log('Buffs at boss pulls (spell ID, pulls x players, name; * = in CONSUMABLES):');
  for (const [id, { name, count }] of sortByCount(auraCounts, (entry) => entry.count)) {
    console.log(
      `  ${mark(CONSUMABLES.has(id))} ${id}\t${count}\t${name ?? abilityNames.get(id) ?? ''}`,
    );
  }

  console.log('\nSpells cast by players (spell ID, casts, name; * = in CONSUMABLES):');
  for (const [id, count] of sortByCount(castCounts)) {
    console.log(`  ${mark(CONSUMABLES.has(id))} ${id}\t${count}\t${abilityNames.get(id) ?? ''}`);
  }

  console.log('\nPermanent enchants (enchant ID, items, known name):');
  for (const [id, count] of sortByCount(permanent)) {
    console.log(`  ${mark(ENCHANT_NAMES.has(id))} ${id}\t${count}\t${ENCHANT_NAMES.get(id) ?? ''}`);
  }

  console.log('\nTemporary enchants (enchant ID, items, known name):');
  for (const [id, count] of sortByCount(temporary)) {
    console.log(
      `  ${mark(WEAPON_ENCHANTS.has(id))} ${id}\t${count}\t${WEAPON_ENCHANTS.get(id)?.name ?? ''}`,
    );
  }
}

function countBy(items, key) {
  const counts = new Map();
  for (const item of items) increment(counts, key(item));
  return counts;
}

function increment(map, key) {
  map.set(key, (map.get(key) ?? 0) + 1);
}

function sortByCount(map, count = (value) => value) {
  return [...map].sort((a, b) => count(b[1]) - count(a[1]));
}

function mark(known) {
  return known ? '*' : ' ';
}

try {
  await main();
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
