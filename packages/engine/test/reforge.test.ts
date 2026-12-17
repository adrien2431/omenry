// 1.0 Reforging (Conquerors of Wraeclast): Forgemarks, Bloodvials (Bloodvial of Eldra...), the Reforging Bench.
import { describe, expect, it } from 'vitest';
import { game } from './load.ts';
import {
  apply, bloodvialsFor, bloodforgedCandidates, currencyCatalog, describeAction, actionItems, emptyPrices, ladders, parseItemText, plan,
  resolveItem, resolveTarget, Advisor, GOALS, type ItemState,
} from '../src/index.ts';
import { RARE_BODY } from './samples.ts';

const robe = game.data.bases.find((b) => b.name === 'Vile Robe')!;
const L = ladders(game, robe.pool);
const ladder = (re: RegExp) => L.find((l) => re.test(l.label))!;
const top = (re: RegExp) => ladder(re).tiers.find((m) => m.level <= 82)!.id;

/** Vile Robe, ilvl 82: two good ES prefixes, one life prefix, three unwanted suffixes. */
const ROBE: ItemState = {
  base: robe.id, pool: robe.pool, ilvl: 82, rarity: 'rare',
  mods: [
    { id: top(/^\+# to maximum Energy Shield$/), side: 'prefix' },
    { id: top(/^#% increased Energy Shield$/), side: 'prefix' },
    { id: top(/^\+# to maximum Life$/), side: 'prefix' },
    { id: top(/^\+#% to Fire Resistance$/), side: 'suffix' },
    { id: top(/^\+# to Stun Threshold$/), side: 'suffix' },
    { id: top(/^\+# to Intelligence$/), side: 'suffix' },
  ],
};
const sum = (r: ReturnType<typeof apply>) => r.outcomes.reduce((a, o) => a + o.p, 0);

describe('Bloodforged pools (game data)', () => {
  it('Bloodvial of Eldra: 17 armour suffixes, none on belts or shields; Sevira on amulets and belts; Rithva on rings and amulets', () => {
    const eldra = new Set(Object.values(game.data.pools).flatMap((p) => (p.bloodforged ?? []).filter((e) => e.vial === 'Bloodvial of Eldra').map((e) => e.mod)));
    expect(eldra.size).toBe(17);
    expect(game.bloodforged('Belts', 'Bloodvial of Eldra')).toEqual([]);
    expect(game.bloodforged('Belts', 'Bloodvial of Sevira').length).toBe(8);
    expect(game.bloodforged('Amulets', 'Bloodvial of Sevira').length).toBe(5);
    expect(game.bloodforged('Rings', 'Bloodvial of Rithva').length).toBe(5);
    expect(game.bloodforged('Body_Armours_int', 'Bloodvial of Eldra').map((m) => m.id)).toContain('ConquerorsBodyArmourGainLifeAsEnergyShield1');
    for (const p of Object.values(game.data.pools)) if (/Shields|Targes|Bucklers|Foci/.test(p.key)) expect(p.bloodforged ?? []).toEqual([]);
    for (const m of game.bloodforged('Gloves_str')) { expect(m.side).toBe('suffix'); expect(m.level).toBe(65); expect(m.affix).toBe('of Blood'); }
  });

  it('the vials go on their classes', () => {
    expect(bloodvialsFor('Body_Armours_int')).toEqual(['Bloodvial of Eldra']);
    expect(bloodvialsFor('Belts').sort()).toEqual(['Bloodvial of Eldra', 'Bloodvial of Sevira']);
    expect(bloodvialsFor('Amulets').sort()).toEqual(['Bloodvial of Rithva', 'Bloodvial of Sevira']);
    expect(bloodvialsFor('Rings')).toEqual(['Bloodvial of Rithva']);
    expect(bloodvialsFor('Quivers')).toEqual(['Bloodvial of Komaki']);
    expect(bloodvialsFor('Life_Flasks')).toEqual([]);
  });

  it('the Target tab can pick a Bloodforged modifier', () => {
    const l = ladder(/Life as Extra maximum Energy Shield/);
    expect(l.key.endsWith('|b')).toBe(true);
    expect(l.side).toBe('suffix');
  });

  it('Reforging materials and Bloodvials are in the currency picker', () => {
    const g = currencyCatalog(game).find((x) => x.id === 'reforging')!;
    expect(g.items).toEqual(expect.arrayContaining(['Undying Hide', 'Sovereign Iron', 'Eternal Gold', 'Raw Bloodstone', 'Bloodvial of Eldra', 'Bloodvial of Sevira']));
  });
});

describe('mark and reforge', () => {
  it('a Bloodvial of Eldra turns a suffix into one of the body armour Bloodforged suffixes, equally likely, fractured', () => {
    const r = apply(game, ROBE, { kind: 'reforge', omens: [], marks: [{ index: 3, tier: 'blood', vial: 'Bloodvial of Eldra' }] });
    expect(r.legal).toBe(true);
    expect(sum(r)).toBeCloseTo(1, 9);
    const cands = bloodforgedCandidates(game, { ...ROBE, mods: ROBE.mods.filter((_, i) => i !== 3) }, 'Bloodvial of Eldra');
    expect(r.outcomes.length).toBe(cands.length);
    for (const o of r.outcomes) {
      expect(o.p).toBeCloseTo(1 / cands.length, 9);
      const added = o.state.mods.find((m) => !ROBE.mods.some((x) => x.id === m.id))!;
      expect(game.mod(added.id).domain).toBe('conquerors');
      expect(added.side).toBe('suffix');
      expect(added.fractured).toBe(true);
      expect(o.state.mods.length).toBe(6);
    }
  });

  it('a Perfect Forgemark keeps the side and rolls at least modifier level 50 where the family has such a tier', () => {
    const r = apply(game, ROBE, { kind: 'reforge', omens: [], marks: [{ index: 2, tier: 'perfect' }] });
    expect(sum(r)).toBeCloseTo(1, 9);
    for (const o of r.outcomes) {
      const added = o.state.mods.find((m) => m.fractured)!;
      expect(added.side).toBe('prefix');
      const m = game.mod(added.id);
      const best = game.ladder(ROBE.pool, `${m.side}|${[...m.families].sort().join('+')}|${m.type}`).find((x) => x.level <= 82)!;
      expect(m.level >= 50 || m.id === best.id).toBe(true);
    }
    expect(actionItems({ kind: 'reforge', omens: [], marks: [{ index: 2, tier: 'perfect' }] }, ROBE)).toEqual(['Undying Hide']);
  });

  it('several marks: each new modifier is fractured and excludes the families of the others', () => {
    const r = apply(game, ROBE, { kind: 'reforge', omens: [], marks: [{ index: 3, tier: 'greater' }, { index: 4, tier: 'normal' }] });
    expect(sum(r)).toBeCloseTo(1, 9);
    for (const o of r.outcomes) {
      const fams = o.state.mods.flatMap((m) => game.mod(m.id).families);
      expect(new Set(fams).size).toBe(fams.length);
      expect(o.state.mods.filter((m) => m.fractured).length).toBe(2);
    }
  });

  it('the rules of the bench', () => {
    const bad = (s: ItemState, marks: any[]) => apply(game, s, { kind: 'reforge', omens: [], marks });
    expect(bad(ROBE, [{ index: 0, tier: 'blood', vial: 'Bloodvial of Eldra' }]).reason).toMatch(/suffix/);
    expect(bad(ROBE, [{ index: 3, tier: 'blood', vial: 'Bloodvial of Eldra' }, { index: 4, tier: 'blood', vial: 'Bloodvial of Eldra' }]).reason).toMatch(/one Bloodmark/);
    expect(bad(ROBE, [{ index: 3, tier: 'blood', vial: 'Bloodvial of Rithva' }]).reason).toMatch(/does not go/);
    expect(bad({ ...ROBE, mods: ROBE.mods.map((m, i) => (i === 0 ? { ...m, fractured: true } : m)) }, [{ index: 3, tier: 'perfect' }]).reason).toMatch(/fractured/);
    expect(bad({ ...ROBE, mods: ROBE.mods.map((m, i) => (i === 5 ? { ...m, desecrated: true } : m)) }, [{ index: 5, tier: 'perfect' }]).reason).toMatch(/Desecrated/);
    expect(bad({ ...ROBE, ilvl: 60 }, [{ index: 3, tier: 'blood', vial: 'Bloodvial of Eldra' }]).reason).toMatch(/item level 65/);
    expect(bad({ ...ROBE, rarity: 'magic', mods: ROBE.mods.slice(0, 1) }, [{ index: 0, tier: 'perfect' }]).reason).toMatch(/Rare/);
    expect(bad(ROBE, [{ index: 3, tier: 'perfect' }, { index: 3, tier: 'greater' }]).legal).toBe(false);
    expect(bad(ROBE, []).reason).toMatch(/Nothing is marked/);
  });

  it('marks waiting on the item: only the bench, which resolves them', () => {
    const marked: ItemState = { ...ROBE, mods: ROBE.mods.filter((_, i) => i !== 5), marks: [{ side: 'suffix', tier: 'blood', vial: 'Bloodvial of Eldra' }] };
    expect(apply(game, marked, { kind: 'exalt', strength: 'normal', omens: [] }).reason).toMatch(/Reforging Bench first/);
    const r = apply(game, marked, { kind: 'reforge', omens: [], marks: [] });
    expect(r.legal).toBe(true);
    expect(sum(r)).toBeCloseTo(1, 9);
    for (const o of r.outcomes) { expect(o.state.marks).toBeUndefined(); expect(o.state.mods.length).toBe(6); }
    expect(describeAction({ kind: 'reforge', omens: [], marks: [] })).toBe('Reforge at the Reforging Bench');
  });
});

describe('copied items', () => {
  const marked = RARE_BODY
    .replace(/\{ Prefix Modifier "Impenetrable"[^\n]*\n[^\n]*\n/, '{ Prefix Modifier }\nPerfect Forgemark (Armour)\n')
    .replace(/\{ Suffix Modifier "of Allaying"[^\n]*\n[^\n]*\n/, '{ Suffix Modifier }\nBloodmarked by Eldra\n');

  it('reads Forgemarks and Bloodmarks as marks holding their slots', () => {
    const r = resolveItem(game, parseItemText(marked));
    const s = r.state!;
    expect(s.marks).toEqual([{ side: 'prefix', tier: 'perfect' }, { side: 'suffix', tier: 'blood', vial: 'Bloodvial of Eldra' }]);
    expect(s.mods.length).toBe(4);
    expect(r.unmatched).toEqual([]);
    const a = new Advisor(game, GOALS.find((g) => g.id === 'defences')!, { prices: emptyPrices(), samples: 60 });
    expect(a.options(s).map((o) => o.action.kind)).toEqual(['reforge']);
  });

  it('reads a Bloodforged suffix as the fractured "of Blood" mod', () => {
    const text = RARE_BODY.replace(/\{ Suffix Modifier "of Allaying"[^\n]*\n[^\n]*\n/,
      '{ Fractured Suffix Modifier "of Blood" — Defences, Energy Shield }\nGain 8(5-10)% of maximum Life as Extra maximum Energy Shield (fractured)\n');
    const r = resolveItem(game, parseItemText(text));
    const m = r.state!.mods.find((x) => x.fractured)!;
    expect(m.id).toBe('ConquerorsBodyArmourGainLifeAsEnergyShield1');
    expect(m.side).toBe('suffix');
    expect(r.warnings.join(' ')).not.toMatch(/not recognised|not in Omenry/);
  });
});

describe('planner', () => {
  const target = () => resolveTarget(game, {
    pool: robe.pool, base: robe.id, ilvl: 82, basePrice: 5, mods: [
      { match: 'x', key: ladder(/^\+# to maximum Energy Shield$/).key, maxTier: 2 },
      { match: 'x', key: ladder(/^#% increased Energy Shield$/).key, maxTier: 2 },
      { match: 'x', key: ladder(/Life as Extra maximum Energy Shield/).key },
    ],
  }).target!;
  const o = { prices: emptyPrices(), maxStates: 6000, timeLimitMs: 15000 };

  it('a Bloodforged target is only reachable by reforging, and the first move puts the Bloodvial on an unwanted suffix', () => {
    const without = plan(game, ROBE, target(), { ...o, reforge: false });
    const withR = plan(game, ROBE, target(), o);
    expect(without.expected).toBeGreaterThan(1e4);
    expect(withR.expected).toBeLessThan(2000);
    const first = withR.ranked[0];
    expect(first.action.kind).toBe('reforge');
    expect(first.items).toContain('Bloodvial of Eldra');
    expect(first.pDone).toBeGreaterThan(0.15);
  }, 60_000);

  it('an item that is already fractured cannot get a Bloodforged modifier any more', () => {
    const frac = { ...ROBE, mods: ROBE.mods.map((m, i) => (i === 2 ? { ...m, fractured: true } : m)) };
    const p = plan(game, frac, target(), { ...o, restart: false });
    expect(p.expected).toBeGreaterThan(1e9);
  }, 60_000);

  it('reforging only adds choices: a plan with it never costs more', () => {
    const t = resolveTarget(game, { pool: robe.pool, base: robe.id, ilvl: 82, mods: [
      { match: 'x', key: ladder(/^\+# to maximum Energy Shield$/).key, maxTier: 2 },
      { match: 'x', key: ladder(/^#% increased Energy Shield$/).key, maxTier: 2 },
      { match: 'x', key: ladder(/^\+#% to Cold Resistance$/).key, maxTier: 2 },
    ] }).target!;
    const lim = { prices: emptyPrices(), maxStates: 1500, timeLimitMs: 20000 };
    const a = plan(game, ROBE, { ...t, basePrice: 5 }, { ...lim, reforge: false });
    const b = plan(game, ROBE, { ...t, basePrice: 5 }, lim);
    expect(b.expected).toBeLessThanOrEqual(a.expected + 1e-6);
  }, 60_000);
});
