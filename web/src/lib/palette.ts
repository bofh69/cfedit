// Matching for the Ctrl+K palette (CommandPalette.svelte).

/** A tile typed as "x, y" or "x y", or null. */
export function typedTile(q: string): { x: number; y: number } | null {
  const m = /^\s*(\d+)\s*[, ]\s*(\d+)\s*$/.exec(q);
  return m ? { x: Number(m[1]), y: Number(m[2]) } : null;
}

/**
 * How well `label` matches the words of `query`: every word must be in
 * it; a match at the start of the label or of a word counts more. Lower
 * is better; null when it does not match.
 */
export function matchScore(label: string, query: string): number | null {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const l = label.toLowerCase();
  let score = 0;
  for (const w of words) {
    const i = l.indexOf(w);
    if (i < 0) return null;
    if (i === 0) score -= 3;
    else if (/[\s/_:.-]/.test(l[i - 1]!)) score -= 2;
    score += i / 100;
  }
  return score + l.length / 1000;
}
