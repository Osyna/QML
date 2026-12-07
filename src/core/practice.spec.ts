import { review, ratingFromResult, PracticeState } from './practice';

describe('practice scheduler', () => {
  it('grows good intervals and resets lapses deterministically', () => {
    const now = new Date('2026-01-01T00:00:00Z');
    const card: PracticeState = {
      due: now,
      interval: 0,
      ease: 2.5,
      reps: 0,
      lapses: 0,
      lastReview: null,
    };
    const first = review(card, 'good', now);
    const second = review(first, 'good', new Date(first.due));
    expect(second.interval).toBeGreaterThan(first.interval);
    expect(review(second, 'again', now)).toEqual(review(second, 'again', now));
    expect(review(second, 'again', now)).toMatchObject({
      interval: 0,
      reps: 0,
      lapses: 1,
      due: now,
    });
  });
  it('maps missed and partial responses to repeat ratings', () => {
    const result = {
      outcome: 'incorrect' as const,
      isCorrect: false,
      score: 0,
      maxScore: 1,
      percentage: 0,
      feedback: '',
      hintCost: 0,
    };
    expect(ratingFromResult(result)).toBe('again');
    expect(ratingFromResult({ ...result, outcome: 'partial', score: 0.5 })).toBe('hard');
    expect(ratingFromResult({ ...result, outcome: 'correct', isCorrect: true, score: 1 })).toBe(
      'good',
    );
  });
});
