import {
  answer,
  checkFlow,
  compileFlow,
  createSession,
  currentQuestion,
  expandFlow,
  createRng,
  expire,
  passed,
  prepareDocument,
  QmlDocument,
  QmlEngine,
  QmlError,
  QuestionDefinition,
  revealHint,
  submitAll,
  validateDocument,
} from './index';

const engine = new QmlEngine();
const q = (
  def: Partial<QuestionDefinition> & { type: string },
  id: number | string = 1,
): QuestionDefinition => ({
  id,
  content: { text: 'Q?' },
  ...def,
});
const grade = async (def: QuestionDefinition, response: unknown) =>
  (await engine.grade(def, response)).result;

describe('question types', () => {
  it('validates variant questions on a drawn sample', () => {
    const variant = q({
      type: 'Numeric',
      content: {
        text: '{{a}} x 2?',
        variables: { a: { min: 1, max: 3 } },
        answers: [{ answerText: '{{= a * 2}}' }],
      },
    });
    expect(engine.validateQuestion(variant)).toEqual([]);
    expect(
      engine.validateQuestion({
        ...variant,
        content: { ...variant.content, variables: { a: [] } },
      }),
    ).toEqual([{ path: 'content.variables', message: 'Empty variable a' }]);
  });

  it('grades single and multiple choice with partial credit', async () => {
    const answers = [
      { id: 'a', answerText: 'Paris', isCorrect: true },
      { id: 'b', answerText: 'Lyon', isCorrect: false },
      { id: 'c', answerText: 'Nice', isCorrect: true },
    ];
    expect(
      (await grade(q({ type: 'MCQ', content: { text: 'x', answers } }), 'paris')).outcome,
    ).toBe('correct');
    const multi = q({ type: 'MCQ', points: 2, content: { text: 'x', answers, multiple: true } });
    expect(await grade(multi, ['a', 'c'])).toMatchObject({ outcome: 'correct', score: 2 });
    expect(await grade(multi, ['a'])).toMatchObject({ outcome: 'partial', score: 1 });
    expect(await grade(multi, ['a', 'b'])).toMatchObject({ outcome: 'incorrect', score: 0 });
    await expect(engine.grade(multi, ['zzz'])).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  });

  it('gives Yes-No questions both options when only the correct one is listed', async () => {
    const yn = q({
      type: 'Yes-No',
      content: { text: 'x', answers: [{ answerText: 'No', isCorrect: true }] },
    });
    expect((await grade(yn, 'yes')).outcome).toBe('incorrect');
    expect((await grade(yn, 'No')).outcome).toBe('correct');
  });

  it('grades free text by exact, keywords, regex and records surveys', async () => {
    const exact = q({
      type: 'Free-Text',
      content: { text: 'x', answers: [{ answerText: 'Photosynthèse' }] },
    });
    expect((await grade(exact, '  photosynthese! ')).outcome).toBe('correct');
    const kw = q({
      type: 'Free-Text',
      check: { method: 'Keywords' as any, keywords: ['sun', 'light', 'water', 'co2'] },
    });
    expect(await grade(kw, 'Sun and light')).toMatchObject({ outcome: 'correct', score: 0.5 });
    const re = q({ type: 'Free-Text', check: { method: 'Regex' as any, pattern: '^\\d{5}$' } });
    expect((await grade(re, '75001')).isCorrect).toBe(true);
    expect(await grade(q({ type: 'Free-Text' }), 'anything')).toMatchObject({
      outcome: 'recorded',
      feedback: 'Sent',
    });
    await expect(
      engine.grade(q({ type: 'Free-Text', maxChar: 3 }), 'toolong'),
    ).rejects.toBeInstanceOf(QmlError);
  });

  it('queues AI checks for review when the evaluator fails', async () => {
    const failing = new QmlEngine({
      evaluator: { evaluate: () => Promise.reject(new Error('down')) },
    });
    const ai = q({
      type: 'Free-Text',
      check: { method: 'AI' as any },
      content: { text: 'x', answers: [{ answerText: 'y' }] },
    });
    expect((await failing.grade(ai, 'y')).result.outcome).toBe('pending');
  });

  it('grades numeric with tolerance and validates scales', async () => {
    const num = q({
      type: 'Numeric',
      check: { tolerance: 0.01 },
      content: { text: 'pi', answers: [{ answerText: '3.14159' }] },
    });
    expect((await grade(num, '3.15')).outcome).toBe('correct');
    expect((await grade(num, 3.2)).outcome).toBe('incorrect');
    await expect(engine.grade(q({ type: 'NPS' }), 11)).rejects.toMatchObject({
      code: 'INVALID_RESPONSE',
    });
    expect((await grade(q({ type: 'Rating' }), 4)).outcome).toBe('recorded');
  });

  it('grades ranking, matching, matrix, blanks and hotspots', async () => {
    const rank = q({
      type: 'Ranking',
      content: { text: 'x', answers: ['a', 'b', 'c'].map((t) => ({ answerText: t })) },
    });
    expect((await grade(rank, ['a', 'b', 'c'])).score).toBe(1);
    expect((await grade(rank, ['b', 'a', 'c'])).score).toBeCloseTo(2 / 3, 3);
    const match = q({
      type: 'Matching',
      content: {
        text: 'x',
        pairs: [
          { left: 'FR', right: 'Paris' },
          { left: 'IT', right: 'Rome' },
        ],
        targets: ['Oslo'],
      },
    });
    expect((await grade(match, { FR: 'Paris', IT: 'Oslo' })).score).toBe(0.5);
    const matrix = q({
      type: 'Matrix',
      content: { text: 'x', rows: ['r1'], columns: ['c1', 'c2'] },
    });
    expect((await grade(matrix, { r1: 'c2' })).outcome).toBe('recorded');
    const blanks = q({
      type: 'Fill-in-the-Blank',
      content: { text: '_ and _', blanks: [['salt'], ['pepper', 'poivre']] },
    });
    expect(await grade(blanks, ['Salt', 'poivre'])).toMatchObject({ outcome: 'correct' });
    const hot = q({
      type: 'Hotspot',
      content: {
        text: 'x',
        regions: [{ id: 'eye', shape: 'circle', coords: [10, 10, 5], isCorrect: true }],
      },
    });
    expect((await grade(hot, { x: 12, y: 11 })).isCorrect).toBe(true);
    expect(
      (
        await grade(hot, [
          { x: 12, y: 11 },
          { x: 90, y: 90 },
        ])
      ).isCorrect,
    ).toBe(false);
  });

  it('applies hint costs, autoHints and negative marking', async () => {
    const hinted = q({
      type: 'Free-Text',
      points: 3,
      autoHints: true,
      check: { penalty: 1 },
      content: {
        text: 'x',
        answers: [{ answerText: 'y' }],
        hints: [
          { hintText: 'h0', cost: 1 },
          { hintText: 'h1', cost: 0.5 },
        ],
      },
    });
    const wrong = (await engine.grade(hinted, 'n')).result;
    expect(wrong).toMatchObject({ score: -1, hint: { index: 0, text: 'h0' } });
    expect((await engine.grade(hinted, 'y', { usedHints: [0] })).result.score).toBe(2);
  });

  it('never leaks answers in the public view', () => {
    const view = engine.present(
      q({
        type: 'MCQ',
        content: {
          text: 'x',
          answers: [{ answerText: 'A', isCorrect: true }, { answerText: 'B' }],
          hints: [{ hintText: 'secret', cost: 1 }],
          feedback: { correct: 'yay' },
        },
      }),
    );
    const json = JSON.stringify(view);
    expect(json).not.toMatch(/isCorrect|secret|yay/);
    expect(view.options).toEqual([
      { id: 'A', text: 'A' },
      { id: 'B', text: 'B' },
    ]);
  });

  it('reports definition issues', () => {
    expect(engine.validateQuestion(q({ type: 'Nope' }))[0].path).toBe('type');
    expect(engine.validateQuestion(q({ type: 'MCQ' })).length).toBeGreaterThan(0);
    expect(
      engine.validateQuestion(
        q({ type: 'Free-Text', check: { method: 'Regex' as any, pattern: '(' } }),
      )[0].path,
    ).toBe('check.pattern');
  });
});

describe('flow', () => {
  const choice = (id: number, ...opts: string[]) =>
    q(
      {
        type: 'MCQ',
        content: {
          text: `q${id}`,
          answers: opts.map((o) => ({ answerText: o, isCorrect: o === opts[0] })),
        },
      },
      id,
    );
  const bank = new Map<number, QuestionDefinition>([
    [12, choice(12, 'A1', 'A2', 'A3')],
    [16, choice(16, 'x', 'y')],
    [26, choice(26, 'A1', 'A2', 'A3')],
    [346, choice(346, 'x', 'y')],
    [7, q({ type: 'NPS' }, 7)],
  ]);
  const ideasFlow = [
    {
      type: 'path',
      question: 12,
      answers: {
        A1: { type: 'question', question: 16 },
        A2: {
          type: 'path',
          question: 26,
          answers: {
            A1: { type: 'question', question: 16 },
            A2: { type: 'end' },
            A3: { type: 'break' },
          },
        },
        A3: { type: 'break' },
      },
    },
    { type: 'question', question: 346 },
  ] as any;

  async function walk(flow: any, responses: unknown[]) {
    const state = createSession(compileFlow(flow));
    const asked: unknown[] = [];
    for (const r of responses) {
      asked.push(currentQuestion(state));
      await answer(engine, state, bank.get(currentQuestion(state) as number), r);
    }
    return { state, asked };
  }

  it('follows the Ideas.md path example: branch, end and break', async () => {
    expect((await walk(ideasFlow, ['A1', 'x', 'x'])).asked).toEqual([12, 16, 346]);
    const ended = await walk(ideasFlow, ['A2', 'A2']);
    expect(ended.asked).toEqual([12, 26]);
    expect(ended.state.status).toBe('completed');
    expect((await walk(ideasFlow, ['A2', 'A3', 'x'])).asked).toEqual([12, 26, 346]);
  });

  it('branches on numeric conditions, outcomes and goto labels', async () => {
    const flow = [
      {
        type: 'path',
        question: 7,
        label: 'nps',
        answers: {
          '>=9': { type: 'question', question: 16 },
          '0..6': [
            { type: 'question', question: 12 },
            { type: 'goto', gotoLabel: 'nps' },
          ],
        },
      },
      {
        type: 'path',
        question: 346,
        answers: { correct: { type: 'end' }, incorrect: { type: 'goto', gotoLabel: 'nps' } },
      },
    ] as any;
    const { asked, state } = await walk(flow, [3, 'A1', 10, 'x', 'y', 8]);
    expect(asked).toEqual([7, 12, 7, 16, 346, 7]);
    expect(state.status).toBe('active');
  });

  it('rejects broken flows with precise issues', () => {
    const { issues } = checkFlow([
      { type: 'goto', gotoLabel: 'nowhere' },
      { type: 'question', label: 'a' },
      { type: 'goto', gotoLabel: 'loop', label: 'loop' },
    ] as any);
    expect(issues.map((i) => i.message)).toEqual([
      'question is required',
      'unknown label "nowhere"',
      expect.stringContaining('goto loop'),
    ]);
  });

  it('draws pools and groups reproducibly from the seed', () => {
    const flow = [
      { type: 'pool', pool: 1, pick: 2 },
      {
        type: 'group',
        pick: 1,
        nodes: [
          { type: 'question', question: 'a' },
          { type: 'question', question: 'b' },
        ],
      },
    ] as any;
    const draw = (seed: number) =>
      compileFlow(expandFlow(flow, { rng: createRng(seed), pools: { 1: [1, 2, 3, 4, 5] } })).code;
    expect(draw(42)).toEqual(draw(42));
    expect(draw(42)).toHaveLength(3);
    expect(() => expandFlow(flow, { rng: createRng(1) })).toThrow('pool 1 not found');
  });
});

describe('session', () => {
  const doc: QmlDocument = {
    qml: '1.0',
    questionnaire: {
      name: 'Geo',
      type: 'PathBased',
      pool: [
        { type: 'statement' as any, question: 'intro' },
        { type: 'question', question: 'intro' },
        {
          type: 'path',
          question: 'capital',
          answers: { incorrect: { type: 'question', question: 'retry' } },
        },
        { type: 'question', question: 'nps' },
      ],
    },
    questions: [
      { key: 'intro', type: 'Statement', content: { text: 'Welcome' } },
      {
        key: 'capital',
        type: 'Free-Text',
        points: 2,
        autoHints: true,
        content: {
          text: 'Capital of France?',
          answers: [{ answerText: 'Paris' }],
          hints: [{ hintText: 'Eiffel', cost: 0.5 }],
        },
      },
      {
        key: 'retry',
        type: 'Yes-No',
        content: { text: 'Is Paris in France?', answers: [{ answerText: 'Yes', isCorrect: true }] },
      },
      { key: 'nps', type: 'NPS', content: { text: 'Recommend us?' } },
    ],
  };

  it('validates documents', () => {
    expect(validateDocument(engine, doc).map((i) => i.path)).toEqual([
      'questionnaire.pool[0].type',
    ]);
    doc.questionnaire.pool.shift();
    expect(validateDocument(engine, doc)).toEqual([]);
  });

  it('runs step by step with server-tracked autoHints and scoring', async () => {
    const { program, question } = prepareDocument(doc);
    const state = createSession(program);
    const cur = () => question(currentQuestion(state));
    await answer(engine, state, cur(), null);
    const first = await answer(engine, state, cur(), 'Lyon');
    expect(first).toMatchObject({ retry: true, result: { hint: { text: 'Eiffel' } } });
    await expect(answer(engine, state, cur(), 'Paris', { step: 0 })).rejects.toMatchObject({
      code: 'STEP_MISMATCH',
    });
    const second = await answer(engine, state, cur(), 'Paris', { step: 1 });
    expect(second.result).toMatchObject({ outcome: 'correct', score: 1.5, hintCost: 0.5 });
    expect(currentQuestion(state)).toBe('nps');
    await answer(engine, state, cur(), 9);
    expect(state).toMatchObject({ status: 'completed', totalScore: 1.5, maxScore: 2 });
    expect(passed(state, { passPercentage: 75 })).toBe(true);
  });

  it('charges hints revealed on request', async () => {
    const { program, question } = prepareDocument(doc);
    const state = createSession(program);
    await answer(engine, state, question('intro'), null);
    expect(revealHint(engine, state, question('capital'))).toMatchObject({ index: 0, cost: 0.5 });
    expect(() => revealHint(engine, state, question('capital'))).toThrow('No more hints');
    expect((await answer(engine, state, question('capital'), 'Paris')).result.score).toBe(1.5);
  });

  it('times out slow answers and expires sessions', async () => {
    const { program, question } = prepareDocument(doc);
    const t0 = new Date('2026-01-01T00:00:00Z');
    const state = createSession(program, { now: t0, timeLimit: 60 });
    await answer(engine, state, question('intro'), null, { now: t0 });
    const slow = { ...question('capital'), timeLimit: 5 };
    const late = await answer(engine, state, slow, 'Paris', {
      now: new Date(t0.getTime() + 30_000),
    });
    expect(late.result.outcome).toBe('timeout');
    expect(currentQuestion(state)).toBe('retry');
    expect(expire(state, new Date(t0.getTime() + 61_000))).toBe(true);
    await expect(answer(engine, state, question('retry'), 'Yes')).rejects.toMatchObject({
      code: 'SESSION_CLOSED',
    });
  });

  it('replays batch submissions along the path and skips gaps', async () => {
    const { program, question } = prepareDocument(doc);
    const state = createSession(program);
    const steps = await submitAll(engine, state, question, [
      { questionId: 'capital', userAnswer: 'Rome' },
      { questionId: 'nps', userAnswer: 3 },
    ]);
    expect(steps.map((s) => [s.questionId, s.result.outcome])).toEqual([
      ['intro', 'skipped'],
      ['capital', 'incorrect'],
      ['retry', 'skipped'],
      ['nps', 'recorded'],
    ]);
    expect(state).toMatchObject({ status: 'completed', totalScore: 0, maxScore: 3 });
  });
});
