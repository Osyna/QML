import {
  answer,
  CheckMethod,
  compileExpression,
  compileFlow,
  createRng,
  createSession,
  currentQuestion,
  evaluate,
  expandFlow,
  instantiate,
  localize,
  QmlEngine,
  QmlError,
  questionRefs,
  QuestionDefinition,
  variantSeed,
} from './index';

const question = (type: string): QuestionDefinition => ({
  id: 1,
  type,
  content: { text: 'Question' },
});

describe('extended core behavior', () => {
  it('evaluates expressions safely with math-only multiplication', () => {
    expect(evaluate('vars.x > 2 ? max(vars.x, 4) : 0', { vars: { x: 3 } })).toBe(4);
    expect(compileExpression('2x + 3(x+1)', { math: true })({ x: 2 })).toBe(13);
    expect(() => compileExpression('2x')).toThrow(QmlError);
  });
  it('localizes indexed answers and renders seeded variables', () => {
    const q: QuestionDefinition = {
      ...question('Numeric'),
      content: {
        text: 'Base {{a}}',
        variables: { a: [2] },
        answers: [{ id: 'one', answerText: '{{= a + 1}}', isCorrect: true }],
        i18n: { fr: { text: 'Bonjour {{a}}', answers: [{ answerText: 'trois' }] } },
      },
    };
    const localized = localize(q, 'fr-CA');
    expect(localized.content.answers[0]).toEqual({
      id: 'one',
      answerText: 'trois',
      isCorrect: true,
    });
    expect(instantiate(q, 4).content.answers[0].answerText).toBe('3');
    expect(instantiate(localized, 4).content.text).toBe('Bonjour 2');
    expect(variantSeed(4, 'x')).toBe(variantSeed(4, 'x'));
  });
  it('executes variables and adaptive paths from previous outcomes', async () => {
    const nodes = [
      { type: 'set' as const, set: { x: '2' } },
      {
        type: 'if' as const,
        when: 'x == 2',
        then: { type: 'adaptive' as const, pool: 1, pick: 2 },
      },
    ];
    const program = compileFlow(
      expandFlow(nodes, {
        rng: createRng(1),
        pools: { 1: [1, 2] },
        difficulties: { '1': 'medium', '2': 'hard' },
      }),
    );
    expect(questionRefs(program)).toEqual(expect.arrayContaining([1, 2]));
    const state = createSession(program, { timeFactor: 2, metadata: { test: true } });
    expect(currentQuestion(state)).toBe(1);
    const engine = new QmlEngine();
    await answer(
      engine,
      state,
      { ...question('Numeric'), id: 1, content: { text: 'Q', answers: [{ answerText: '1' }] } },
      1,
    );
    expect(currentQuestion(state)).toBe(2);
    await answer(
      engine,
      state,
      { ...question('Numeric'), id: 2, content: { text: 'Q', answers: [{ answerText: '1' }] } },
      1,
    );
    expect(state.status).toBe('completed');
  });
  it('grades math, code, media and manual rubric reviews', async () => {
    const engine = new QmlEngine({
      codeRunner: { run: async () => ({ results: [{ passed: true }, { passed: false }] }) },
    });
    expect(
      (
        await engine.grade(
          { ...question('Math'), content: { text: 'Q', answers: [{ answerText: '2x' }] } },
          'x+x',
        )
      ).result.outcome,
    ).toBe('correct');
    const code = {
      ...question('Code'),
      content: {
        text: 'Q',
        language: 'js',
        tests: [
          { input: '', output: '', points: 2 },
          { input: '', output: '', hidden: true, points: 1 },
        ],
      },
    };
    expect((await engine.grade(code, 'source')).result.outcome).toBe('partial');
    expect(engine.present(code).tests as unknown[]).toHaveLength(1);
    const media = { ...question('Media-Response'), check: { method: CheckMethod.Manual } };
    expect((await engine.grade(media, { url: 'https://example.com/a' })).result.outcome).toBe(
      'pending',
    );
    const rubric = {
      ...media,
      check: {
        method: CheckMethod.Manual,
        rubric: [
          { id: 'a', criterion: 'A', points: 2 },
          { id: 'b', criterion: 'B', points: 3 },
        ],
      },
    };
    expect(engine.review(rubric, undefined, { criteria: { a: 2 } }).score).toBe(2);
    expect(() => engine.review(rubric, undefined, { criteria: { a: 3 } })).toThrow(QmlError);
  });
  it('applies time accommodations and evaluator rubric points', async () => {
    const now = new Date('2025-01-01T00:00:00Z');
    const q: QuestionDefinition = {
      ...question('Free-Text'),
      timeLimit: 5,
      content: { text: 'Q' },
      check: {
        method: CheckMethod.AI,
        rubric: [
          { id: 'a', criterion: 'A', points: 2 },
          { id: 'b', criterion: 'B', points: 3 },
        ],
      },
    };
    const evaluator = { evaluate: async () => ({ ratio: 0, criteria: { a: 2, b: 0 } }) };
    const engine = new QmlEngine({ evaluator });
    const state = createSession(compileFlow([{ type: 'question', question: 1 }]), {
      now,
      timeFactor: 2,
      timeLimit: 20,
    });
    expect(state.expiresAt).toBe('2025-01-01T00:00:40.000Z');
    const result = await answer(engine, state, q, 'answer', {
      now: new Date(now.getTime() + 9000),
    });
    expect(result.result.score).toBe(2);
    expect(result.result.outcome).toBe('partial');
  });
});
