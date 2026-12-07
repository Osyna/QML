import { EntityManager } from 'typeorm';
import { Answer } from '../answer/entities/answer.entity';
import { QuestionnaireSession } from '../answer/entities/questionnaire-session.entity';
import { currentTenant } from '../common/request-context';

type Observation = { answer: Answer; total: number };

export async function observations(
  manager: EntityManager,
  questionId: number,
): Promise<Observation[]> {
  const result = new Map<number, Observation>();
  let cursor = 0;
  for (;;) {
    const answers = await manager
      .getRepository(Answer)
      .createQueryBuilder('a')
      .innerJoin(QuestionnaireSession, 's', 's.id = a.sessionId AND s.tenantId = a.tenantId')
      .where(
        'a.tenantId = :tenant AND a.questionId = :questionId AND a.id > :cursor AND s.status = :status',
        { tenant: currentTenant(), questionId, cursor, status: 'completed' },
      )
      .select('a')
      .addSelect('s.totalScore', 'sessionTotal')
      .orderBy('a.id', 'ASC')
      .take(500)
      .getRawAndEntities();
    for (let i = 0; i < answers.entities.length; i++) {
      const answer = answers.entities[i];
      if (answer.sessionId != null)
        result.set(answer.sessionId, { answer, total: Number(answers.raw[i].sessionTotal) });
    }
    if (answers.entities.length < 500) break;
    cursor = answers.entities[answers.entities.length - 1].id;
  }
  return [...result.values()];
}

export function correctness(answer: Answer): number | undefined {
  const max = answer.validationResult?.maxScore;
  const score = answer.score ?? answer.validationResult?.score;
  return max != null && max > 0 && score != null ? Number(score / max >= 0.5) : undefined;
}

export function correlation(pairs: [number, number][]): number | null {
  if (pairs.length < 2) return null;
  const x = pairs.reduce((s, p) => s + p[0], 0) / pairs.length;
  const y = pairs.reduce((s, p) => s + p[1], 0) / pairs.length;
  let xy = 0,
    xx = 0,
    yy = 0;
  for (const [a, b] of pairs) {
    xy += (a - x) * (b - y);
    xx += (a - x) ** 2;
    yy += (b - y) ** 2;
  }
  return xx && yy ? xy / Math.sqrt(xx * yy) : null;
}

export function fit2pl(rows: Observation[]): { a: number; b: number } | undefined {
  const pairs = rows.flatMap(({ answer, total }) => {
    const correct = correctness(answer);
    return correct === undefined
      ? []
      : [[total - (answer.score ?? 0), correct] as [number, number]];
  });
  if (pairs.length < 30) return undefined;
  const mean = pairs.reduce((s, p) => s + p[0], 0) / pairs.length;
  const sd = Math.sqrt(pairs.reduce((s, p) => s + (p[0] - mean) ** 2, 0) / pairs.length) || 1;
  let intercept = 0,
    slope = 1;
  for (let iteration = 0; iteration < 40; iteration++) {
    let g0 = -0.01 * intercept,
      g1 = -0.01 * slope,
      h00 = 0.01,
      h01 = 0,
      h11 = 0.01;
    for (const [total, correct] of pairs) {
      const x = (total - mean) / sd;
      const p = 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, intercept + slope * x))));
      const w = p * (1 - p);
      g0 += correct - p;
      g1 += (correct - p) * x;
      h00 += w;
      h01 += w * x;
      h11 += w * x * x;
    }
    const det = h00 * h11 - h01 * h01;
    const d0 = (g0 * h11 - g1 * h01) / det,
      d1 = (g1 * h00 - g0 * h01) / det;
    intercept += d0;
    slope += d1;
    if (Math.abs(d0) + Math.abs(d1) < 1e-6) break;
  }
  const a = Math.max(0.05, slope);
  return { a, b: -intercept / a };
}
