import { AICheckType, AnswerEvaluator } from '../core';
import { aiFailures } from '../common/metrics';

export interface OpenAiOptions {
  apiKey: string;
  /** Any OpenAI-compatible endpoint: OpenAI, Azure, OpenRouter, Ollama, vLLM... */
  baseUrl?: string;
  model?: string;
  timeoutMs?: number;
  /** Consecutive failures that open the circuit, and how long it stays open. */
  breakerThreshold?: number;
  breakerCooldownMs?: number;
}

/**
 * Minimal chat-completions client returning parsed JSON. A circuit breaker stops calling
 * a provider that keeps failing, so callers fall back (pending review) instantly instead
 * of waiting for every timeout.
 */
export class OpenAiClient {
  private failures = 0;
  private openUntil = 0;

  constructor(private readonly options: OpenAiOptions) {}

  async json(
    system: string,
    user: unknown,
    options?: { schema?: object; name?: string },
  ): Promise<any> {
    if (Date.now() < this.openUntil) {
      aiFailures.inc({ reason: 'circuit_open' });
      throw new Error('AI provider circuit is open');
    }
    try {
      const result = await this.call(system, user, options);
      this.failures = 0;
      return result;
    } catch (e) {
      aiFailures.inc({ reason: (e as Error).name === 'TimeoutError' ? 'timeout' : 'error' });
      if (++this.failures >= (this.options.breakerThreshold ?? 5)) {
        this.failures = 0;
        this.openUntil = Date.now() + (this.options.breakerCooldownMs ?? 30_000);
      }
      throw e;
    }
  }

  private async call(
    system: string,
    user: unknown,
    options?: { schema?: object; name?: string },
  ): Promise<any> {
    const {
      baseUrl = 'https://api.openai.com/v1',
      model = 'gpt-4o-mini',
      timeoutMs = 15_000,
      apiKey,
    } = this.options;
    const send = (responseFormat: object) =>
      fetch(`${baseUrl.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(timeoutMs),
        body: JSON.stringify({
          model,
          temperature: 0,
          response_format: responseFormat,
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: JSON.stringify(user) },
          ],
        }),
      });
    let res = await send(
      options?.schema
        ? {
            type: 'json_schema',
            json_schema: { name: options.name ?? 'response', strict: true, schema: options.schema },
          }
        : { type: 'json_object' },
    );
    if (options?.schema && res.status >= 400 && res.status < 500)
      res = await send({ type: 'json_object' });
    if (!res.ok) throw new Error(`AI provider HTTP ${res.status}`);
    const body = await res.json();
    return JSON.parse(body.choices?.[0]?.message?.content ?? '');
  }
}

const INSTRUCTIONS: Record<string, string> = {
  [AICheckType.Meaning]:
    'Score how closely the answer matches the meaning of the reference answer, ignoring wording, spelling and style.',
  [AICheckType.SentimentalAnalysis]:
    'Score the sentiment of the answer from 0 (very negative) to 1 (very positive).',
  [AICheckType.Custom]: 'Follow the grading instructions.',
};

/** Grades free-text (and transcribed media) answers, per criterion when a rubric is given. */
export class OpenAiEvaluator implements AnswerEvaluator {
  constructor(private readonly client: OpenAiClient) {}

  async evaluate(
    request: Parameters<AnswerEvaluator['evaluate']>[0],
  ): ReturnType<AnswerEvaluator['evaluate']> {
    const rubric = request.rubric?.length ? request.rubric : undefined;
    const task = [
      'You are a strict exam grader.',
      INSTRUCTIONS[request.checkType] ?? INSTRUCTIONS[AICheckType.Custom],
      request.prompt && `Grading instructions: ${request.prompt}`,
      request.sensitivity !== undefined &&
        `Strictness from 0 (lenient) to 1 (exact): ${request.sensitivity}.`,
      rubric
        ? 'Grade each rubric criterion. Reply with JSON only: {"criteria": {"<criterion id>": points awarded between 0 and its points}, "feedback": short string for the respondent}.'
        : 'Reply with JSON only: {"score": number between 0 and 1, "feedback": short string for the respondent}.',
    ]
      .filter(Boolean)
      .join('\n');
    const parsed = await this.client.json(task, {
      question: request.question.content.text,
      reference: request.reference,
      rubric,
      answer: request.answer,
    });
    const feedback = typeof parsed.feedback === 'string' ? parsed.feedback : undefined;
    if (rubric) {
      const criteria = Object.fromEntries(
        rubric.map((c) => [
          c.id,
          Math.min(c.points, Math.max(0, Number(parsed.criteria?.[c.id]) || 0)),
        ]),
      );
      const total = rubric.reduce((s, c) => s + c.points, 0);
      const earned = Object.values(criteria).reduce((s, v) => s + v, 0);
      return { ratio: total ? earned / total : 0, criteria, feedback };
    }
    const ratio = Number(parsed.score);
    if (!Number.isFinite(ratio)) throw new Error('AI evaluator returned no score');
    return { ratio, feedback };
  }
}
