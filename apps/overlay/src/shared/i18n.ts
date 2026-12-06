// Panel languages. English is the source: every string is written in English in the code, and `t()` / `tr()` look the
// French up here. Game names (items, bases, currencies, modifiers) stay as the game client shows them, in English.
// No Node or Electron imports: the renderer imports this file.
import { FR, FR_PATTERNS } from './i18n-fr.ts';

export type Lang = 'en' | 'fr';
export type LangSetting = 'auto' | Lang;
export const LANGS: { id: LangSetting; label: string }[] = [
  { id: 'auto', label: 'Auto' }, { id: 'en', label: 'English' }, { id: 'fr', label: 'Français' },
];

let lang: Lang = 'en';

/** The language to use: the setting, or with "auto" the system language (French when it is French, else English). */
export function pickLang(setting: LangSetting | undefined, locales: readonly string[]): Lang {
  if (setting === 'en' || setting === 'fr') return setting;
  return locales.some((l) => /^fr\b/i.test(l)) ? 'fr' : 'en';
}
export function setLang(l: Lang) { lang = l; }
export function getLang(): Lang { return lang; }

function fill(s: string, vars?: Record<string, string | number>) {
  return vars ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : s;
}

/** A string written for the panel. The English text is the key; {name} placeholders come from `vars`. */
export function t(en: string, vars?: Record<string, string | number>): string {
  return fill(lang === 'fr' ? FR[en] ?? en : en, vars);
}

/** Text made elsewhere (engine, trade client, main process): exact entries first, then sentence patterns. */
export function tr(text: string | undefined): string {
  if (!text || lang === 'en') return text ?? '';
  const exact = FR[text];
  if (exact !== undefined) return exact;
  let out = text;
  for (const [re, rep] of FR_PATTERNS) out = typeof rep === 'string' ? out.replace(re, rep) : out.replace(re, rep as (m: string, ...g: string[]) => string);
  return out;
}

/** Numbers as the language writes them (1 234,5 in French). */
export function num(n: number, digits = 0): string {
  return n.toLocaleString(lang === 'fr' ? 'fr-FR' : 'en-US', { maximumFractionDigits: digits });
}
