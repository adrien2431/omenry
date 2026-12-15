// Formatting shared by the panel and the main process (marks over the game). No Node or Electron imports.

/** A price in exalts, in divines once it reaches one; "~" marks an estimate. */
export function formatEx(n: number, divineInEx: number, estimate = false): string {
  if (!isFinite(n)) return '—';
  const s = divineInEx && n >= divineInEx
    ? `${(n / divineInEx).toFixed(n / divineInEx >= 10 ? 0 : 1)} div`
    : `${n >= 100 ? Math.round(n) : n >= 10 ? n.toFixed(0) : n.toFixed(1)} ex`;
  return estimate ? `~${s}` : s;
}
