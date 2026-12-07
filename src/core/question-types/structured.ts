import { QuestionDefinition, QuestionType, Region } from '../model';
import { invalidResponse } from '../errors';
import { clamp01, shuffle } from '../util';
import { issue, optionId, QuestionTypeHandler, requireNumber, requireString } from './handler';

/** Ranking: `content.answers` listed in the correct order; credit is the share of correctly ordered pairs. */
export const rankingHandler: QuestionTypeHandler<string[]> = {
  type: QuestionType.Ranking,
  description: 'Order items; partial credit by pairwise order agreement',
  response: 'array of every item id in the chosen order',
  validate: (q) =>
    (q.content.answers ?? []).length < 2
      ? [issue('content.answers', 'at least 2 items are required')]
      : [],
  parse(q, raw) {
    const ids = (q.content.answers ?? []).map(optionId);
    if (!Array.isArray(raw)) throw invalidResponse('response must be an array of item ids');
    const order = raw.map((v) => requireString(v, 'item'));
    if (
      order.length !== ids.length ||
      new Set(order).size !== ids.length ||
      order.some((v) => !ids.includes(v))
    )
      throw invalidResponse(`response must order exactly these items: ${ids.join(', ')}`);
    return order;
  },
  gradable: () => true,
  grade(q, order) {
    const expected = (q.content.answers ?? []).map(optionId);
    const pos = new Map(order.map((id, i) => [id, i]));
    let agree = 0;
    let total = 0;
    for (let i = 0; i < expected.length; i++)
      for (let j = i + 1; j < expected.length; j++, total++)
        if (pos.get(expected[i]) < pos.get(expected[j])) agree++;
    return { ratio: agree / total };
  },
  present: (q, rng) => ({
    items: shuffle(
      (q.content.answers ?? []).map((c) => ({
        id: optionId(c),
        text: c.answerText,
        media: c.media,
      })),
      rng,
    ),
  }),
  solution: (q) => (q.content.answers ?? []).map(optionId),
};

const unique = (xs: string[]): string[] => [...new Set(xs)];

function sidesOf(q: QuestionDefinition): { lefts: string[]; rights: string[] } {
  const pairs = q.content.pairs ?? [];
  if (q.type === QuestionType.Matrix)
    return {
      lefts: q.content.rows ?? unique(pairs.map((p) => p.left)),
      rights: q.content.columns ?? [],
    };
  return {
    lefts: unique(pairs.map((p) => p.left)),
    rights: unique([...(q.content.targets ?? []), ...pairs.map((p) => p.right)]),
  };
}

/** Matching, Drag-and-Drop (item -> zone) and Matrix (row -> column) share one mapping model. */
export const mappingHandler = (
  type: QuestionType,
  description: string,
): QuestionTypeHandler<Record<string, string>> => ({
  type,
  description,
  response:
    'object mapping each left item / row to a right target / column, e.g. {"France": "Paris"}',
  validate(q) {
    const { lefts, rights } = sidesOf(q);
    const issues = [];
    if (!lefts.length || !rights.length)
      issues.push(
        q.type === QuestionType.Matrix
          ? issue('content.rows', 'Matrix needs rows and columns')
          : issue('content.pairs', 'at least one pair is required'),
      );
    (q.content.pairs ?? []).forEach((p, i) => {
      if (!lefts.includes(p.left) || !rights.includes(p.right))
        issues.push(issue(`content.pairs[${i}]`, 'pair must reference a known row and column'));
    });
    return issues;
  },
  parse(q, raw) {
    const { lefts, rights } = sidesOf(q);
    const entries: [unknown, unknown][] = Array.isArray(raw)
      ? raw.map((p) => [p?.left, p?.right])
      : raw && typeof raw === 'object'
        ? Object.entries(raw)
        : null;
    if (!entries) throw invalidResponse('response must be an object {left: right}');
    const mapping: Record<string, string> = {};
    for (const [l, r] of entries) {
      const left = requireString(l, 'left item');
      const right = requireString(r, 'right item');
      if (!lefts.includes(left)) throw invalidResponse(`unknown item "${left}"`);
      if (!rights.includes(right)) throw invalidResponse(`unknown target "${right}"`);
      mapping[left] = right;
    }
    return mapping;
  },
  gradable: (q) => (q.content.pairs ?? []).length > 0,
  grade(q, mapping) {
    const pairs = q.content.pairs;
    const details = pairs.map((p) => mapping[p.left] === p.right);
    return { ratio: details.filter(Boolean).length / pairs.length, details };
  },
  present(q, rng) {
    const { lefts, rights } = sidesOf(q);
    return q.type === QuestionType.Matrix
      ? { rows: lefts, columns: rights }
      : { items: lefts, targets: shuffle(rights, rng) };
  },
  solution: (q) => Object.fromEntries((q.content.pairs ?? []).map((p) => [p.left, p.right])),
});

interface Point {
  x: number;
  y: number;
}

function contains(region: Region, { x, y }: Point): boolean {
  const c = region.coords;
  switch (region.shape) {
    case 'circle':
      return (x - c[0]) ** 2 + (y - c[1]) ** 2 <= c[2] ** 2;
    case 'rect':
      return x >= c[0] && x <= c[0] + c[2] && y >= c[1] && y <= c[1] + c[3];
    default: {
      let inside = false;
      for (let i = 0, j = c.length - 2; i < c.length; j = i, i += 2) {
        const [xi, yi, xj, yj] = [c[i], c[i + 1], c[j], c[j + 1]];
        if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
      }
      return inside;
    }
  }
}

const MAX_POINTS = 50;

export const hotspotHandler: QuestionTypeHandler<Point[]> = {
  type: QuestionType.Hotspot,
  description: 'Click areas of an image; regions are circles, rectangles or polygons',
  response: '{x, y} point or an array of points in image coordinates',
  validate(q) {
    const regions = q.content.regions ?? [];
    if (!regions.length) return [issue('content.regions', 'at least one region is required')];
    const arity = {
      circle: (n: number) => n === 3,
      rect: (n: number) => n === 4,
      polygon: (n: number) => n >= 6 && n % 2 === 0,
    };
    return regions.flatMap((r, i) =>
      arity[r.shape]?.(r.coords?.length ?? 0)
        ? []
        : [issue(`content.regions[${i}]`, `invalid ${r.shape} coordinates`)],
    );
  },
  parse(q, raw) {
    const points = Array.isArray(raw) ? raw : [raw];
    if (!points.length || points.length > MAX_POINTS)
      throw invalidResponse(`send between 1 and ${MAX_POINTS} points`);
    return points.map((p) => {
      if (!p || typeof p !== 'object') throw invalidResponse('point must be {x, y}');
      return { x: requireNumber(p.x), y: requireNumber(p.y) };
    });
  },
  gradable: (q) => (q.content.regions ?? []).some((r) => r.isCorrect),
  grade(q, points) {
    const correct = q.content.regions.filter((r) => r.isCorrect);
    const hits = correct.filter((r) => points.some((p) => contains(r, p))).map((r) => r.id);
    const stray = points.filter((p) => !correct.some((r) => contains(r, p))).length;
    return { ratio: clamp01((hits.length - stray) / correct.length), details: { hits, stray } };
  },
  solution: (q) => (q.content.regions ?? []).filter((r) => r.isCorrect).map((r) => r.id),
};
