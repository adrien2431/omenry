// Parser for the item text the game puts on the clipboard with Ctrl+Alt+C (advanced mod descriptions).
// Works on Ctrl+C text too (no mod headers), with less information.

export type ModKind = 'prefix' | 'suffix' | 'implicit' | 'unique' | 'corruption' | 'enchant' | 'rune' | 'other';

export interface ParsedMod {
  kind: ModKind;
  affix?: string;          // "Virile", "of the Brute"
  tier?: number;           // 1 = best
  tags: string[];
  fractured: boolean;
  desecrated: boolean;
  crafted: boolean;
  unrevealed: boolean;     // "Desecrated Prefix/Suffix" placeholder
  lines: string[];         // stat lines, annotations stripped
  values: number[];        // rolled values, in line order
  ranges: [number, number][]; // tier range per value when shown "v(min-max)"
}

export interface ParsedItem {
  itemClass: string;
  rarity: 'Normal' | 'Magic' | 'Rare' | 'Unique' | 'Currency' | 'Gem' | string;
  name: string;            // rare/unique name, or full magic name
  baseType: string;        // may be '' for magic items (resolved later against known bases)
  ilvl: number;
  quality: number;
  qualityTags: string[];    // catalyst quality, as mod tags ("Quality (Attack Modifiers)" -> attack)
  corrupted: boolean;
  sanctified: boolean;
  mirrored: boolean;
  fractured: boolean;
  unidentified: boolean;
  advanced: boolean;       // text had { ... } mod headers (Ctrl+Alt+C)
  sockets: number;
  mods: ParsedMod[];       // explicit affixes (prefix/suffix), in item order
  otherMods: ParsedMod[];  // implicits, enchants, runes, corruption implicits
  raw: string;
}

const SEP = /^-{8}$/;
const HEADER = /^\{\s*(?<kind>[^"}—]+?)(?:\s+"(?<name>[^"]*)")?(?:\s*\(Tier:\s*(?<tier>\d+)\))?(?:\s*\(Rank:\s*\d+\))?\s*(?:—\s*(?<tags>[^}—]*))?(?:—[^}]*)?\}$/;
const NUM = /(?<value>(?<![\d)])[+-]?\d+(?:\.\d+)?)(?:\((?<min>-?[\d.]+)(?:-(?<max>-?[\d.]+))?\))?/g;

export function isItemText(text: string): boolean {
  return /^(Item Class|Rarity):/m.test(text.trimStart().split('\n')[0] ?? '');
}

export function parseItemText(text: string): ParsedItem {
  const raw = text.replace(/\r/g, '');
  const lines = raw.split('\n').map((l) => l.trimEnd());
  const sections: string[][] = [[]];
  for (const l of lines) {
    if (SEP.test(l.trim())) sections.push([]);
    else if (l.trim() !== '') sections[sections.length - 1].push(l.trim());
  }

  const item: ParsedItem = {
    itemClass: '', rarity: '', name: '', baseType: '', ilvl: 0, quality: 0, qualityTags: [], corrupted: false, sanctified: false,
    mirrored: false, fractured: false, unidentified: false, advanced: /^\{.*\}$/m.test(raw), sockets: 0,
    mods: [], otherMods: [], raw,
  };

  // Name plate
  const plate = sections[0] ?? [];
  const rest: string[] = [];
  for (const l of plate) {
    const m = /^Item Class:\s*(.+)$/.exec(l); if (m) { item.itemClass = m[1]; continue; }
    const r = /^Rarity:\s*(.+)$/.exec(l); if (r) { item.rarity = r[1]; continue; }
    rest.push(stripMarkup(l));
  }
  if (item.rarity === 'Rare' || item.rarity === 'Unique') { item.name = rest[0] ?? ''; item.baseType = rest[1] ?? rest[0] ?? ''; }
  else { item.name = rest[0] ?? ''; item.baseType = item.rarity === 'Normal' ? rest[0] ?? '' : ''; }

  for (const sec of sections.slice(1)) {
    const first = sec[0] ?? '';
    // Simple flags
    if (sec.length === 1) {
      if (first === 'Corrupted' || first === 'Twice Corrupted') { item.corrupted = true; continue; }
      if (first === 'Sanctified') { item.sanctified = true; continue; }
      if (first === 'Mirrored') { item.mirrored = true; continue; }
      if (first === 'Fractured Item') { item.fractured = true; continue; }
      if (/^Unidentified/.test(first)) { item.unidentified = true; continue; }
    }
    const il = sec.map((l) => /^Item Level:\s*(\d+)/.exec(l)).find(Boolean);
    if (il) { item.ilvl = Number(il[1]); continue; }
    const q = sec.map((l) => /^Quality(?: \(([^)]*)\))?:\s*\+?(\d+)%/.exec(l)).find(Boolean);
    if (q) { item.quality = Number(q[2]); if (q[1]) item.qualityTags = catalystTags(q[1]); }
    const so = sec.map((l) => /^Sockets:\s*(.+)$/.exec(l)).find(Boolean);
    if (so) { item.sockets = so[1].trim().split(/\s+/).length; continue; }

    if (sec.some((l) => l.startsWith('{'))) {
      parseModSection(sec, item);
      continue;
    }
    // Annotated lines without headers (runes, enchants, Ctrl+C explicits)
    if (sec.every((l) => /\((enchant|rune|added rune)\)$/.test(l))) {
      for (const l of sec) item.otherMods.push(plainMod(l, /\(enchant\)$/.test(l) ? 'enchant' : 'rune'));
      continue;
    }
    if (sec.some((l) => /\((implicit)\)$/.test(l))) {
      for (const l of sec) item.otherMods.push(plainMod(l, 'implicit'));
      continue;
    }
  }
  if (item.mods.some((m) => m.fractured)) item.fractured = true;
  return item;
}

function parseModSection(sec: string[], item: ParsedItem) {
  let cur: ParsedMod | null = null;
  const flush = () => {
    if (!cur) return;
    if (cur.kind === 'prefix' || cur.kind === 'suffix') item.mods.push(cur);
    else item.otherMods.push(cur);
    cur = null;
  };
  for (const l of sec) {
    if (l.startsWith('{') && l.endsWith('}')) {
      flush();
      const h = HEADER.exec(l);
      const kindText = (h?.groups?.kind ?? l.slice(1, -1)).trim();
      cur = {
        kind: kindOf(kindText),
        affix: h?.groups?.name,
        tier: h?.groups?.tier ? Number(h.groups.tier) : undefined,
        tags: (h?.groups?.tags ?? '').split(',').map((s) => s.trim()).filter(Boolean),
        fractured: /Fractured/.test(kindText),
        desecrated: /Desecrated/.test(kindText),
        crafted: /Crafted/.test(kindText),
        unrevealed: false, lines: [], values: [], ranges: [],
      };
      continue;
    }
    if (!cur) continue;
    if (/^Desecrated (Prefix|Suffix)$/.test(l)) { cur.unrevealed = true; cur.desecrated = true; continue; }
    if (/^\(.*\)$/.test(l)) continue; // reminder text
    addLine(cur, l);
  }
  flush();
}

function kindOf(t: string): ModKind {
  if (/Prefix/.test(t)) return 'prefix';
  if (/Suffix/.test(t)) return 'suffix';
  if (/Implicit/.test(t)) return 'implicit';
  if (/Unique/.test(t)) return 'unique';
  if (/Corruption/.test(t)) return 'corruption';
  return 'other';
}

function plainMod(l: string, kind: ModKind): ParsedMod {
  const m: ParsedMod = { kind, tags: [], fractured: false, desecrated: false, crafted: false, unrevealed: false, lines: [], values: [], ranges: [] };
  addLine(m, l);
  return m;
}

function addLine(m: ParsedMod, l: string) {
  let line = stripMarkup(l).replace(/\s+—\s+Unscalable Value$/, '');
  const ann = /\s+\((desecrated|fractured|crafted|implicit|enchant|rune|added rune)\)$/.exec(line);
  if (ann) {
    if (ann[1] === 'desecrated') m.desecrated = true;
    if (ann[1] === 'fractured') m.fractured = true;
    if (ann[1] === 'crafted') m.crafted = true;
    line = line.slice(0, ann.index);
  }
  for (const n of line.matchAll(NUM)) {
    m.values.push(Number(n.groups!.value));
    if (n.groups!.min !== undefined) {
      const a = Number(n.groups!.min), b = n.groups!.max !== undefined ? Number(n.groups!.max) : a;
      m.ranges.push([Math.min(a, b), Math.max(a, b)]);
    }
  }
  // Template form: "+# to maximum Life" (ranges removed)
  m.lines.push(line.replace(/\((-?[\d.]+)(?:-(-?[\d.]+))?\)/g, ''));
}

const CATALYST: [RegExp, string[]][] = [
  [/life and mana/i, ['life', 'mana']], [/attack/i, ['attack']], [/caster/i, ['caster']], [/defen/i, ['defences']],
  [/fire/i, ['fire']], [/cold/i, ['cold']], [/lightning/i, ['lightning']], [/elemental/i, ['elemental']], [/physical/i, ['physical']], [/chaos/i, ['chaos']], [/speed/i, ['speed']],
  [/attribute/i, ['attribute']], [/armour|evasion|energy shield/i, ['defences']], [/minion/i, ['minion']], [/resist/i, ['resistance']], [/critical/i, ['critical']], [/life/i, ['life']], [/mana/i, ['mana']],
];
function catalystTags(label: string): string[] {
  for (const [re, tags] of CATALYST) if (re.test(label)) return tags;
  return [];
}

export function stripMarkup(s: string): string {
  return s.replace(/\[([^\]|]+)\|([^\]]+)\]/g, '$2').replace(/\[([^\]]+)\]/g, '$1');
}

/** Turns a stat line into a template with '#' for numbers, for matching against mod texts. */
export function templateOf(line: string): string {
  return line.replace(/\((-?[\d.]+)(?:-(-?[\d.]+))?\)/g, '').replace(/[+-]?\d+(?:\.\d+)?/g, '#').replace(/\s+/g, ' ').trim().toLowerCase();
}

/** "Stack Size: 12/40" on a currency / omen / essence / bone: returns the name and count (for the inventory). */
export function parseCurrencyStack(text: string): { name: string; count: number; itemClass: string } | undefined {
  const t = text.replace(/\r/g, '');
  const rarity = /^Rarity:\s*(.+)$/m.exec(t)?.[1];
  if (rarity !== 'Currency') return undefined;
  const cls = /^Item Class:\s*(.+)$/m.exec(t)?.[1] ?? '';
  const lines = t.split('\n').map((l) => l.trim());
  const ri = lines.findIndex((l) => l.startsWith('Rarity:'));
  const name = stripMarkup(lines[ri + 1] ?? '');
  const st = /^Stack Size:\s*([\d,. ]+)\s*\/\s*[\d,. ]+/m.exec(t);
  const count = st ? Number(st[1].replace(/[^\d]/g, '')) : 1;
  return name ? { name, count, itemClass: cls } : undefined;
}
