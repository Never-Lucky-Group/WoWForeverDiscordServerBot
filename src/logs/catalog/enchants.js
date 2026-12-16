// Gear slots and permanent enchants, for /logs enchants.
//
// Warcraft Logs reports each player's gear at the start of a boss pull as a list indexed by
// equipment slot, with the permanent enchant's ID (permanentEnchant). It gives no enchant names,
// so known ones are named here; others show as "Enchant #<id>". This is a starter list of
// Classic-era enchants whose IDs still need checking against real reports: fix or add them as
// they appear (`npm run logs:discover -- <report>` lists the enchant IDs it finds).

// Index in Warcraft Logs' gear list → slot name.
export const SLOTS = [
  'Head',
  'Neck',
  'Shoulders',
  'Shirt',
  'Chest',
  'Waist',
  'Legs',
  'Feet',
  'Wrists',
  'Hands',
  'Finger 1',
  'Finger 2',
  'Trinket 1',
  'Trinket 2',
  'Back',
  'Main hand',
  'Off hand',
  'Ranged',
  'Tabard',
];

// Slots counted as enchantable when they hold an item. The off hand counts only when enchanted,
// because the report does not say whether it holds a weapon or shield (enchantable) or a held-in-
// off-hand item (not). The neck counts because WoW Forever has neck enchants. Rings, trinkets,
// waist and ranged are not counted.
export const ENCHANTABLE_SLOTS = new Set([0, 1, 2, 4, 6, 7, 8, 9, 14, 15]);
export const OFF_HAND_SLOT = 16;

// Permanent enchant ID → name.
export const ENCHANT_NAMES = new Map([
  // Weapon
  [1900, 'Crusader'],
  [1898, 'Lifestealing'],
  [803, 'Fiery Weapon'],
  [2504, 'Spell Power'],
  [2505, 'Healing Power'],
  [1897, 'Superior Striking'],
  [2646, 'Agility (2H)'],
  [1903, 'Major Spirit'],
  [1904, 'Major Intellect'],
  [2567, 'Mighty Spirit'],
  [2568, 'Mighty Intellect'],
  [1896, 'Superior Impact'],
  [963, 'Major Striking'],
  [1894, 'Icy Chill'],
  [1899, 'Unholy Weapon'],
  [2443, "Winter's Might"],
  // Chest
  [1891, 'Greater Stats'],
  [1892, 'Major Health'],
  [1893, 'Major Mana'],
  [928, 'Stats'],
  // Bracers
  [1885, 'Superior Strength'],
  [1886, 'Superior Stamina'],
  [2566, 'Healing Power'],
  [2565, 'Mana Regeneration'],
  [1883, 'Greater Intellect'],
  [1884, 'Superior Spirit'],
  [927, 'Greater Strength'],
  // Gloves
  [2613, 'Threat'],
  [2614, 'Shadow Power'],
  [2615, 'Frost Power'],
  [2616, 'Fire Power'],
  [2617, 'Healing Power'],
  [1887, 'Greater Agility'],
  [931, 'Minor Haste'],
  // Boots
  [911, 'Minor Speed'],
  [929, 'Greater Stamina'],
  [904, 'Greater Agility'],
  [851, 'Spirit'],
  // Back
  [849, 'Lesser Agility'],
  [1888, 'Greater Resistance'],
  [2621, 'Subtlety'],
  [2622, 'Dodge'],
  [1889, 'Superior Defense'],
  [2463, 'Greater Fire Resistance'],
  [1257, 'Greater Arcane Resistance'],
  [903, 'Resistance'],
  // Head and legs (librams and arcanums)
  [2543, 'Arcanum of Rapidity'],
  [2544, 'Arcanum of Focus'],
  [2545, 'Arcanum of Protection'],
  [2583, 'Presence of Might'],
  [2584, "Syncretist's Sigil"],
  [2585, "Death's Embrace"],
  [2586, "Falcon's Call"],
  [2587, "Vodouisant's Vigilant Embrace"],
  [2588, 'Presence of Sight'],
  [2589, 'Hoodoo Hex'],
  [2590, 'Prophetic Aura'],
  [2591, "Animist's Caress"],
  // Shoulders
  [2604, 'Zandalar Signet of Mojo'],
  [2605, 'Zandalar Signet of Serenity'],
  [2606, 'Zandalar Signet of Might'],
  [2715, 'Resilience of the Scourge'],
  [2716, 'Fortitude of the Scourge'],
  [2717, 'Might of the Scourge'],
  [2721, 'Power of the Scourge'],
]);

export function enchantName(id) {
  return ENCHANT_NAMES.get(id) ?? `Enchant #${id}`;
}

export function slotName(index) {
  return SLOTS[index] ?? `Slot ${index}`;
}

// Whether the slot at `index` counts toward "enchanted out of enchantable" for this item.
export function isEnchantable(index, { itemId, permanentEnchant }) {
  if (!itemId) return false;
  if (index === OFF_HAND_SLOT) return Boolean(permanentEnchant);
  return ENCHANTABLE_SLOTS.has(index);
}
