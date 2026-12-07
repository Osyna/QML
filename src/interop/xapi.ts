import { Injectable, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'crypto';
import { OutboxEvent } from '../integrations/outbox/outbox-event.entity';
import { OutboxService, OutboxTarget, QmlEvent } from '../integrations/outbox/outbox.service';
import { check } from './lti';

function uuid(value: string) {
  const bytes = createHash('sha1').update(value).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 15) | 0x50;
  bytes[8] = (bytes[8] & 63) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
@Injectable()
export class XapiService implements OnModuleInit, OutboxTarget {
  readonly name = 'xapi';
  constructor(
    private readonly config: ConfigService,
    private readonly outbox: OutboxService,
  ) {}
  onModuleInit() {
    this.outbox.register(this);
  }
  accepts(event: QmlEvent) {
    return event === 'session.completed' && !!this.config.get('XAPI_ENDPOINT');
  }
  async deliver(row: OutboxEvent) {
    const data = row.payload.data as any;
    const base = (
      this.config.get<string>('PUBLIC_URL') || `http://localhost:${this.config.get('PORT') || 3000}`
    ).replace(/\/$/, '');
    const actor = {
      objectType: 'Agent',
      account: { homePage: base, name: data.userId || `session:${data.sessionId}` },
    };
    const context = { registration: uuid(`session:${data.sessionId}`) };
    const statements: any[] = [];
    const add = (verb: string, object: object, result?: object) =>
      statements.push({
        id: uuid(`${row.delivery}:${statements.length}`),
        actor,
        verb: { id: `http://adlnet.gov/expapi/verbs/${verb}` },
        object,
        context,
        ...(result ? { result } : {}),
      });
    for (const answer of data.results || []) {
      const grade = answer.validationResult;
      add(
        'answered',
        {
          objectType: 'Activity',
          id: `${base}/questions/${encodeURIComponent(answer.questionId)}`,
          definition: { type: 'http://adlnet.gov/expapi/activities/cmi.interaction' },
        },
        {
          score: {
            raw: grade.score,
            max: grade.maxScore,
            scaled: grade.maxScore ? grade.score / grade.maxScore : 0,
          },
          success: grade.isCorrect,
          response:
            typeof answer.userAnswer === 'string'
              ? answer.userAnswer
              : JSON.stringify(answer.userAnswer),
        },
      );
    }
    const activity = {
      objectType: 'Activity',
      id: `${base}/questionnaires/${encodeURIComponent(data.questionnaireId)}`,
    };
    add('completed', activity, { completion: true });
    if (data.passed != null)
      add(data.passed ? 'passed' : 'failed', activity, { success: data.passed });
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      'X-Experience-API-Version': '1.0.3',
    };
    const auth = this.config.get<string>('XAPI_AUTH');
    if (auth) headers.authorization = auth;
    const endpoint = this.config.get<string>('XAPI_ENDPOINT');
    await check(
      await fetch(`${endpoint.replace(/\/$/, '')}/statements`, {
        method: 'POST',
        headers,
        body: JSON.stringify(statements),
      }),
    );
  }
}
