// Crafting rules checked against Path of Exile 2 1.0 ("notes" = the 1.0.0 patch notes, pathofexile2.com/news/683, by
// line of the plain-text copy used for the 1.0 review; "poe2db" = the 1.0 currency pages in packages/data/cache/poe2db).
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { game } from './load.ts';
import {
  apply, caps, currencyCatalog, eligible, enumerateOffers, revealCandidates, lichOf, maxQuality, qualityTip,
  BONE_QUALITIES, CURRENCY_NAMES, FLOORS, FRACTURED_ESSENCES, GOALS, HARD_QUALITY_CAP, LEGACY_OMENS, MAX_QUALITY, OMEN_NAMES,
  Game, VEILED, type ItemMod, type ItemState, type OmenId,
} from '../src/index.ts';

const P = (id: string, extra: Partial<ItemMod> = {}): ItemMod => ({ id, side: game.mod(id).side as 'prefix', ...extra });
const pOf = (outs: { state: ItemState; p: number }[], f: (s: ItemState) => boolean) => outs.filter((o) => f(o.state)).reduce((a, o) => a + o.p, 0);
const has = (id: string) => (s: ItemState) => s.mods.some((m) => m.id === id);
const baseOf = (pool: string) => game.data.bases.filter((b) => b.pool === pool).sort((a, b) => b.dropLevel - a.dropLevel)[0];
const item = (pool: string, mods: ItemMod[], extra: Partial<ItemState> = {}): ItemState =>
  ({ base: baseOf(pool).id, pool, ilvl: 82, rarity: 'rare', mods, ...extra });

// poe2db pages are a local cache (git-ignored): these checks run where the data was fetched.
const cache = (page: string) => fileURLToPath(new URL(`../../data/cache/poe2db/${page}.html`, import.meta.url));
const pageText = (page: string) => readFileSync(cache(page), 'utf8')
  .replace(/<script[\s\S]*?<\/script>/g, '').replace(/<br\s*\/?>/g, '\n').replace(/<[^>]+>/g, ' ')
  .replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/[ \t]+/g, ' ');
const hasCache = existsSync(cache('Stackable_Currency')) && existsSync(cache('Omen'));

describe('1.0 currency and omen names (poe2db 1.0)', () => {
  it.skipIf(!hasCache)('every orb name exists, with the Minimum Modifier Level the floors use', () => {
    const t = pageText('Stackable_Currency');
    for (const [kind, names] of Object.entries(CURRENCY_NAMES)) {
      names.forEach((n, i) => {
        expect(t).toContain(`${n} Stack Size`);
        if (i === 0) return;
        const after = t.slice(t.indexOf(`${n} Stack Size`), t.indexOf(`${n} Stack Size`) + 200);
        const lvl = Number(/Minimum Modifier Level : (\d+)/.exec(after)![1]);
        expect(lvl).toBe(FLOORS[kind][i === 1 ? 'greater' : 'perfect']);
      });
    }
  });

  it.skipIf(!hasCache)('every omen name exists on the 1.0 omen page', () => {
    const t = pageText('Omen');
    for (const n of Object.values(OMEN_NAMES)) expect(t).toContain(n);
  });

  it.skipIf(!hasCache)('the bone list matches 1.0: Cranium only comes Preserved', () => {
    const t = pageText('Stackable_Currency');
    const bones = currencyCatalog(game).find((g) => g.id === 'bones')!.items;
    for (const b of bones) expect(t).toContain(`${b} Stack Size`);
    expect(t).not.toContain('Gnawed Cranium');
    expect(t).not.toContain('Ancient Cranium');
    expect(bones).toContain('Preserved Cranium');
    expect(bones).not.toContain('Gnawed Cranium');
    expect(bones).not.toContain('Ancient Cranium');
    expect(bones).toHaveLength(11);
  });

  it('legacy omens are only in the picker when asked for', () => {
    const omens = (legacy: boolean) => currencyCatalog(game, legacy).find((g) => g.id === 'omens')!.items;
    for (const o of LEGACY_OMENS) {
      expect(omens(false)).not.toContain(OMEN_NAMES[o]);
      expect(omens(true)).toContain(OMEN_NAMES[o]);
    }
  });

  it('the essence names the engine special-cases exist in the 1.0 data', () => {
    const names = new Set(game.data.essences.map((e) => e.name));
    for (const n of FRACTURED_ESSENCES) expect(names.has(n)).toBe(true);
  });
});

describe('desecration (poe2db 1.0 bone texts)', () => {
  const jewel = (mods: ItemMod[] = []) => item('Sapphire', mods);

  it('jewels take only a Preserved Cranium', () => {
    expect(BONE_QUALITIES.Cranium).toEqual(['preserved']);
    expect(apply(game, jewel(), { kind: 'desecrate', bone: 'preserved', omens: [] }).legal).toBe(true);
    for (const bone of ['gnawed', 'ancient', 'altered'] as const) {
      const r = apply(game, jewel(), { kind: 'desecrate', bone, omens: [] });
      expect(r.legal).toBe(false);
      expect(r.reason).toMatch(/There is no/);
    }
  });

  it('Gnawed: "Maximum Item Level: 64"; Altered: amulets, rings and belts only', () => {
    const ring = item('Rings', [P('FireResist5')]);
    expect(apply(game, { ...ring, ilvl: 65 }, { kind: 'desecrate', bone: 'gnawed', omens: [] }).legal).toBe(false);
    expect(apply(game, { ...ring, ilvl: 64 }, { kind: 'desecrate', bone: 'gnawed', omens: [] }).legal).toBe(true);
    expect(apply(game, ring, { kind: 'desecrate', bone: 'altered', omens: [] }).legal).toBe(true);
    expect(apply(game, item('Boots_dex', [P('FireResist5')]), { kind: 'desecrate', bone: 'altered', omens: [] }).legal).toBe(false);
  });

  it('lich omens: "Weapon or Jewellery Desecration attempt" (not armour, not jewels)', () => {
    expect(apply(game, item('Boots_dex', [P('FireResist5')]), { kind: 'desecrate', bone: 'preserved', omens: ['liege'] }).legal).toBe(false);
    expect(apply(game, item('Sapphire', []), { kind: 'desecrate', bone: 'preserved', omens: ['liege'] }).legal).toBe(false);
    expect(apply(game, item('Daggers', [P('FireResist5')]), { kind: 'desecrate', bone: 'preserved', omens: ['liege'] }).legal).toBe(true);
  });

  it('1.0 desecrated mods without a lich tag in RePoE get their lich from the mod id', () => {
    // RePoE 1.0.0.2.4 has no lich tag on them: build.ts takes it from the id, lichOf too for older data.
    expect(game.mod('AbyssModTrapUlamanSuffixTrapLimit').lich).toBe('ulaman');
    expect(lichOf(game.mod('AbyssModTrapUlamanSuffixTrapLimit'))).toBe('ulaman');
    expect(lichOf(game.mod('AbyssModDaggerKurgalSuffixShadeLimit'))).toBe('kurgal');
    expect(lichOf(game.mod('AbyssModDaggerAmanamuPrefixImpaleEffect'))).toBe('amanamu');
    expect(lichOf(game.mod('AbyssModGenWeaponUlamanPrefixLightningPenetration'))).toBe('ulaman');
    for (const pool of ['Traps', 'Daggers', 'One_Hand_Swords', 'Two_Hand_Swords']) {
      for (const e of game.pool(pool).desecrated) expect(lichOf(game.mod(e.mod)), e.mod).toBeDefined();
    }
  });

  it('Omen of the Sovereign on a trap: every offer holds an Ulaman modifier, the trap-only ones included', () => {
    const t = item('Traps', [P(game.pool('Traps').normal.map((e) => game.mod(e.mod)).find((m) => m.side === 'prefix' && m.level <= 82)!.id)]);
    const st = apply(game, t, { kind: 'desecrate', bone: 'preserved', omens: ['sovereign', 'dextral-necromancy'] }).outcomes[0].state;
    expect(st.mods.find((m) => m.unrevealed)!.veil).toMatchObject({ lich: 'ulaman' });
    const rc = revealCandidates(game, st)!;
    const offers = enumerateOffers(rc, (m) => m.id);
    const total = offers.reduce((a, o) => a + o.p, 0);
    expect(total).toBeCloseTo(1, 6);
    const withUlaman = offers.filter((o) => o.picks.some((m) => lichOf(m) === 'ulaman')).reduce((a, o) => a + o.p, 0);
    expect(withUlaman).toBeCloseTo(1, 6);
    // Before the fix the trap's Ulaman suffixes had no lich and were never forced.
    const trapOnly = offers.filter((o) => o.picks.some((m) => m.id === 'AbyssModTrapUlamanSuffixTrapLimit')).reduce((a, o) => a + o.p, 0);
    expect(trapOnly).toBeGreaterThan(0.3);
  });
});

describe('Chaos Orb omens (poe2db Omen texts)', () => {
  it('Whittling: "Chaos Orb will remove the lowest level modifier"; a fractured one stays', () => {
    const s = item('Rings', [P('FireResist8'), P('ColdResist2'), P('LightningResist6'), P('IncreasedLife5')]);
    const r = apply(game, s, { kind: 'chaos', strength: 'normal', omens: ['whittling'] });
    // the three others always stay (the new random modifier may roll cold resistance again)
    expect(pOf(r.outcomes, (x) => ['FireResist8', 'LightningResist6', 'IncreasedLife5'].every((id) => has(id)(x)))).toBeCloseTo(1);
    const f = { ...s, mods: s.mods.map((m) => (m.id === 'ColdResist2' ? { ...m, fractured: true } : m)) };
    const rf = apply(game, f, { kind: 'chaos', strength: 'normal', omens: ['whittling'] });
    expect(pOf(rf.outcomes, has('ColdResist2'))).toBeCloseTo(1);
    // next lowest: IncreasedLife5 (level 33); the level 60 and 82 resistances stay
    expect(pOf(rf.outcomes, (x) => ['FireResist8', 'LightningResist6'].every((id) => has(id)(x)))).toBeCloseTo(1);
  });

  it('Sinistral / Dextral Erasure remove only prefixes / suffixes', () => {
    const s = item('Rings', [P('FireResist8'), P('IncreasedLife5')]);
    const r = apply(game, s, { kind: 'chaos', strength: 'normal', omens: ['dextral-erasure'] });
    expect(pOf(r.outcomes, has('IncreasedLife5'))).toBeCloseTo(1);
    expect(pOf(r.outcomes, has('FireResist8'))).toBeLessThan(0.02); // only when the new modifier rolls it again
  });
});

describe('Catalysing Exaltation (poe2db: "will consume all Catalyst Quality")', () => {
  it('the exalted item has no quality left', () => {
    const s = item('Rings', [P('FireResist8')], { quality: 20, catalyst: ['life'] });
    const r = apply(game, s, { kind: 'exalt', strength: 'normal', omens: ['catalysing-exaltation'] });
    expect(r.legal).toBe(true);
    for (const o of r.outcomes) { expect(o.state.quality ?? 0).toBe(0); expect(o.state.catalyst).toBeUndefined(); }
    const plain = apply(game, s, { kind: 'exalt', strength: 'normal', omens: [] });
    for (const o of plain.outcomes) expect(o.state.quality).toBe(20);
  });
});

describe('Fluxes (notes 2678: "transform a single random modifier ... no longer create multiple modifiers of the same type")', () => {
  const boots = (mods: ItemMod[]) => item('Boots_dex', mods);

  it('Blazing Flux turns one random Cold or Lightning resistance into the Fire one of the same range', () => {
    const r = apply(game, boots([P('ColdResist5'), P('LightningResist7'), P('ChaosResist3')]), { kind: 'flux', element: 'fire', omens: [] });
    expect(r.legal).toBe(true);
    expect(r.outcomes).toHaveLength(2);
    const a = r.outcomes.find((o) => !has('ColdResist5')(o.state))!;
    expect(a.p).toBeCloseTo(0.5);
    expect(a.state.mods.map((m) => m.id).sort()).toEqual(['ChaosResist3', 'FireResist5', 'LightningResist7']);
    const b = r.outcomes.find((o) => !has('LightningResist7')(o.state))!;
    expect(b.state.mods.map((m) => m.id).sort()).toEqual(['ChaosResist3', 'ColdResist5', 'FireResist7']);
  });

  it('cannot make a second Fire resistance, never touches a fractured one, needs a source resistance', () => {
    expect(apply(game, boots([P('FireResist3'), P('ColdResist5')]), { kind: 'flux', element: 'fire', omens: [] }).legal).toBe(false);
    const r = apply(game, boots([P('ColdResist5', { fractured: true }), P('LightningResist7')]), { kind: 'flux', element: 'cold', omens: [] });
    expect(r.legal).toBe(false); // the cold one is there (fractured) already
    const r2 = apply(game, boots([P('ColdResist5', { fractured: true }), P('LightningResist7')]), { kind: 'flux', element: 'fire', omens: [] });
    expect(r2.outcomes).toHaveLength(1);
    expect(r2.outcomes[0].state.mods.map((m) => m.id).sort()).toEqual(['ColdResist5', 'FireResist7']);
    expect(apply(game, boots([P('ChaosResist3')]), { kind: 'flux', element: 'fire', omens: [] }).legal).toBe(false);
  });

  it('keeps the crafted mark of an essence resistance', () => {
    const r = apply(game, boots([P('LightningResist7', { crafted: true })]), { kind: 'flux', element: 'cold', omens: [] });
    expect(r.outcomes[0].state.mods[0]).toMatchObject({ id: 'ColdResist7', crafted: true });
  });
});

describe('quality (notes 3006: hard cap 50%, was 40%)', () => {
  it('currency caps at 20%, +20% with Essence of the Breach, never above 50%', () => {
    expect(MAX_QUALITY).toBe(20);
    expect(HARD_QUALITY_CAP).toBe(50);
    expect(maxQuality(game, item('Rings', [P('FireResist8')]))).toBe(20);
    expect(maxQuality(game, item('Rings', [P('EssenceBreach', { crafted: true, fractured: true })]))).toBe(40);
    expect(maxQuality(game, item('Rings', [P('EssenceBreach')], { fixed: { 'local_maximum_quality_+': 20 } }))).toBe(50);
  });

  it('the quality tip tops up to the item maximum', () => {
    const body = item('Body_Armours_str', [], { rarity: 'normal', quality: 0, fixed: { 'local_maximum_quality_+': 10 } });
    const t = qualityTip(game, body, GOALS.find((g) => g.id === 'defences')!);
    expect(t?.to).toBe(30);
  });
});

describe('essences (poe2db Essence / Omen texts)', () => {
  it('Crystallisation also works with Alloys (notes 2718): Sinistral removes only a prefix, Dextral only a suffix', () => {
    const alloy = game.pool('Rings').essences.find((e) => /Alloy$/.test(e.essence))!;
    const s = item('Rings', [P('IncreasedLife5'), P('FireResist8'), P('ColdResist8')]); // 1 prefix, 2 suffixes: room on both sides
    const sin = apply(game, s, { kind: 'essence', essence: alloy.essence, omens: ['sinistral-crystallisation'] });
    expect(pOf(sin.outcomes, has('IncreasedLife5'))).toBe(0);
    expect(pOf(sin.outcomes, (x) => has('FireResist8')(x) && has('ColdResist8')(x))).toBeCloseTo(1);
    const dex = apply(game, s, { kind: 'essence', essence: alloy.essence, omens: ['dextral-crystallisation'] });
    expect(pOf(dex.outcomes, has('IncreasedLife5'))).toBeCloseTo(1);
    expect(pOf(dex.outcomes, has('FireResist8'))).toBeCloseTo(0.5);
    for (const o of [...sin.outcomes, ...dex.outcomes]) expect(o.state.mods.find((m) => m.id === alloy.mod)).toMatchObject({ crafted: true });
  });

  it('one crafted modifier per item: a Perfect essence is refused next to the Breach mod', () => {
    const s = item('Rings', [P('EssenceBreach', { crafted: true, fractured: true }), P('FireResist8'), P('ColdResist8')]);
    const perfect = game.pool('Rings').essences.find((e) => /^Perfect/.test(e.essence))!;
    expect(apply(game, s, { kind: 'essence', essence: perfect.essence, omens: [] }).legal).toBe(false);
  });

  it('corrupted essences and alloys act like Perfect ones ("Removes a random modifier and augments a Rare item")', () => {
    const tiers = new Map(game.data.essences.map((e) => [e.name, e.tier]));
    for (const p of Object.values(game.data.pools)) for (const e of p.essences) {
      const t = tiers.get(e.essence);
      expect(e.perfect, e.essence).toBe(t === 'perfect' || t === 'corrupted' || t === 'alloy');
    }
  });
});

describe('affix caps for the 1.0 classes', () => {
  it('weapons incl. swords, daggers, claws, flails and traps: 3+3; jewels 2+2; flasks and charms 1+1', () => {
    for (const pool of ['Traps', 'One_Hand_Swords', 'Two_Hand_Swords', 'Daggers', 'Claws', 'Flails', 'Rings', 'Body_Armours_str_dex_int', 'Bucklers'])
      expect(caps(item(pool, [])), pool).toEqual({ prefix: 3, suffix: 3 });
    for (const pool of ['Ruby', 'Emerald', 'Sapphire', 'Diamond', 'Time-Lost_Ruby', 'Time-Lost_Diamond'])
      expect(caps(item(pool, [])), pool).toEqual({ prefix: 2, suffix: 2 });
    for (const pool of ['Charms', 'Life_Flasks', 'Mana_Flasks']) {
      expect(caps(item(pool, [], { rarity: 'magic' })), pool).toEqual({ prefix: 1, suffix: 1 });
      expect(apply(game, item(pool, [], { rarity: 'magic' }), { kind: 'regal', strength: 'normal', omens: [] }).legal).toBe(false);
    }
  });

  it('every pool references modifiers present in the 1.0 data', () => {
    for (const p of Object.values(game.data.pools)) {
      for (const e of [...p.normal, ...p.desecrated, ...p.otherworldly, ...p.essences]) expect(game.data.mods[e.mod], `${p.key} ${e.mod}`).toBeDefined();
    }
  });
});

describe('item level and Greater / Perfect floors (poe2db Minimum Modifier Level)', () => {
  const pools = ['Rings', 'Traps', 'Daggers', 'Two_Hand_Swords', 'Gloves_dex', 'Sapphire'];

  it('nothing above the item level rolls', () => {
    for (const pool of pools) for (const ilvl of [10, 45, 70, 82]) {
      for (const c of eligible(game, item(pool, [], { ilvl }))) expect(c.mod.level, `${pool} ${c.mod.id}`).toBeLessThanOrEqual(ilvl);
    }
  });

  it('a floor drops lower tiers, each family keeping its best tier at this item level (Craft of Exile model)', () => {
    for (const pool of pools) for (const strength of ['greater', 'perfect'] as const) {
      const s = item(pool, [], { ilvl: 82 });
      const floor = FLOORS.exalt[strength];
      const all = eligible(game, s);
      const best = new Map<string, number>();
      for (const c of all) best.set(Game.ladderKey(c.mod), Math.max(best.get(Game.ladderKey(c.mod)) ?? 0, c.mod.level));
      const got = eligible(game, s, { floor });
      for (const c of got) expect(c.mod.level >= floor || c.mod.level === best.get(Game.ladderKey(c.mod))).toBe(true);
      expect(got.length).toBe(all.filter((c) => c.mod.level >= floor || c.mod.level === best.get(Game.ladderKey(c.mod))).length);
    }
  });
});

describe('fracturing (notes 2680, 2682, 2684) and annulment keep the Breach mod', () => {
  it('a Breach item cannot be fractured again; annulment never removes the Breach mod', () => {
    const s = item('Amulets', [P('EssenceBreach', { crafted: true, fractured: true }), P('FireResist8'), P('ColdResist8'), P('LightningResist8'), P('IncreasedLife5')]);
    expect(apply(game, s, { kind: 'fracture', omens: [] }).legal).toBe(false);
    expect(pOf(apply(game, s, { kind: 'annul', omens: [] }).outcomes, has('EssenceBreach'))).toBeCloseTo(1);
  });

  it('an unrevealed desecrated modifier is not fracturable and does not count', () => {
    const veil: ItemMod = { id: VEILED, side: 'suffix', desecrated: true, unrevealed: true, veil: { bone: 'preserved' } };
    const s = item('Rings', [P('IncreasedLife5'), P('FireResist8'), P('ColdResist8'), veil]);
    expect(apply(game, s, { kind: 'fracture', omens: [] }).legal).toBe(false);
  });
});
