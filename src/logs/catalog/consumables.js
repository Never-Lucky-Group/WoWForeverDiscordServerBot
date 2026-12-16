// The consumables /logs counts, by the spell ID Warcraft Logs reports for them (its ability
// gameID). Using one shows up as a cast of that spell; buffs such as flasks, elixirs and food also
// show up in each player's auras at the start of a boss pull.
//
// Classic-era (level 60) consumables, plus WoW Forever's own items (spell IDs from 1,200,000 up),
// checked against a real Forever report in December 2026. Forever keeps adding items: run `npm run logs:discover -- <report>` on a real report to list the spells players cast
// and the buffs they had at each pull, then add the missing ones here.
//
// Categories, in the order /logs shows them.
export const CATEGORIES = {
  flask: 'Flask',
  elixir: 'Elixir',
  potion: 'Potion',
  rune: 'Rune',
  food: 'Food',
  drink: 'Drink',
  'world-buff-item': 'Juju / Zanza',
  protection: 'Protection potion',
  other: 'Other',
};

const LIST = [
  // Flasks
  [17626, 'Flask of the Titans', 'flask'],
  [17627, 'Flask of Distilled Wisdom', 'flask'],
  [17628, 'Flask of Supreme Power', 'flask'],
  [17629, 'Flask of Chromatic Resistance', 'flask'],
  [17624, 'Flask of Petrification', 'flask'],

  // Elixirs
  [17538, 'Elixir of the Mongoose', 'elixir'],
  [11405, 'Elixir of Giants', 'elixir'],
  [17539, 'Greater Arcane Elixir', 'elixir'],
  [11390, 'Arcane Elixir', 'elixir'],
  [26276, 'Elixir of Greater Firepower', 'elixir'],
  [21920, 'Elixir of Frost Power', 'elixir'],
  [11474, 'Elixir of Shadow Power', 'elixir'],
  [11334, 'Elixir of Greater Agility', 'elixir'],
  [11396, 'Elixir of Greater Intellect', 'elixir'],
  [3593, 'Elixir of Fortitude', 'elixir'],
  [11348, 'Elixir of Superior Defense', 'elixir'],
  [3222, "Lesser Troll's Blood Elixir", 'elixir'],
  [24363, 'Mageblood Potion', 'elixir'],
  [24361, "Major Troll's Blood Potion", 'elixir'],
  [17535, 'Elixir of the Sages', 'elixir'],
  [17537, 'Elixir of Brute Force', 'elixir'],
  [10667, 'R.O.I.D.S.', 'elixir'],
  [10669, 'Ground Scorpok Assay', 'elixir'],
  [10692, 'Cerebral Cortex Compound', 'elixir'],
  [10693, 'Gizzard Gum', 'elixir'],
  [10668, 'Lung Juice Cocktail', 'elixir'],
  // WoW Forever elixirs
  [1250931, 'Elixir of Greater Fortitude', 'elixir'],
  [1250920, 'Elixir of the Phalanx', 'elixir'],
  [1245244, 'Minor Arcane Elixir', 'elixir'],
  [1250944, 'Lesser Mageblood Elixir', 'elixir'],

  // Potions
  [17534, 'Major Healing Potion', 'potion'],
  [17531, 'Major Mana Potion', 'potion'],
  [17530, 'Superior Mana Potion', 'potion'],
  [11903, 'Greater Mana Potion', 'potion'],
  [22729, 'Major Rejuvenation Potion', 'potion'],
  [17528, 'Mighty Rage Potion', 'potion'],
  [6615, 'Free Action Potion', 'potion'],
  [3169, 'Limited Invulnerability Potion', 'potion'],
  [11359, 'Restorative Potion', 'potion'],
  [17540, 'Greater Stoneshield Potion', 'potion'],
  [9512, 'Thistle Tea', 'potion'],
  [11732, 'Major Healthstone', 'potion'],
  // WoW Forever potions
  [1251931, 'Superior Spellblasting Potion', 'potion'],
  [1251940, 'Major Frenzy Potion', 'potion'],

  // Protection potions
  [17543, 'Greater Fire Protection Potion', 'protection'],
  [17544, 'Greater Frost Protection Potion', 'protection'],
  [17546, 'Greater Nature Protection Potion', 'protection'],
  [17548, 'Greater Shadow Protection Potion', 'protection'],
  [17549, 'Greater Arcane Protection Potion', 'protection'],

  // Runes
  [27869, 'Dark Rune', 'rune'],
  [16666, 'Demonic Rune', 'rune'],

  // Food ("Well Fed" and similar buffs)
  [18192, 'Grilled Squid', 'food'],
  [24799, 'Smoked Desert Dumplings', 'food'],
  [25661, "Dirge's Kickin' Chimaerok Chops", 'food'],
  [18194, 'Nightfin Soup', 'food'],
  [22730, 'Runn Tum Tuber Surprise', 'food'],
  [18125, 'Blessed Sunfruit', 'food'],
  [18141, 'Blessed Sunfruit Juice', 'drink'],
  // WoW Forever's food buffs are all called "Well Fed" (one ID per food); /logs groups them as
  // one. Not 1243969 "Well Fed XP Boost", which every player has at every pull.
  [1249520, 'Well Fed', 'food'],
  [1249927, 'Well Fed', 'food'],
  [1248420, 'Well Fed', 'food'],
  [1248422, 'Well Fed', 'food'],
  [1248406, 'Well Fed', 'food'],
  [1249523, 'Well Fed', 'food'],
  [1249519, 'Well Fed', 'food'],

  // Juju and Zanza
  [16323, 'Juju Power', 'world-buff-item'],
  [16329, 'Juju Might', 'world-buff-item'],
  [17038, 'Winterfall Firewater', 'world-buff-item'],
  [24382, 'Spirit of Zanza', 'world-buff-item'],
  [24383, 'Swiftness of Zanza', 'world-buff-item'],
  [24417, 'Sheen of Zanza', 'world-buff-item'],
];

// Spell ID → { id, name, category }.
export const CONSUMABLES = new Map(
  LIST.map(([id, name, category]) => [id, { id, name, category }]),
);

// Temporary weapon enchants (oils, sharpening stones and weightstones), by the enchant ID that
// Warcraft Logs reports as a gear slot's temporaryEnchant. Checked at each boss pull.
export const WEAPON_ENCHANTS = new Map(
  [
    [2628, 'Brilliant Wizard Oil'],
    [2629, 'Brilliant Mana Oil'],
    [2506, 'Elemental Sharpening Stone'],
    [1643, 'Dense Sharpening Stone'],
    [1703, 'Dense Weightstone'],
    [2623, 'Minor Wizard Oil'],
    [2624, 'Minor Mana Oil'],
    [2625, 'Lesser Mana Oil'],
    [2626, 'Lesser Wizard Oil'],
    [2627, 'Wizard Oil'],
    [25, 'Shadow Oil'],
  ].map(([id, name]) => [id, { id, name, category: 'weapon' }]),
);

export const WEAPON_CATEGORY_LABEL = 'Weapon oil / stone';

export function categoryLabel(category) {
  return category === 'weapon' ? WEAPON_CATEGORY_LABEL : (CATEGORIES[category] ?? category);
}

// Sort key for a category, in the order of CATEGORIES with weapon enchants last.
export function categoryOrder(category) {
  const index = Object.keys(CATEGORIES).indexOf(category);
  return index === -1 ? Object.keys(CATEGORIES).length : index;
}
