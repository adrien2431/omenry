// Which fresh base a plan buys when it starts over: same base type, sockets and item level (capped at 82).
import type { ParsedItem } from '@omenry/engine';

export function baseKey(p: Pick<ParsedItem, 'baseType' | 'name' | 'sockets' | 'ilvl'>, base?: string): string {
  const type = (base ?? (p.baseType || p.name)).replace(/^Exceptional /, '');
  return `${type}|${p.sockets}|${Math.min(82, p.ilvl)}`;
}
