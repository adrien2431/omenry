// Grades of real-ish items. Thresholds: GRADE_CUTS in src/grade.ts.
import { describe, expect, it } from 'vitest';
import { game } from './load.ts';
import { parseItemText, resolveItem, gradeItem, gradeGoals, customGoalFits, GOALS, type Goal, type Grade } from '../src/index.ts';
import * as S from './samples.ts';

const grade = (txt: string) => gradeItem(game, resolveItem(game, parseItemText(txt)).state!);
const show = (n: string, g: Grade) => console.log(`${n}: ${g.tier} "${g.verdict}" ${g.goal.id} score ${g.score.toFixed(2)} level ${g.levelScore.toFixed(2)} potential ${g.potential.toFixed(2)} | ${g.reasons.join(' · ')}`);

describe('grade', () => {
  it('ring with T1 life and two T1-T2 resistances is A or S', () => {
    const g = grade(S.LIFE_RES_RING); show('life ring', g);
    expect(['S', 'A']).toContain(g.tier);
    expect(g.goal.id).toBe('life-res');
    expect(g.reasons).toContain('T1 maximum Life');
    expect(g.reasons.some((r) => /open/.test(r))).toBe(true);
  });

  it('+3 spells / 29% spell damage amulet: S or A on spell (1.0 raised the amulet spell damage cap to 45%)', () => {
    const g = grade(S.RARE_AMULET); show('spell amulet', g);
    expect(['S', 'A']).toContain(g.tier);
    expect(g.goal.id).toBe('spell');
  });

  it('body with three T1-T2 armour prefixes: S or A on defences', () => {
    const g = grade(S.RARE_BODY); show('armour body', g);
    expect(['S', 'A']).toContain(g.tier);
    expect(g.goal.id).toBe('defences');
  });

  it('corrupted crossbow: no crafting potential', () => {
    const g = grade(S.RARE_CROSSBOW); show('crossbow', g);
    expect(g.potential).toBe(0);
    expect(g.reasons[0]).toBe('corrupted');
    expect(['A', 'B']).toContain(g.tier);
  });

  it('junk rare ring and low-level magic mace: C; the ring is vendor trash, the mace a borderline leveling weapon', () => {
    const ring = grade(S.RARE_RING), mace = grade(S.MAGIC_MACE);
    show('junk ring', ring); show('magic mace', mace);
    expect(ring.tier).toBe('C');
    expect(ring.verdict).toBe('Vendor it');
    // Measured melee levels (5.3%/level, not 10) shrink the ilvl 32 ideal: its 1-50 lightning is ~40% of it.
    expect(mace.tier).toBe('C');
    expect(mace.levelScore).toBeGreaterThan(0.38);
    expect(mace.levelScore).toBeLessThan(0.45);
  });

  it('magic ilvl 82 top base with one low mod, and a white ilvl 82 top base: B "Good crafting base"', () => {
    for (const [n, t] of [['magic top maul', S.MAGIC_TOP_MAUL], ['normal body', S.NORMAL_BODY]] as const) {
      const g = grade(t); show(n, g);
      expect(g.tier).toBe('B');
      expect(g.verdict).toBe('Good crafting base');
      expect(g.potential).toBeGreaterThanOrEqual(0.75);
      expect(g.reasons).toContain('top base');
    }
  });

  it('same magic maul on a weak base: C', () => {
    const g = grade(S.MAGIC_WEAK_MAUL); show('magic weak maul', g);
    expect(g.tier).toBe('C');
    expect(g.reasons).toContain('weak base');
  });

  it('unique: no crafting potential, price check', () => {
    const g = grade(S.UNIQUE_RING); show('unique ring', g);
    expect(g.potential).toBe(0);
    expect(g.verdict).toBe('Unique: price check it');
  });

  it('custom goal: only on the item kind it was made for; an older one without it, where its stats roll', () => {
    const st = (txt: string) => resolveItem(game, parseItemText(txt)).state!;
    const ring = st(S.LIFE_RES_RING), amulet = st(S.RARE_AMULET), bow = st(S.RARE_CROSSBOW), body = st(S.RARE_BODY);
    // An AI goal made on a ring: added attack damage, attack speed, accuracy.
    const g: Goal = {
      id: 'custom', label: 'Attack DPS', kind: 'weights', unit: 'pts',
      weights: { attack_minimum_added_physical_damage: 2, attack_maximum_added_physical_damage: 1, attack_minimum_added_fire_damage: 1.5, 'attack_speed_+%': 4, accuracy_rating: 0.05 },
    };
    const ids = (s: typeof ring, goal: Goal) => gradeGoals(game, s, [...GOALS, goal]).map((x) => x.id);
    expect(ids(ring, { ...g, pool: ring.pool })).toContain('custom');
    for (const s of [amulet, bow, body]) expect(ids(s, { ...g, pool: ring.pool })).not.toContain('custom');
    // Saved before goals kept their item kind: fits where most of its stats can roll.
    expect(customGoalFits(game, ring, g)).toBe(true);
    expect(customGoalFits(game, bow, g)).toBe(false);
    expect(customGoalFits(game, body, g)).toBe(false);
  });

  it('fast: < 30 ms per item, cold caches included', () => {
    const items = [S.LIFE_RES_RING, S.RARE_AMULET, S.RARE_BODY, S.RARE_CROSSBOW, S.MAGIC_TOP_MAUL, S.NORMAL_BODY].map((t) => resolveItem(game, parseItemText(t)).state!);
    for (const s of items.map((x) => ({ ...x, ilvl: x.ilvl - 3 }))) { // another ilvl: ideals not cached yet
      const t0 = performance.now();
      gradeItem(game, s);
      expect(performance.now() - t0).toBeLessThan(30);
    }
  });
});
