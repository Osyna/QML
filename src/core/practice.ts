import { GradeResult } from './model';

export type PracticeRating = 'again' | 'hard' | 'good' | 'easy';
export interface PracticeState {
  due: Date;
  interval: number;
  ease: number;
  reps: number;
  lapses: number;
  lastReview: Date | null;
}

// SM-2: successful reviews grow the interval by ease; a lapse resets it to due now.
export function review(card: PracticeState, rating: PracticeRating, now: Date): PracticeState {
  const ease = Math.max(
    1.3,
    card.ease +
      (rating === 'again' ? -0.2 : rating === 'hard' ? -0.15 : rating === 'easy' ? 0.15 : 0),
  );
  const reps = rating === 'again' ? 0 : card.reps + 1;
  const interval =
    rating === 'again'
      ? 0
      : card.interval === 0
        ? 1
        : Math.max(
            card.interval + 1,
            Math.round(
              card.interval * (rating === 'hard' ? 1.2 : rating === 'easy' ? ease * 1.3 : ease),
            ),
          );
  return {
    due: new Date(now.getTime() + interval * 86400000),
    interval,
    ease,
    reps,
    lapses: card.lapses + (rating === 'again' ? 1 : 0),
    lastReview: new Date(now),
  };
}

export function ratingFromResult(result: GradeResult, timeSpent?: number): PracticeRating {
  if (
    result.outcome === 'incorrect' ||
    result.outcome === 'timeout' ||
    result.outcome === 'skipped'
  )
    return 'again';
  if (result.outcome === 'partial' || (result.maxScore > 0 && result.score / result.maxScore < 1))
    return 'hard';
  if (result.outcome === 'correct' && timeSpent !== undefined && timeSpent <= 5) return 'easy';
  return 'good';
}
