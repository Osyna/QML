import { createQmlClient, QmlApiError } from '../sdk/typescript/src';

describe('QML client', () => {
  it('sends the session token and idempotency key and reports API errors', async () => {
    const calls: RequestInit[] = [];
    const fetcher: typeof fetch = async (_url, init) => {
      calls.push(init!);
      if (calls.length === 1)
        return new Response(JSON.stringify({ id: 1, token: 'secret', status: 'active' }), {
          status: 201,
        });
      return new Response(
        JSON.stringify({ code: 'INVALID_RESPONSE', message: 'Bad answer', issues: ['bad'] }),
        { status: 400 },
      );
    };
    const client = createQmlClient({ baseUrl: 'https://example.test', fetch: fetcher });
    const session = await client.sessions.start({ questionnaireId: 1 }, 'start-key');
    expect((calls[0].headers as Record<string, string>)['Idempotency-Key']).toBe('start-key');
    await expect(
      client.sessions.answer(session.id, session.token, { userAnswer: 'wrong' }),
    ).rejects.toMatchObject<QmlApiError>({
      status: 400,
      code: 'INVALID_RESPONSE',
      message: 'Bad answer',
      issues: ['bad'],
      name: 'QmlApiError',
    });
    expect((calls[1].headers as Record<string, string>)['x-session-token']).toBe('secret');
  });
});
