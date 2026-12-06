// Item text parser: mod headers, currency stacks, and clipboard text built to make regexes backtrack.
import { describe, expect, it } from 'vitest';
import { parseCurrencyStack, parseItemText, stripMarkup } from '../src/index.ts';
import * as S from './samples.ts';

describe('parser', () => {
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
