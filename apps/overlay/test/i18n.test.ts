// Panel languages: French lookups for panel strings and for sentences made by the engine and the trade client.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { pickLang, setLang, t, tr } from '../src/shared/i18n.ts';
import { FR } from '../src/shared/i18n-fr.ts';

describe('i18n', () => {
  afterEach(() => setLang('en'));

  it('picks French from the setting or the system language', () => {
    expect(pickLang('auto', ['fr-FR', 'en-US'])).toBe('fr');
    expect(pickLang('auto', ['en-GB'])).toBe('en');
    expect(pickLang('en', ['fr-FR'])).toBe('en');
    expect(pickLang(undefined, ['fr'])).toBe('fr');
  });

  it('keeps English as is and fills placeholders', () => {
    expect(t('Refresh prices')).toBe('Refresh prices');
    expect(tr('Sell for ~8 ex: list at 4.5 ex.')).toBe('Sell for ~8 ex: list at 4.5 ex.');
    setLang('fr');
    expect(t('Restart to update to {v}', { v: '0.2.0' })).toBe('Redémarrer pour passer en 0.2.0');
    expect(t('A string nobody translated')).toBe('A string nobody translated');
  });

  it('translates trade verdicts and filter notes', () => {
    setLang('fr');
    expect(tr('Sell for ~8 ex: list at 4.5 ex.')).toBe('À vendre ~8 ex : mettez en vente à 4.5 ex.');
    expect(tr('Sell for ~333 ex (167 ex to 1 div): list at 158 ex.')).toBe('À vendre ~333 ex (167 ex à 1 div) : mettez en vente à 158 ex.');
    expect(tr('Valuable: ~200 div. List at 178 div.')).toBe('Précieux : ~200 div. Mettez en vente à 178 div.');
    expect(tr('Worth under 1 ex: vendor it. Few results: loosen filters to check.'))
      .toBe('Vaut moins de 1 ex : à vendre au marchand. Peu de résultats : élargissez les filtres pour vérifier.');
    expect(tr('12 similar listed, none with a known price (priced in mirror): open the search to check.'))
      .toBe('12 en vente, aucun à un prix connu (prix en mirror) : ouvrez la recherche pour vérifier.');
    expect(tr('3 similar listed, none with a known price: open the search to check.'))
      .toBe('3 en vente, aucun à un prix connu : ouvrez la recherche pour vérifier.');
    expect(tr('T1: key stat')).toBe('T1 : stat clé');
    expect(tr('T3: minor stat, off: fewer filters find more items')).toBe('T3 : stat mineure, décoché : moins de filtres trouvent plus d’objets');
    expect(tr('covered by DPS')).toBe('compté dans le DPS');
  });

  it('translates engine advice, keeping game names in English', () => {
    setLang('fr');
    expect(tr('Use Exalted Orb: +12.5 pts on average (61% better, 9% worse).'))
      .toBe('Utilisez Exalted Orb : +12.5 pts en moyenne (61 % mieux, 9 % pire).');
    expect(tr('Use Orb of Annulment: +3 pts on average, cannot get worse. Better if you wait: Perfect Exalted Orb (+20 pts; missing 1 Perfect Exalted Orb).'))
      .toBe('Utilisez Orb of Annulment : +3 pts en moyenne, sans risque. Mieux si vous attendez : Perfect Exalted Orb (+20 pts ; il manque 1 Perfect Exalted Orb).');
    expect(tr('ilvl 82: rolls top tiers')).toBe('niv. 82 : peut avoir les meilleurs tiers');
    expect(tr('Unrevealed desecrated suffix')).toBe('Suffixe profané non révélé');
  });

  it('has no empty translation', () => {
    for (const [en, fr] of Object.entries(FR)) expect(fr.trim(), en).not.toBe('');
  });

  it('translates every string the panel and the main process pass to t()', () => {
    const missing: string[] = [];
    for (const file of ['../src/renderer/app.ts', '../src/main/main.ts']) {
      const src = readFileSync(fileURLToPath(new URL(file, import.meta.url)), 'utf8');
      // String literals passed to t(...), also inside a ternary: t(cond ? 'a' : 'b').
      for (const m of src.matchAll(/\bt\(((?:[^()'"]|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*")*)[,)]/g)) {
        for (const s of m[1].matchAll(/'((?:\\.|[^'\\])*)'|"((?:\\.|[^"\\])*)"/g)) {
          const key = (s[1] ?? s[2]).replace(/\\(['"])/g, '$1').replace(/\\n/g, '\n');
          if (/[a-z]{2}/i.test(key) && !(key in FR) && !/^(Shift\+Space|Ctrl\+Alt\+C)$/.test(key)) missing.push(key);
        }
      }
    }
    expect(missing).toEqual([]);
  });

  it('translates engine texts made for the target planner', () => {
    setLang('fr');
    expect(tr('Skip maximum Life')).toBe('Sans maximum Life');
    expect(tr('Any 2 of the 3')).toBe('2 sur les 3 au choix');
    expect(tr('Accept T1-T3 Spirit')).toBe('Accepter T1-T3 Spirit');
    expect(tr('Rare Expert Iron Mace, ilvl 82+, 4 filters')).toBe('Rare Expert Iron Mace, niv. 82+, 4 filtres');
  });
});
