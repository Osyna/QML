import autocannon from 'autocannon';
import { spawn } from 'child_process';
import { createServer } from 'http';
import { setTimeout as sleep } from 'timers/promises';

const port = Number(process.env.LOAD_PORT ?? 31337);
const base = `http://127.0.0.1:${port}`;
const duration = Number(process.env.LOAD_DURATION ?? 10);
const concurrency = Number(process.env.LOAD_CONNECTIONS ?? 10);
const received = new Map<string, number>();
let failing = true;
const receiver = createServer((req, res) => {
  req.resume();
  req.on('end', () => {
    if (failing) return res.writeHead(500).end();
    const id = String(req.headers['x-qml-delivery']);
    received.set(id, (received.get(id) ?? 0) + 1);
    res.writeHead(204).end();
  });
});

async function request(path: string, method = 'GET', body?: unknown, token?: string) {
  const res = await fetch(base + path, {
    method,
    headers: {
      'content-type': 'application/json',
      'x-api-key': 'load-test-root',
      ...(token ? { 'x-session-token': token } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`);
  return res.json();
}

async function main() {
  await new Promise<void>((resolve) => receiver.listen(0, '127.0.0.1', resolve));
  const address = receiver.address();
  if (!address || typeof address === 'string') throw new Error('No receiver port');
  const app = spawn(process.execPath, ['dist/main.js'], {
    env: {
      ...process.env,
      PORT: String(port),
      API_KEY: 'load-test-root',
      WEBHOOK_URL: `http://127.0.0.1:${address.port}`,
      WEBHOOK_SECRET: 'load-test-webhook-secret',
      RATE_LIMIT: '1000000',
      SESSION_RATE_LIMIT: '1000000',
      DB_SYNCHRONIZE: 'true',
      DB_MIGRATIONS_RUN: 'false',
    },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  try {
    let ready = false;
    for (let i = 0; i < 100; i++) {
      try {
        if ((await fetch(`${base}/health`)).ok) {
          ready = true;
          break;
        }
      } catch {}
      await sleep(100);
    }
    if (!ready) throw new Error('App did not start');
    const q = await request('/questions', 'POST', {
      type: 'MCQ',
      content: {
        text: 'Pick A',
        answers: [
          { id: 'a', answerText: 'A', isCorrect: true },
          { id: 'b', answerText: 'B' },
        ],
      },
    });
    const questionnaire = await request('/questionnaires', 'POST', {
      name: 'Load',
      type: 'Questionnaire',
      pool: [{ type: 'question', question: q.id }],
    });
    const latency: Record<string, number[]> = { start: [], answer: [], results: [] };
    const errors: Record<string, number> = { start: 0, answer: 0, results: 0 };
    let completed = 0;
    const until = Date.now() + duration * 1000;
    async function timed(route: string, fn: () => Promise<any>) {
      const start = performance.now();
      try {
        return await fn();
      } catch (e) {
        errors[route]++;
        throw e;
      } finally {
        latency[route].push(performance.now() - start);
      }
    }
    await Promise.all(
      Array.from({ length: concurrency }, async () => {
        while (Date.now() < until) {
          try {
            const s = await timed('start', () =>
              request('/sessions', 'POST', { questionnaireId: questionnaire.id }),
            );
            await timed('answer', () =>
              request(
                `/sessions/${s.id}/answer`,
                'POST',
                { userAnswer: 'a', step: s.step, attempt: s.attempt },
                s.token,
              ),
            );
            completed++;
            await timed('results', () =>
              request(`/sessions/${s.id}/results`, 'GET', undefined, s.token),
            );
          } catch {
            /* counted per route */
          }
        }
      }),
    );
    failing = false;
    const deadline = Date.now() + 120_000;
    while (received.size < completed && Date.now() < deadline) await sleep(500);
    for (const [route, values] of Object.entries(latency)) {
      values.sort((a, b) => a - b);
      const p = (n: number) =>
        values.length
          ? values[Math.min(values.length - 1, Math.floor(values.length * n))].toFixed(2)
          : 'n/a';
      console.log(
        `${route}: n=${values.length} p50=${p(0.5)}ms p95=${p(0.95)}ms p99=${p(0.99)}ms errors=${errors[route]} rate=${values.length ? ((100 * errors[route]) / values.length).toFixed(2) : 0}%`,
      );
    }
    console.log(
      `completed=${completed} delivered=${received.size} duplicates=${[...received.values()].filter((n) => n !== 1).length}`,
    );
    if (received.size !== completed || [...received.values()].some((n) => n !== 1))
      throw new Error('Webhook recovery delivery mismatch');
    const probe = await autocannon({
      url: `${base}/health`,
      connections: concurrency,
      duration: 1,
    });
    console.log(`health autocannon p99=${probe.latency.p99}ms requests=${probe.requests.total}`);
  } finally {
    app.kill('SIGTERM');
    receiver.close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
