// The stash reader on real tabs (game window 1440 px high): every stack, its item and its count, read by eye from the
// same captures.
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { stashReader, type Pixels } from '../src/index.ts';

const read = stashReader(JSON.parse(readFileSync(new URL('../../data/dist/stash-icons.json', import.meta.url), 'utf8')));
const W = 810, H = 800;
const shot = (name: string, width: number, height: number): Pixels => ({ data: gunzipSync(readFileSync(new URL(`./fixtures/screen/${name}.${width}x${height}.bgr.gz`, import.meta.url))), width, height, channels: 3 });
const tab = () => shot('stash-currency', W, H);
const STACKS: Record<string, number> = {
  'Orb of Transmutation': 34, 'Greater Orb of Transmutation': 21, 'Perfect Orb of Transmutation': 6, 'Orb of Augmentation': 8, 'Greater Orb of Augmentation': 15,
  'Regal Orb': 43, 'Greater Regal Orb': 19, 'Perfect Regal Orb': 1, 'Exalted Orb': 329, 'Greater Exalted Orb': 76, 'Chaos Orb': 31, 'Greater Chaos Orb': 2,
  'Orb of Alchemy': 170, 'Vaal Orb': 20, 'Orb of Annulment': 10, 'Orb of Chance': 110, 'Fracturing Orb': 1, 'Divine Orb': 246,
  "Lesser Jeweller's Orb": 18, "Greater Jeweller's Orb": 34, "Perfect Jeweller's Orb": 3, "Artificer's Orb": 18,
  "Arcanist's Etcher": 10, "Armourer's Scrap": 49, "Blacksmith's Whetstone": 57, "Glassblower's Bauble": 16, "Gemcutter's Prism": 25, 'Scroll of Wisdom': 13,
  'Transmutation Shard': 6, 'Regal Shard': 5, 'Chance Shard': 5, "Artificer's Shard": 7,
  'Sanguar Thread': 4, 'Sanguar Oil': 1, 'Sanguar Resin': 2, 'Scarlet Hide': 4, 'Vermilion Gold': 6, 'Crimson Iron': 6, "Vaal Armourer's Infuser": 6,
  'Lesser Essence of Insulation': 1, 'Lesser Essence of the Mind': 1, 'Sanguine Iron': 1, 'Bloodvial of Sevira': 5, 'Bloodvial of Rithva': 1,
};

describe('stash reader', () => {
  it('reads every stack of the Currency tab, and nothing else', () => {
    expect(Object.fromEntries(read(tab()).map((s) => [s.name, s.count]))).toEqual(STACKS);
  });

  it('reads the smaller slots of the Essence tab, down to the closest drawings', () => {
    const got = read(shot('stash-essence', 156, 240));
    expect(got.map((s) => [s.name, s.count, s.size])).toEqual([
      ['Greater Essence of Command', 2, 63], ['Perfect Essence of Command', 2, 63], ['Greater Essence of Abrasion', 4, 63], ['Perfect Essence of Abrasion', 2, 63],
      ['Greater Essence of Sorcery', 1, 63], ['Perfect Essence of Sorcery', 1, 63],
    ]);
  });

  it('reads a count the game shortens, never a part of it', () => {
    const img = shot('stash-expedition', 180, 90);
    expect(read(img).map(({ name, count, about }) => ({ name, count, about }))).toEqual([{ name: 'Verisium', count: 18200, about: true }, { name: 'Exceptional Verisium', count: 23, about: undefined }]);
    // The K hidden: no count at all rather than 18.
    for (let y = 0; y < 90; y++) for (let x = 51; x < 62; x++) for (let c = 0; c < 3; c++) img.data[(y * 180 + x) * 3 + c] = 40;
    expect(read(img).map((s) => s.name)).toEqual(['Exceptional Verisium']);
  });

  it('never gives a wrong stack where something covers the tab', () => {
    // A dark box over the right half cuts through a column of slots at a time.
    for (const from of [300, 315, 330, 345, 360]) {
      const img = tab();
      for (let y = 0; y < H; y++) for (let x = from; x < W; x++) for (let c = 0; c < 3; c++) img.data[(y * W + x) * 3 + c] = 14;
      const got = read(img);
      expect(got.length).toBeGreaterThan(10);
      for (const s of got) expect([s.name, s.count]).toEqual([s.name, STACKS[s.name]]);
    }
  }, 30_000);
});
