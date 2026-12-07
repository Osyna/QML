import * as fc from 'fast-check';
import {
  answer,
  compileExpression,
  compileFlow,
  createRng,
  createSession,
  currentQuestion,
  expandFlow,
  MAX_STEPS,
  QmlEngine,
  QmlError,
  QuestionDefinition,
} from './index';

describe('flow properties', () => {
  it('terminates, is reproducible and respects score bounds', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer(),
        fc.array(fc.boolean(), { minLength: 1, maxLength: 8 }),
        fc.array(fc.integer({ min: 3, max: 30 }), { minLength: 2, maxLength: 6 }),
        async (seed, responses, ids) => {
          const flow = [
            { type: 'set' as const, set: { enabled: 'true' } },
            {
              type: 'if' as const,
              when: 'enabled',
              then: {
                type: 'group' as const,
                pick: 2,
                nodes: [
                  {
                    type: 'path' as const,
                    question: 1,
                    answers: { correct: { type: 'question' as const, question: 2 } },
                  },
                  ...ids.map((question) => ({ type: 'question' as const, question })),
                ],
              },
            },
          ];
          const program = compileFlow(expandFlow(flow, { rng: createRng(seed) }));
          expect(program).toEqual(compileFlow(expandFlow(flow, { rng: createRng(seed) })));
          const engine = new QmlEngine();
          const state = createSession(program);
          let i = 0;
          while (currentQuestion(state) !== undefined && i < MAX_STEPS) {
            const q: QuestionDefinition = {
              id: currentQuestion(state),
              type: 'Yes-No',
              content: {
                text: 'Question',
                answers: [
                  { answerText: 'yes', isCorrect: true },
                  { answerText: 'no', isCorrect: false },
                ],
              },
            };
            await answer(engine, state, q, responses[i % responses.length] ? 'yes' : 'no', {
              noRetry: true,
            });
            i++;
          }
          expect(state.status).toBe('completed');
          expect(state.totalScore).toBeGreaterThanOrEqual(0);
          expect(state.totalScore).toBeLessThanOrEqual(state.maxScore);
        },
      ),
      { numRuns: 30 },
    );
  });

  it('terminates IRT flows for arbitrary response sequences', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.boolean(), { minLength: 1, maxLength: 12 }),
        fc.integer({ min: 1, max: 12 }),
        async (responses, pick) => {
          const ids = Array.from({ length: 8 }, (_, i) => i + 1);
          const program = compileFlow(
            expandFlow([{ type: 'adaptive', pool: 1, pick, model: 'irt' }], {
              rng: createRng(1),
              pools: { 1: ids },
            }),
          );
          const state = createSession(program);
          const engine = new QmlEngine();
          let count = 0;
          while (currentQuestion(state) !== undefined && count <= ids.length) {
            const q: QuestionDefinition = {
              id: currentQuestion(state),
              type: 'Yes-No',
              content: {
                text: 'Question',
                answers: [
                  { answerText: 'yes', isCorrect: true },
                  { answerText: 'no', isCorrect: false },
                ],
              },
            };
            await answer(engine, state, q, responses[count % responses.length] ? 'yes' : 'no');
            count++;
          }
          expect(state.status).toBe('completed');
          expect(count).toBeLessThanOrEqual(Math.min(pick, ids.length));
        },
      ),
      { numRuns: 30 },
    );
  });

  it('bounds retry loops even when every response is wrong', async () => {
    const program = compileFlow([
      {
        type: 'path',
        label: 'retry',
        question: 1,
        answers: { incorrect: { type: 'goto', gotoLabel: 'retry' } },
      },
    ]);
    const state = createSession(program);
    const engine = new QmlEngine();
    const q: QuestionDefinition = {
      id: 1,
      type: 'Yes-No',
      content: {
        text: 'Question',
        answers: [
          { answerText: 'yes', isCorrect: true },
          { answerText: 'no', isCorrect: false },
        ],
      },
    };
    while (currentQuestion(state) !== undefined) await answer(engine, state, q, 'no');
    expect(state.steps).toHaveLength(MAX_STEPS);
    expect(state.status).toBe('completed');
  });

  it('only throws QmlError for arbitrary expressions', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 100 }), (source) => {
        try {
          compileExpression(source)({});
        } catch (error) {
          expect(error).toBeInstanceOf(QmlError);
        }
      }),
    );
  });
});
