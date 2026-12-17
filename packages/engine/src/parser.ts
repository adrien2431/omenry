// Parser for the item text the game puts on the clipboard with Ctrl+Alt+C (advanced mod descriptions).
// Works on Ctrl+C text too (no mod headers), with less information.

/** 'explicit': an affix read from a plain Ctrl+C copy (no header, so side and tier unknown). */
export type ModKind = 'prefix' | 'suffix' | 'explicit' | 'implicit' | 'unique' | 'corruption' | 'enchant' | 'rune' | 'other';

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
  /** The same ranges, per line (a line with a fixed value and one with a range stay apart). */
  lineRanges?: [number, number][][];
  /** 1.0 Reforging: a Forgemark ("Perfect Forgemark (Armour)") or Bloodmark ("Bloodmarked by Eldra") line. Alone in its
   *  block it is the mark waiting for the bench; "upgrade" (Upgrading Forgemark) sits on the mod it will raise. */
  mark?: { tier: 'normal' | 'greater' | 'perfect' | 'upgrade' | 'blood'; vial?: string };
}

/** Trade site stat texts (explicit.forgemarked): "Forgemark (Weapons)", "Greater Forgemark (Armour)", "Perfect Forgemark
 *  (Jewellery)", "Forgemark (Jewel)", "Upgrading Forgemark (Armour)", "Bloodmarked by Eldra", "Bloodmarked by Sevira
 *  (Jewellery)". */
const FORGEMARK_LINE = /^(Greater |Perfect |Upgrading )?Forgemark(?: \((?:Weapons?|Armour|Jewellery|Jewels?)\))?$/i;
const BLOODMARK_LINE = /^Bloodmarked by (Komaki|Eldra|Rithva|Sevira)(?: \([^)]*\))?$/i;
export function markOf(line: string): ParsedMod['mark'] | undefined {
  const l = stripMarkup(line).replace(/(\s+\((?:fractured|crafted|desecrated)\))+$/, '').trim();
  const f = FORGEMARK_LINE.exec(l);
  if (f) {
    const w = (f[1] ?? '').trim().toLowerCase();
    return { tier: w === 'upgrading' ? 'upgrade' : w === 'greater' || w === 'perfect' ? w : 'normal' };
  }
  const b = BLOODMARK_LINE.exec(l);
  if (b) return { tier: 'blood', vial: `Bloodvial of ${b[1][0].toUpperCase()}${b[1].slice(1).toLowerCase()}` };
  return undefined;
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
  /** Explicit lines of a plain Ctrl+C copy of a magic or rare item (no headers): one mod per line, kind 'explicit',
   *  no side, tier or ranges. Kept apart from `mods`, which the engine resolves by side; the price check uses both. */
  plainMods: ParsedMod[];
  otherMods: ParsedMod[];  // implicits, enchants, runes, corruption implicits
  raw: string;
}

const SEP = /^-{8}$/;
/**
 * Mod header of an advanced copy: { Prefix Modifier "Hale" (Tier: 1) — Life }. Parsed by hand: a single regex for it
 * backtracks badly on long runs of spaces (the clipboard is untrusted input).
 */
function parseHeader(l: string): { kind: string; name?: string; tier?: number; tags: string[] } {
  const body = l.slice(1, -1);
  const dash = body.indexOf('—');
  const head = dash < 0 ? body : body.slice(0, dash);
  const q1 = head.indexOf('"'), q2 = q1 < 0 ? -1 : head.indexOf('"', q1 + 1);
  const paren = head.indexOf('(');
  const kindEnd = Math.min(q1 < 0 ? head.length : q1, paren < 0 ? head.length : paren);
  const tier = /\(Tier: ?(\d+)\)/.exec(head)?.[1];
  const tags = dash < 0 ? '' : body.slice(dash + 1).split('—')[0];
  return {
    kind: head.slice(0, kindEnd).trim(),
    name: q2 > q1 ? head.slice(q1 + 1, q2) : undefined,
    tier: tier ? Number(tier) : undefined,
    tags: tags.split(',').map((s) => s.trim()).filter(Boolean),
  };
}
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
    mods: [], plainMods: [], otherMods: [], raw,
  };

  // Name plate
  const plate = sections[0] ?? [];
  const rest: string[] = [];
  for (const l of plate) {
    const m = /^Item Class:\s*(\S.*)$/.exec(l); if (m) { item.itemClass = m[1]; continue; }
    const r = /^Rarity:\s*(\S.*)$/.exec(l); if (r) { item.rarity = r[1]; continue; }
    rest.push(stripMarkup(l));
  }
  if (item.rarity === 'Rare' || item.rarity === 'Unique') { item.name = rest[0] ?? ''; item.baseType = rest[1] ?? rest[0] ?? ''; }
  // Normal items prefix the base with their quality/socket tier ("Superior", "Exceptional"), which no base type carries.
  else { item.name = rest[0] ?? ''; item.baseType = item.rarity === 'Normal' ? (rest[0] ?? '').replace(/^(Superior|Exceptional) /, '') : ''; }

  // Plain Ctrl+C: the explicit block is the first unannotated section after "Item Level" (see plainExplicits).
  const plain = !item.advanced && (item.rarity === 'Rare' || item.rarity === 'Magic');
  let afterIlvl = false;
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
    if (il) { item.ilvl = Number(il[1]); afterIlvl = true; continue; }
    const q = sec.map((l) => /^Quality(?: \(([^)]*)\))?:\s*\+?(\d+)%/.exec(l)).find(Boolean);
    if (q) { item.quality = Number(q[2]); if (q[1]) item.qualityTags = catalystTags(q[1]); }
    const so = sec.map((l) => /^Sockets:\s*(\S.*)$/.exec(l)).find(Boolean);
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
    if (plain && afterIlvl && !item.plainMods.length && isPlainExplicitSection(sec)) {
      for (const l of sec) {
        const m = plainMod(l, 'explicit');
        // An unrevealed desecrated mod reads "Desecrated Prefix" / "Desecrated Suffix" in a plain copy too.
        if (/^Desecrated (Prefix|Suffix)$/.test(l)) { m.unrevealed = true; m.desecrated = true; }
        item.plainMods.push(m);
      }
    }
  }
  if ([...item.mods, ...item.plainMods].some((m) => m.fractured)) item.fractured = true;
  return item;
}

const FLAG_LINE = /^(Corrupted|Twice Corrupted|Sanctified|Mirrored|Fractured Item|Unidentified|Unmodifiable|Split)$/;
/** Plain Ctrl+C: is this section the explicit block? Its lines are bare stat lines: no "Key: value" property, no
 *  implicit/enchant/rune mark, no header, no sentence ending in a period (usage hints, flavour), no flag, and at least
 *  one number. Properties, requirements and sockets sit before "Item Level" and are never looked at. */
function isPlainExplicitSection(sec: string[]): boolean {
  if (!sec.length || !sec.some((l) => /\d/.test(l))) return false;
  return sec.every((l) => !/^[A-Z][A-Za-z' ]*:\s/.test(l) && !/\.$/.test(l) && !/^[{}]|[{}]$/.test(l) && !FLAG_LINE.test(l)
    && !/\((implicit|enchant|rune|added rune|augmented)\)$/.test(l));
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
      const h = parseHeader(l);
      const kindText = h.kind;
      cur = {
        kind: kindOf(kindText),
        affix: h.name,
        tier: h.tier,
        tags: h.tags,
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
    if (/^Cannot be Fractured\.?$/i.test(l)) continue; // 1.0: desecrated mods say so (not a stat line)
    const mark = markOf(l);
    if (mark) { cur.mark = mark; if (/\(fractured\)$/.test(l)) cur.fractured = true; continue; }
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
  // Trailing tags, possibly stacked: 1.0 shows mods both crafted and fractured (Essence of the Breach) with both.
  for (let ann; (ann = /\s+\((desecrated|fractured|crafted|implicit|enchant|rune|added rune)\)$/.exec(line)); ) {
    if (ann[1] === 'desecrated') m.desecrated = true;
    if (ann[1] === 'fractured') m.fractured = true;
    if (ann[1] === 'crafted') m.crafted = true;
    line = line.slice(0, ann.index);
  }
  const lr: [number, number][] = [];
  for (const n of line.matchAll(NUM)) {
    m.values.push(Number(n.groups!.value));
    if (n.groups!.min !== undefined) {
      const a = Number(n.groups!.min), b = n.groups!.max !== undefined ? Number(n.groups!.max) : a;
      m.ranges.push([Math.min(a, b), Math.max(a, b)]);
      lr.push([Math.min(a, b), Math.max(a, b)]);
    }
  }
  (m.lineRanges ??= []).push(lr);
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
  // No '[' inside the brackets: a run of '[' would make each start rescan the line.
  return s.replace(/\[([^\][|]+)\|([^\][]+)\]/g, '$2').replace(/\[([^\][]+)\]/g, '$1');
}

/** Turns a stat line into a template with '#' for numbers, for matching against mod texts. */
export function templateOf(line: string): string {
  return line.replace(/\((-?[\d.]+)(?:-(-?[\d.]+))?\)/g, '').replace(/[+-]?\d+(?:\.\d+)?/g, '#').replace(/\s+/g, ' ').trim().toLowerCase();
}

/** "Stack Size: 12/40" on a currency / omen / essence / bone: returns the name and count (for the inventory). */
export function parseCurrencyStack(text: string): { name: string; count: number; itemClass: string } | undefined {
  const lines = text.replace(/\r/g, '').split('\n').map((l) => l.trim());
  const field = (key: string) => lines.find((l) => l.startsWith(key))?.slice(key.length).trim();
  if (field('Rarity:') !== 'Currency') return undefined;
  const cls = field('Item Class:') ?? '';
  const ri = lines.findIndex((l) => l.startsWith('Rarity:'));
  const name = stripMarkup(lines[ri + 1] ?? '');
  const st = lines.find((l) => l.startsWith('Stack Size:'));
  const slash = st ? st.indexOf('/') : -1;
  const count = st && slash > 0 ? Number(st.slice(11, slash).replace(/[^\d]/g, '')) || 1 : 1;
  return name ? { name, count, itemClass: cls } : undefined;
}
