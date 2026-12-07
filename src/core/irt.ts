import { Difficulty, QuestionRef } from './model';

export type IrtParameters = { a?: number; b: number; c?: number };

export function probability(theta: number, item: IrtParameters): number {
  const logistic = 1 / (1 + Math.exp(-(item.a ?? 1) * (theta - item.b)));
  return (item.c ?? 0) + (1 - (item.c ?? 0)) * logistic;
}

export function information(theta: number, item: IrtParameters): number {
  const p = probability(theta, item);
  const derivative = ((item.a ?? 1) * (p - (item.c ?? 0)) * (1 - p)) / (1 - (item.c ?? 0));
  return p > 0 && p < 1 ? (derivative * derivative) / (p * (1 - p)) : 0;
}

export function estimate(responses: { item: IrtParameters; correct: boolean }[]): {
  theta: number;
  se: number;
} {
  const weights: { theta: number; log: number }[] = [];
  for (let i = -40; i <= 40; i++) {
    const theta = i / 10;
    let log = (-theta * theta) / 2;
    for (const response of responses) {
      const p = Math.max(1e-12, Math.min(1 - 1e-12, probability(theta, response.item)));
      log += Math.log(response.correct ? p : 1 - p);
    }
    weights.push({ theta, log });
  }
  const max = Math.max(...weights.map((w) => w.log));
  let sum = 0,
    mean = 0,
    second = 0;
  for (const point of weights) {
    const weight = Math.exp(point.log - max);
    sum += weight;
    mean += weight * point.theta;
    second += weight * point.theta * point.theta;
  }
  mean /= sum;
  return { theta: mean, se: Math.sqrt(Math.max(0, second / sum - mean * mean)) };
}

export function parameters(
  id: QuestionRef,
  levels: Record<Difficulty, QuestionRef[]>,
  irt?: Record<string, IrtParameters>,
): IrtParameters {
  const explicit = irt?.[String(id)];
  if (explicit) return explicit;
  const index = Object.values(Difficulty).findIndex((level) =>
    levels[level].some((ref) => String(ref) === String(id)),
  );
  return { b: index < 0 ? 0 : index - 2 };
}
