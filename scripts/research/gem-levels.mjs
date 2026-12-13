// Measures what one skill gem level is worth, from the game files (RePoE PoE2 export), to set the "+X to Level of all
// ... Skills" weights in packages/engine/src/score.ts. Re-run after a patch and compare with the weights there.
// Usage: node scripts/research/gem-levels.mjs <dir with skills.min.json and skill_gems.min.json>
//   (both from https://repoe-fork.github.io/poe2/)
// Attacks: per-level "damage_multiplier" (Attack Damage: X% of base). Spells: per-level base damage stats.
// Figure: median over released active gems of (value at 23 / value at 20 - 1) / 3, in "% more damage" per level.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
if (!dir) { console.error('usage: node scripts/research/gem-levels.mjs <repoe dir>'); process.exit(1); }
const skills = JSON.parse(readFileSync(join(dir, 'skills.min.json'), 'utf8'));
const gems = JSON.parse(readFileSync(join(dir, 'skill_gems.min.json'), 'utf8'));

const groups = {};
const push = (k, v) => (groups[k] ??= []).push(v);
const seen = new Set();
for (const g of Object.values(gems)) {
  if (g.gem_type !== 'active' || g.base_item?.release_state !== 'released') continue;
  for (const sid of g.grants_skills ?? []) {
    const sk = skills[sid];
    if (!sk?.active_skill || seen.has(sid)) continue;
    seen.add(sid);
    const types = sk.active_skill.types ?? [];
    const ss = sk.stat_sets?.[0];
    const a = ss?.per_level?.['20'], b = ss?.per_level?.['23'];
    if (!a || !b) continue;
    if (types.includes('Attack') && a.damage_multiplier && b.damage_multiplier) {
      const v = (b.damage_multiplier / a.damage_multiplier - 1) / 3 * 100;
      push('attack', v);
      if (types.includes('Melee')) push('melee', v);
      if (types.includes('Projectile')) push('projectile', v);
      if (types.includes('TriggeredByTrap')) push('trap', v); // the damage skill a thrown trap triggers
    } else if (types.includes('Spell')) {
      const ids = (ss.static?.stats ?? []).map((x) => x?.id);
      let da = 0, db = 0;
      (b.stats ?? []).forEach((x, i) => { if (/^spell_(minimum|maximum)_base_\w+_damage$/.test(ids[i] ?? '')) { db += x?.value ?? 0; da += a.stats?.[i]?.value ?? 0; } });
      if (da > 0) push('spell', (db / da - 1) / 3 * 100);
    }
  }
}
const median = (v) => [...v].sort((x, y) => x - y)[Math.floor(v.length / 2)];
for (const [k, v] of Object.entries(groups)) console.log(`${k.padEnd(11)} n=${String(v.length).padStart(3)}  +${median(v).toFixed(2)}% damage per level`);
