// Reading poe2db class pages: the "ModsView" blob (class pool with weights) and the plain text of its cells.

/** The JSON object passed to `new ModsView(...)` on a poe2db class page, or null when the page has none. */
export function extractModsView(html: string): Record<string, any> | null {
  const i = html.indexOf('new ModsView(');
  if (i < 0) return null;
  // Balanced-brace scan (the blob contains '});' inside strings in rare cases).
  let depth = 0, inStr = false, esc = false;
  const start = html.indexOf('{', i);
  for (let j = start; j < html.length; j++) {
    const c = html[j];
    if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) return JSON.parse(html.slice(start, j + 1)); }
  }
  return null;
}

const ENTITIES: Record<string, string> = { '&amp;': '&', '&#39;': "'", '&quot;': '"', '&ndash;': '-' };
/** Plain text of a poe2db cell: tags removed until none is left, then entities decoded in one pass (no double decoding). */
export function stripHtml(s: string): string {
  let t = s.replace(/<span class="ndash">—<\/span>/g, '-'), prev: string;
  do { prev = t; t = t.replace(/<[^<>]*>/g, ''); } while (t !== prev);
  return t.replace(/[<>]/g, '').replace(/&(?:amp|#39|quot|ndash);/g, (e) => ENTITIES[e]).replace(/—/g, '-').replace(/\s+/g, ' ').trim();
}
