import { CodeRunner } from '../core';

/**
 * Runs `Code` questions on a Judge0-compatible sandbox (self-hosted Judge0 CE or a hosted
 * instance). Code never runs inside the API process.
 */
export class Judge0Runner implements CodeRunner {
  private languages?: Promise<{ id: number; name: string }[]>;

  constructor(
    private readonly baseUrl: string,
    private readonly token?: string,
    private readonly timeoutMs = 20_000,
  ) {}

  private request(path: string, init: RequestInit = {}) {
    return fetch(`${this.baseUrl.replace(/\/$/, '')}${path}`, {
      ...init,
      headers: {
        'content-type': 'application/json',
        ...(this.token && { 'x-auth-token': this.token }),
      },
      signal: AbortSignal.timeout(this.timeoutMs),
    }).then(async (res) => {
      if (!res.ok) throw new Error(`Code runner HTTP ${res.status}`);
      return res.json();
    });
  }

  /** "python" matches "Python (3.8.1)"; numeric ids pass through. */
  private async languageId(language: string): Promise<number> {
    if (/^\d+$/.test(language)) return Number(language);
    this.languages ??= this.request('/languages').catch((e) => {
      this.languages = undefined;
      throw e;
    });
    const wanted = language.toLowerCase();
    const match = (await this.languages).find((l) => l.name.toLowerCase().startsWith(wanted));
    if (!match) throw new Error(`Code runner does not support ${language}`);
    return match.id;
  }

  async run(request: Parameters<CodeRunner['run']>[0]): ReturnType<CodeRunner['run']> {
    const language_id = await this.languageId(request.language);
    const results = await Promise.all(
      request.tests.map(async (test) => {
        const r = await this.request('/submissions?base64_encoded=false&wait=true', {
          method: 'POST',
          body: JSON.stringify({
            language_id,
            source_code: request.source,
            stdin: test.input,
            expected_output: test.output,
          }),
        });
        return {
          passed: r.status?.id === 3, // Accepted
          output: r.stdout ?? undefined,
          error:
            r.status?.id === 3
              ? undefined
              : (r.stderr ?? r.compile_output ?? r.status?.description),
        };
      }),
    );
    return { results };
  }
}
