/** Seeded PRNG (mulberry32): the same seed always draws the same questions, so sessions are reproducible. */
export function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 31-bit so it fits a signed INT column on every database. */
export const randomSeed = (): number => Math.floor(Math.random() * 0x7fffffff);

/** Fisher-Yates shuffle; returns a new array. */
export function shuffle<T>(items: readonly T[], rng: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Lower-case, strip accents and punctuation, collapse whitespace. */
export function normalize(text: string, caseSensitive = false): string {
  const t = text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return caseSensitive ? t : t.toLowerCase();
}

/** Word-set Jaccard similarity in [0, 1]. */
export function wordSimilarity(a: string, b: string): number {
  const wa = new Set(normalize(a).split(' ').filter(Boolean));
  const wb = new Set(normalize(b).split(' ').filter(Boolean));
  if (wa.size === 0 && wb.size === 0) return 1;
  let inter = 0;
  for (const w of wa) if (wb.has(w)) inter++;
  return inter / (wa.size + wb.size - inter);
}

/** Levenshtein-based similarity in [0, 1]: tolerant to typos in short answers. */
export function editSimilarity(a: string, b: string): number {
  const s = normalize(a);
  const t = normalize(b);
  if (s === t) return 1;
  // O(n*m): only meaningful (and cheap) for short answers.
  if (!s.length || !t.length || s.length > 256 || t.length > 256) return 0;
  let prev = Array.from({ length: t.length + 1 }, (_, j) => j);
  for (let i = 1; i <= s.length; i++) {
    const cur = [i];
    for (let j = 1; j <= t.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (s[i - 1] === t[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return 1 - prev[t.length] / Math.max(s.length, t.length);
}

export const similarity = (a: string, b: string): number =>
  Math.max(wordSimilarity(a, b), editSimilarity(a, b));

export const round = (n: number): number => Math.round(n * 10000) / 10000;

export const clamp01 = (n: number): number => Math.min(1, Math.max(0, n));
