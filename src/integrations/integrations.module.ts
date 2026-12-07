import { Global, Module, OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CodeRunner, QmlEngine } from '../core';
import { WasmCodeRunner } from '../sandbox/wasm-runner';
import { MediaService } from '../media/media.service';
import { OpenAiTranscriber } from '../media/openai-transcriber';
import { gradeDuration } from '../common/metrics';
import { Judge0Runner } from './judge0-runner';
import { OpenAiClient, OpenAiEvaluator } from './openai-evaluator';
import { OutboxEvent } from './outbox/outbox-event.entity';
import { OutboxController } from './outbox/outbox.controller';
import { OutboxService } from './outbox/outbox.service';
import { WebhookService } from './webhook.service';

/** Engine that records grading latency per type and outcome. */
class MeteredEngine extends QmlEngine {
  async grade(...args: Parameters<QmlEngine['grade']>) {
    const end = gradeDuration.startTimer({ type: String(args[0]?.type) });
    const graded = await super.grade(...args);
    end({ outcome: graded.result.outcome });
    return graded;
  }
}

/** Local sandbox whose interpreter processes stop with the app. */
class ManagedWasmRunner extends WasmCodeRunner implements OnApplicationShutdown {
  onApplicationShutdown() {
    return this.close();
  }
}

/** Wires the framework-agnostic engine and outbound integrations into Nest. */
@Global()
@Module({
  imports: [TypeOrmModule.forFeature([OutboxEvent])],
  controllers: [OutboxController],
  providers: [
    {
      provide: OpenAiClient,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const apiKey = config.get<string>('AI_API_KEY');
        return apiKey
          ? new OpenAiClient({
              apiKey,
              baseUrl: config.get('AI_BASE_URL'),
              model: config.get('AI_MODEL'),
              timeoutMs: Number(config.get('AI_TIMEOUT_MS', 15000)),
            })
          : null;
      },
    },
    {
      provide: ManagedWasmRunner,
      inject: [ConfigService],
      // Opt-in only: OS-level isolation (bwrap + rlimits + Node permissions) on Linux.
      useFactory: (config: ConfigService) =>
        config.get('CODE_SANDBOX') === 'local'
          ? new ManagedWasmRunner({
              timeoutMs: Number(config.get('CODE_TIMEOUT_MS', 5000)),
              memoryMb: Number(config.get('CODE_MEMORY_MB', 256)),
            })
          : null,
    },
    {
      provide: QmlEngine,
      inject: [ConfigService, OpenAiClient, ManagedWasmRunner, MediaService],
      useFactory: (
        config: ConfigService,
        ai: OpenAiClient | null,
        local: CodeRunner | null,
        media: MediaService,
      ) => {
        const runner = config.get<string>('CODE_RUNNER_URL');
        const apiKey = config.get<string>('AI_API_KEY');
        return new MeteredEngine({
          evaluator: ai ? new OpenAiEvaluator(ai) : undefined,
          transcriber: apiKey
            ? new OpenAiTranscriber(media, {
                apiKey,
                baseUrl: config.get('AI_BASE_URL'),
                model: config.get('AI_TRANSCRIBE_MODEL', 'whisper-1'),
                timeoutMs: Number(config.get('AI_TIMEOUT_MS', 15000)),
                maxBytes: Number(config.get('MEDIA_MAX_BYTES', 50 * 1024 * 1024)),
              })
            : undefined,
          codeRunner: runner
            ? new Judge0Runner(runner, config.get('CODE_RUNNER_TOKEN'))
            : (local ?? undefined),
        });
      },
    },
    OutboxService,
    WebhookService,
  ],
  exports: [QmlEngine, OpenAiClient, OutboxService],
})
export class IntegrationsModule {}
