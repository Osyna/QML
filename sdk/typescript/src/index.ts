import type { paths, components } from './schema';

export type ApiPaths = paths;
type Schemas = components['schemas'];
type Start = Schemas['StartSessionDto'];
type SessionAnswer = Omit<Schemas['SessionAnswerDto'], 'userAnswer'> & { userAnswer?: unknown };
type SessionDraft = Omit<Schemas['SessionDraftDto'], 'userAnswer'> & { userAnswer?: unknown };
type Batch = Omit<Schemas['BatchSubmitAnswersDto'], 'answers'> & {
  answers: (Omit<Schemas['AnswerSubmission'], 'userAnswer'> & { userAnswer?: unknown })[];
};
type Question = Schemas['CreateQuestionDto'];
type QuestionUpdate = Schemas['UpdateQuestionDto'];
type Questionnaire = Schemas['CreateQuestionnaireDto'];
type QuestionnaireUpdate = Schemas['UpdateQuestionnaireDto'];
type Review = Schemas['ReviewAnswerDto'];
export type Session = { id: number; status: string; [key: string]: unknown };
export class QmlApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public issues?: unknown,
  ) {
    super(message);
    this.name = 'QmlApiError';
  }
}

export function createQmlClient(options: {
  baseUrl: string;
  apiKey?: string;
  fetch?: typeof fetch;
}) {
  const fetcher = options.fetch ?? globalThis.fetch;
  const base = options.baseUrl.replace(/\/$/, '');
  async function request<T = unknown>(
    path: string,
    method = 'GET',
    body?: unknown,
    token?: string,
    key?: string,
  ): Promise<T> {
    const headers: Record<string, string> = {};
    if (options.apiKey) headers['x-api-key'] = options.apiKey;
    if (token) headers['x-session-token'] = token;
    if (key) headers['Idempotency-Key'] = key;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const response = await fetcher(base + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    let data: any;
    try {
      data = text ? JSON.parse(text) : undefined;
    } catch {
      data = text;
    }
    if (!response.ok)
      throw new QmlApiError(
        response.status,
        data?.code ?? 'HTTP_ERROR',
        data?.message ?? response.statusText,
        data?.issues,
      );
    return data as T;
  }
  const query = (params?: Record<string, string | number | boolean | undefined>) => {
    const values = new URLSearchParams();
    for (const [key, value] of Object.entries(params ?? {}))
      if (value !== undefined) values.set(key, String(value));
    const result = values.toString();
    return result ? `?${result}` : '';
  };
  const id = (value: string | number) => encodeURIComponent(value);
  return {
    questions: {
      list: (params?: Record<string, string | number | boolean | undefined>) =>
        request('/questions' + query(params)),
      get: (questionId: number) => request(`/questions/${id(questionId)}`),
      create: (body: Question) => request('/questions', 'POST', body),
      update: (questionId: number, body: QuestionUpdate) =>
        request(`/questions/${id(questionId)}`, 'PATCH', body),
      delete: (questionId: number) => request(`/questions/${id(questionId)}`, 'DELETE'),
    },
    questionnaires: {
      list: (params?: Record<string, string | number | boolean | undefined>) =>
        request('/questionnaires' + query(params)),
      get: (questionnaireId: number) => request(`/questionnaires/${id(questionnaireId)}`),
      create: (body: Questionnaire) => request('/questionnaires', 'POST', body),
      update: (questionnaireId: number, body: QuestionnaireUpdate) =>
        request(`/questionnaires/${id(questionnaireId)}`, 'PATCH', body),
      delete: (questionnaireId: number) =>
        request(`/questionnaires/${id(questionnaireId)}`, 'DELETE'),
      import: (body: unknown) => request('/questionnaires/import', 'POST', body),
      export: (questionnaireId: number) => request(`/questionnaires/${id(questionnaireId)}/export`),
      publish: (questionnaireId: number) =>
        request(`/questionnaires/${id(questionnaireId)}/publish`, 'POST'),
    },
    sessions: {
      start: (body: Start, idempotencyKey: string = crypto.randomUUID()) =>
        request<Session & { token: string }>('/sessions', 'POST', body, undefined, idempotencyKey),
      get: (sessionId: number, token: string) =>
        request<Session>(`/sessions/${id(sessionId)}`, 'GET', undefined, token),
      answer: (sessionId: number, token: string, body: SessionAnswer) =>
        request(`/sessions/${id(sessionId)}/answer`, 'POST', body, token),
      hint: (sessionId: number, token: string) =>
        request(`/sessions/${id(sessionId)}/hint`, 'POST', undefined, token),
      draft: (sessionId: number, token: string, body: SessionDraft) =>
        request(`/sessions/${id(sessionId)}/draft`, 'PUT', body, token),
      submit: (
        sessionId: number,
        token: string,
        body: Batch,
        idempotencyKey: string = crypto.randomUUID(),
      ) => request(`/sessions/${id(sessionId)}/submit`, 'POST', body, token, idempotencyKey),
      results: (sessionId: number, token: string) =>
        request(`/sessions/${id(sessionId)}/results`, 'GET', undefined, token),
    },
    answers: {
      reviewQueue: (params?: Record<string, string | number | boolean | undefined>) =>
        request('/answers' + query({ ...params, outcome: 'pending' })),
      review: (answerId: number, body: Review) =>
        request(`/answers/${id(answerId)}/review`, 'PATCH', body),
    },
  };
}
