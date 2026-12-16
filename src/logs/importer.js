import { CONSUMABLES, WEAPON_ENCHANTS } from './catalog/consumables.js';

// Reads what /logs needs from a Warcraft Logs report:
//
//   {
//     report:  { code, title, zone, startedAt, endedAt },        Unix seconds
//     fights:  [{ fightId, encounterId, name, kill, pull, startMs, endMs }]
//              boss pulls only; `pull` counts pulls of the same boss from 1
//     players: [{ actorId, name, server, className }]
//     uses:    [{ fightId, actorId, spellId, timestampMs }]      consumable casts, whole report
//     auras:   [{ fightId, actorId, spellId }]                   consumable buffs at each pull
//     gear:    [{ fightId, actorId, slot, itemId, permanentEnchant, temporaryEnchant }]
//   }
//
// Times ending in Ms are milliseconds from the report's start, as Warcraft Logs gives them.
// fightId on a use is Warcraft Logs' fight ID, which may be a trash fight or null.
export async function fetchReport(client, code) {
  const summary = await client.getReport(code);
  const fights = bossPulls(summary.fights);
  const span = { startTime: 0, endTime: Math.max(0, summary.endTime - summary.startTime) };

  const [casts, combatantInfo] = await Promise.all([
    client.getEvents(summary.code, {
      ...span,
      dataType: 'Casts',
      filter: `ability.id IN (${[...CONSUMABLES.keys()].join(', ')})`,
    }),
    fights.length > 0
      ? client.getEvents(summary.code, { ...span, dataType: 'CombatantInfo' })
      : Promise.resolve([]),
  ]);

  return {
    report: {
      code: summary.code,
      title: summary.title,
      zone: summary.zone?.name ?? null,
      startedAt: Math.floor(summary.startTime / 1000),
      endedAt: Math.floor(summary.endTime / 1000),
    },
    fights,
    players: summary.actors
      .filter((actor) => Number.isInteger(actor.id) && typeof actor.name === 'string')
      .map((actor) => ({
        actorId: actor.id,
        name: actor.name,
        server: actor.server ?? null,
        className: actor.subType ?? null,
      })),
    uses: consumableUses(casts),
    ...pullSnapshots(combatantInfo, new Set(fights.map((fight) => fight.fightId))),
  };
}

// The boss pulls among a report's fights, numbered per boss in the order they happened.
export function bossPulls(fights) {
  const pulls = new Map();
  return fights
    .filter((fight) => Number(fight.encounterID) > 0)
    .sort((a, b) => a.startTime - b.startTime)
    .map((fight) => {
      const pull = (pulls.get(fight.encounterID) ?? 0) + 1;
      pulls.set(fight.encounterID, pull);
      return {
        fightId: fight.id,
        encounterId: fight.encounterID,
        name: fight.name,
        kill: Boolean(fight.kill),
        pull,
        startMs: fight.startTime,
        endMs: fight.endTime,
      };
    });
}

// Casts of a consumable's spell. "begincast" events (cast bars) are not counted, only the cast.
export function consumableUses(events) {
  return events
    .filter((event) => event.type === 'cast' && CONSUMABLES.has(event.abilityGameID))
    .filter((event) => Number.isInteger(event.sourceID))
    .map((event) => ({
      fightId: Number.isInteger(event.fight) ? event.fight : null,
      actorId: event.sourceID,
      spellId: event.abilityGameID,
      timestampMs: event.timestamp,
    }));
}

// Each player's consumable buffs and gear at the start of each boss pull, from Warcraft Logs'
// combatant info events. A temporary weapon enchant (oil or stone) is recorded as an aura with
// its enchant ID, flagged by `weapon`.
export function pullSnapshots(events, bossFightIds) {
  const auras = [];
  const gear = [];
  const seen = new Set();
  for (const event of events) {
    if (event.type !== 'combatantinfo' || !bossFightIds.has(event.fight)) continue;
    if (!Number.isInteger(event.sourceID)) continue;
    // A player has one snapshot per pull.
    const key = `${event.fight}:${event.sourceID}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const base = { fightId: event.fight, actorId: event.sourceID };
    const buffs = new Set();
    for (const aura of Array.isArray(event.auras) ? event.auras : []) {
      const spellId = aura?.ability;
      if (CONSUMABLES.has(spellId) && !buffs.has(spellId)) {
        buffs.add(spellId);
        auras.push({ ...base, spellId, weapon: false });
      }
    }

    (Array.isArray(event.gear) ? event.gear : []).forEach((item, slot) => {
      const itemId = Number(item?.id) || 0;
      if (!itemId) return;
      const permanentEnchant = Number(item.permanentEnchant) || null;
      const temporaryEnchant = Number(item.temporaryEnchant) || null;
      gear.push({ ...base, slot, itemId, permanentEnchant, temporaryEnchant });
      if (temporaryEnchant && WEAPON_ENCHANTS.has(temporaryEnchant)) {
        const already = auras.some(
          (aura) =>
            aura.weapon &&
            aura.fightId === base.fightId &&
            aura.actorId === base.actorId &&
            aura.spellId === temporaryEnchant,
        );
        if (!already) auras.push({ ...base, spellId: temporaryEnchant, weapon: true });
      }
    });
  }
  return { auras, gear };
}
