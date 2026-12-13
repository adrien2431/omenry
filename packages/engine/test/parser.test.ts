// Item text parser: mod headers, currency stacks, and clipboard text built to make regexes backtrack.
import { describe, expect, it } from 'vitest';
import { parseCurrencyStack, parseItemText, stripMarkup } from '../src/index.ts';
import * as S from './samples.ts';

describe('parser', () => {
  it('drops the Superior/Exceptional prefix from a normal item base type', () => {
    const text = 'Item Class: Boots\nRarity: Normal\nExceptional Drakeskin Boots\n--------\nEvasion Rating: 255\n--------\nItem Level: 80';
    expect(parseItemText(text).baseType).toBe('Drakeskin Boots');
    expect(parseItemText(text.replace('Exceptional', 'Superior')).baseType).toBe('Drakeskin Boots');
  });

  it('reads mod headers: side, name, tier and tags', () => {
    const it = parseItemText(S.RARE_AMULET);
    expect(it.itemClass).toBe('Amulets');
    expect(it.rarity).toBe('Rare');
    expect(it.mods.length).toBeGreaterThan(2);
    for (const m of it.mods) {
      expect(['prefix', 'suffix']).toContain(m.kind);
      expect(m.tier).toBeGreaterThan(0);
      expect(m.affix).toBeTruthy();
    }
    expect(it.mods.some((m) => m.tags.length > 0)).toBe(true);
  });

  it('parses a header with name, tier, rank and tags', () => {
    const txt = 'Item Class: Rings\nRarity: Magic\nHale Ruby Ring\n--------\nItem Level: 80\n--------\n'
      + '{ Fractured Prefix Modifier "Hale" (Tier: 3) (Rank: 2) — Life }\n+60(60-69) to maximum Life (fractured)\n';
    const m = parseItemText(txt).mods[0];
    expect(m).toMatchObject({ kind: 'prefix', affix: 'Hale', tier: 3, tags: ['Life'], fractured: true });
  });

  it('reads the explicit lines of a plain Ctrl+C copy, and only those', () => {
    // LIFE_RES_RING as Ctrl+C prints it: no headers, no ranges, the implicit marked "(implicit)".
    const plain = S.LIFE_RES_RING.split('\n').filter((l) => !l.startsWith('{')).join('\n')
      .replace(/\((-?[\d.]+)-(-?[\d.]+)\)/g, '').replace('+9% to all Elemental Resistances', '+9% to all Elemental Resistances (implicit)');
    const it = parseItemText(plain);
    expect(it.advanced).toBe(false);
    expect(it.mods).toEqual([]);
    expect(it.plainMods.map((m) => [m.kind, m.lines[0], m.values, m.tier])).toEqual([
      ['explicit', '+112 to maximum Life', [112], undefined],
      ['explicit', '+43% to Fire Resistance', [43], undefined],
      ['explicit', '+38% to Cold Resistance', [38], undefined],
    ]);
    expect(it.otherMods.map((m) => [m.kind, m.lines[0]])).toEqual([['implicit', '+9% to all Elemental Resistances']]);
    // The advanced copy keeps its explicits in `mods` only.
    expect(parseItemText(S.LIFE_RES_RING).plainMods).toEqual([]);
  });

  it('never takes properties, runes, enchants, implicits, usage text or flags for plain explicits', () => {
    const txt = ['Item Class: Body Armours', 'Rarity: Rare', 'Hate Pelt', 'Soldier Cuirass', '--------',
      'Quality: +20% (augmented)', 'Armour: 3075 (augmented)', '--------', 'Requires: Level 65, 121 Str', '--------',
      'Sockets: S S', '--------', 'Item Level: 80', '--------', 'Allocates Cooked (enchant)', '--------',
      '54% increased Armour, Evasion and Energy Shield (rune)', '--------', '+20 to Strength (implicit)', '--------',
      'Grants Skill: Level 18 Cackling Companions', '--------', '103% increased Armour', '+70 to Armour', '+256 to Armour (desecrated)',
      '--------', 'Right click to drink. Can only hold 2 charges.', '--------', 'Corrupted', '--------', 'Note: ~b/o 10 divine', ''].join('\n');
    const it = parseItemText(txt);
    expect(it.plainMods.map((m) => m.lines[0])).toEqual(['103% increased Armour', '+70 to Armour', '+256 to Armour']);
    expect(it.plainMods[2].desecrated).toBe(true);
    expect(it.otherMods.map((m) => m.kind)).toEqual(['enchant', 'rune', 'implicit']);
    expect(it.corrupted).toBe(true);
    // A magic flask: its properties sit before "Item Level", its usage hint ends with a period.
    const flask = parseItemText(['Item Class: Life Flasks', 'Rarity: Magic', 'Substantial Ultimate Life Flask', '--------',
      'Recovers 1000 Life over 3 Seconds', 'Consumes 10 of 75 Charges on use', '--------', 'Requires: Level 60', '--------',
      'Item Level: 70', '--------', '40% increased Amount Recovered', '--------',
      'Right click to drink. Can only hold charges while in belt. Refills as you kill monsters.', ''].join('\n'));
    expect(flask.plainMods.map((m) => m.lines[0])).toEqual(['40% increased Amount Recovered']);
    // Normal items have no explicits; unidentified rares show none.
    expect(parseItemText(['Item Class: Rings', 'Rarity: Rare', 'Prismatic Ring', '--------', 'Item Level: 80', '--------', 'Unidentified', ''].join('\n')).plainMods).toEqual([]);
  });

  it('reads a currency stack', () => {
    const txt = 'Item Class: Stackable Currency\nRarity: Currency\nExalted Orb\n--------\nStack Size: 1,234/5,000\n';
    expect(parseCurrencyStack(txt)).toEqual({ name: 'Exalted Orb', count: 1234, itemClass: 'Stackable Currency' });
  });

  it('stays fast on hostile clipboard text', () => {
    const spaces = ' '.repeat(50_000);
    const t0 = Date.now();
    parseItemText(`Item Class:${spaces}x\nRarity:${spaces}\nSockets:${spaces}\n--------\n{${spaces}Prefix${spaces}\n`);
    parseCurrencyStack(`Rarity: Currency\nItem Class:${spaces}\nStack Size:${spaces}1${spaces}/`);
    stripMarkup('['.repeat(50_000) + '\\');
    expect(Date.now() - t0).toBeLessThan(500);
  });
});
