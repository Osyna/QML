import { Answer } from '../answer/entities/answer.entity';
import { QmlDocument } from '../core';

type Question = QmlDocument['questions'][number];
const choices = new Set([
  'MCQ',
  'Dropdown',
  'Yes-No',
  'Picture-Choice',
  'Likert',
  'Rating',
  'NPS',
  'Slider',
  'Semantic-Differential',
]);
const scales = new Set(['Likert', 'Rating', 'Slider', 'Semantic-Differential']);

export class QuestionMetrics {
  private responses = 0;
  private outcomes: Record<string, number> = Object.create(null);
  private distribution: Record<string, number> = Object.create(null);
  private times: number[] = [];
  private answers: unknown[] = [];
  private score = 0;
  private scored = 0;
  private high = 0;
  private highCount = 0;
  private low = 0;
  private lowCount = 0;
  private numericSum = 0;
  private numericCount = 0;
  private promoters = 0;
  private detractors = 0;
  private passives = 0;

  constructor(
    private readonly question: Question,
    private readonly upper: Set<number>,
    private readonly lower: Set<number>,
  ) {}

  add(a: Answer) {
    this.responses++;
    if (a.outcome) this.outcomes[a.outcome] = (this.outcomes[a.outcome] ?? 0) + 1;
    if (a.timeSpent != null) this.times.push(a.timeSpent);
    if (a.validationResult && a.validationResult.maxScore > 0) {
      const ratio = a.validationResult.score / a.validationResult.maxScore;
      this.score += ratio;
      this.scored++;
      if (this.upper.has(a.sessionId!)) {
        this.high += ratio;
        this.highCount++;
      }
      if (this.lower.has(a.sessionId!)) {
        this.low += ratio;
        this.lowCount++;
      }
    }
    if (choices.has(this.question.type)) {
      for (const value of Array.isArray(a.userAnswer) ? a.userAnswer : [a.userAnswer]) {
        if (value == null) continue;
        const key = String(value);
        this.distribution[key] = (this.distribution[key] ?? 0) + 1;
        if (
          (typeof value === 'number' || (typeof value === 'string' && value.trim() !== '')) &&
          Number.isFinite(Number(value))
        ) {
          const n = Number(value);
          this.numericSum += n;
          this.numericCount++;
          if (Number.isInteger(n) && n >= 0 && n <= 10) {
            if (n >= 9) this.promoters++;
            else if (n <= 6) this.detractors++;
            else this.passives++;
          }
        }
      }
    } else if (this.question.type === 'Free-Text' && a.userAnswer != null)
      this.answers.push(a.userAnswer);
  }

  result() {
    this.times.sort((a, b) => a - b);
    const middle = Math.floor(this.times.length / 2);
    const median = this.times.length
      ? this.times.length % 2
        ? this.times[middle]
        : (this.times[middle - 1] + this.times[middle]) / 2
      : null;
    const result: Record<string, unknown> = {
      questionId: this.question.key,
      questionText: this.question.content.text,
      type: this.question.type,
      responses: this.responses,
      pValue: this.scored ? this.score / this.scored : null,
      discriminationIndex:
        this.highCount && this.lowCount
          ? this.high / this.highCount - this.low / this.lowCount
          : null,
      outcomes: this.outcomes,
      averageTimeSpent: this.times.length
        ? this.times.reduce((a, b) => a + b, 0) / this.times.length
        : null,
      medianTimeSpent: median,
    };
    if (choices.has(this.question.type)) result.distribution = this.distribution;
    if (scales.has(this.question.type))
      result.mean = this.numericCount ? this.numericSum / this.numericCount : null;
    if (this.question.type === 'Free-Text') result.answers = this.answers;
    if (this.question.type === 'NPS') {
      const count = this.promoters + this.detractors + this.passives;
      result.nps = {
        score: count ? (100 * (this.promoters - this.detractors)) / count : null,
        promoters: this.promoters,
        detractors: this.detractors,
        passives: this.passives,
      };
    }
    return result;
  }
}
