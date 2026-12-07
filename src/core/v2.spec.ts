import {
  answer,
  compileFlow,
  createRng,
  createSession,
  currentQuestion,
  expandFlow,
  instantiate,
  message,
  pipe,
  QmlEngine,
  QuestionDefinition,
  registerMessages,
  sessionScope,
} from './index';

const question = (id: number | string): QuestionDefinition => ({
  id,
  type: 'Yes-No',
  content: {
    text: 'Question',
    answers: [
      { answerText: 'yes', isCorrect: true },
      { answerText: 'no', isCorrect: false },
    ],
  },
});
const adaptive = (options: { targetSe?: number; minItems?: number } = {}) =>
  compileFlow(
    expandFlow([{ type: 'adaptive', pool: 1, pick: 3, model: 'irt', ...options }], {
      rng: createRng(1),
      pools: { 1: [1, 2, 3] },
      difficulties: { '1': 'very-hard', '2': 'medium', '3': 'very-easy' },
    }),
  );

describe('adaptive IRT', () => {
  it('uses information and difficulty fallback and updates ability in either direction', async () => {
    for (const [response, direction] of [
      ['yes', 1],
      ['no', -1],
    ] as const) {
      const state = createSession(adaptive());
      expect(currentQuestion(state)).toBe(2);
      await answer(new QmlEngine(), state, question(2), response);
      expect(state.ability.theta * direction).toBeGreaterThan(0);
      expect(currentQuestion(state)).toBe(direction > 0 ? 1 : 3);
    }
  });
  it('stops at the target after the minimum number of items', async () => {
    const state = createSession(adaptive({ minItems: 1, targetSe: 1 }));
    await answer(new QmlEngine(), state, question(2), 'yes');
    expect(state.status).toBe('completed');
  });
  it('selects the most informative explicit parameters', () => {
    const program = compileFlow(
      expandFlow([{ type: 'adaptive', pool: 1, pick: 1, model: 'irt' }], {
        rng: createRng(1),
        pools: { 1: [1, 2] },
        irt: { '1': { a: 0.3, b: 0 }, '2': { a: 2, b: 0 } },
      }),
    );
    expect(currentQuestion(createSession(program))).toBe(2);
  });
});

describe('piping and messages', () => {
  it('keeps variant and session templates separate', () => {
    const q: QuestionDefinition = {
      type: 'Free-Text',
      content: {
        text: '{{a}} {{= a * 2}} {{answers.7}} {{vars.name}} {{metadata.city}} {{labels.7}} {{= len(answers.7)}}',
        variables: { a: [3] },
      },
    };
    const state = createSession(compileFlow([]), {
      metadata: { city: 'Paris' },
      context: { labels: { 7: 'label' } },
    });
    state.vars.name = 'Ada';
    state.steps.push({
      pc: 0,
      questionId: 7,
      response: ['x', 'y'],
      result: new QmlEngine().result('recorded', 0, 0),
      attempts: 1,
      hints: [],
      answeredAt: '',
    });
    const instantiated = instantiate(q, 1);
    expect(instantiated.content.text).toContain('{{answers.7}}');
    expect(pipe(instantiated, sessionScope(state)).content.text).toBe('3 6 x, y Ada Paris label 2');
    expect(instantiate(pipe(q, sessionScope(state)), 1).content.text).toBe(
      '3 6 x, y Ada Paris label 2',
    );
  });
  it('falls back from region to language to English and preserves unknown keys', async () => {
    registerMessages('fr', { 'test.fr': 'français' });
    registerMessages('en', { 'test.en': 'English' });
    expect(message('test.fr', 'fr-CA')).toBe('français');
    expect(message('test.en', 'fr-CA')).toBe('English');
    expect(message('unknown', 'fr-CA')).toBe('unknown');
    expect(
      (await new QmlEngine().grade(question(1), 'yes', { locale: 'fr' })).result.feedback,
    ).toBe('Bonne réponse');
  });
});

it('transcribes media and defers on transcription failure', async () => {
  const q: QuestionDefinition = {
    type: 'Media-Response',
    content: { text: 'Speak' },
    check: { method: 'AI' as any },
  };
  const evaluator = { evaluate: jest.fn().mockResolvedValue({ ratio: 1 }) };
  const transcriber = { transcribe: jest.fn().mockResolvedValue('hello') };
  const engine = new QmlEngine({ evaluator, transcriber });
  expect((await engine.grade(q, { url: 'https://example.com/a' })).result.outcome).toBe('correct');
  expect(evaluator.evaluate).toHaveBeenCalledWith(expect.objectContaining({ answer: 'hello' }));
  transcriber.transcribe.mockRejectedValueOnce(new Error('offline'));
  expect((await engine.grade(q, { url: 'https://example.com/a' })).result.outcome).toBe('pending');
});
