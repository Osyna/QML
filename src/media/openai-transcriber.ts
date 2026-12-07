import { OpenAiOptions } from '../integrations/openai-evaluator';
import { MediaService } from './media.service';

export class OpenAiTranscriber {
  private failures = 0;
  private openUntil = 0;

  constructor(
    private readonly media: MediaService,
    private readonly options: OpenAiOptions & { maxBytes?: number },
  ) {}

  async transcribe(input: { url: string; mimeType?: string }): Promise<string> {
    if (Date.now() < this.openUntil) throw new Error('AI provider circuit is open');
    try {
      const object = await this.media.ownUrl(input.url);
      if (!object) throw new Error('External media cannot be transcribed');
      const stream = await this.media.read(object);
      const mime = object.mimeType;
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of stream) {
        const data = Buffer.from(chunk);
        size += data.length;
        if (size > (this.options.maxBytes ?? 50 * 1024 * 1024)) {
          stream.destroy();
          throw new Error('Media too large');
        }
        chunks.push(data);
      }
      const form = new FormData();
      form.append('model', this.options.model || process.env.AI_TRANSCRIBE_MODEL || 'whisper-1');
      form.append('file', new Blob([Buffer.concat(chunks)], { type: mime }), 'audio');
      const response = await fetch(
        `${(this.options.baseUrl || 'https://api.openai.com/v1').replace(/\/$/, '')}/audio/transcriptions`,
        {
          method: 'POST',
          headers: { authorization: `Bearer ${this.options.apiKey}` },
          body: form,
          signal: AbortSignal.timeout(this.options.timeoutMs ?? 15000),
        },
      );
      if (!response.ok) throw new Error(`AI provider HTTP ${response.status}`);
      const result = (await response.json()) as { text?: unknown };
      if (typeof result.text !== 'string') throw new Error('Invalid transcription response');
      this.failures = 0;
      return result.text;
    } catch (error) {
      if (++this.failures >= (this.options.breakerThreshold ?? 5)) {
        this.failures = 0;
        this.openUntil = Date.now() + (this.options.breakerCooldownMs ?? 30000);
      }
      throw error;
    }
  }
}
