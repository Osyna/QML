import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  Injectable,
  NotFoundException,
  OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'crypto';
import { createReadStream, createWriteStream } from 'fs';
import { mkdir, rename, rm } from 'fs/promises';
import { join } from 'path';
import { Readable, Transform } from 'stream';
import { pipeline } from 'stream/promises';
import { EntityManager, LessThan, Repository } from 'typeorm';
import { QuestionnaireSession } from '../answer/entities/questionnaire-session.entity';
import { isStaff } from '../common/api-key.guard';
import { adoptTenant, currentTenant } from '../common/request-context';
import { Question } from '../question/entities/question.entity';
import { MediaObject } from './media.entity';
import { QmlError } from '../core';
import { Logger } from '@nestjs/common';

@Injectable()
export class MediaService implements OnModuleDestroy {
  private readonly max: number;
  private readonly directory: string;
  private readonly secret: string;
  private readonly base: string;
  private readonly bucket?: string;
  private readonly s3?: S3Client;
  private readonly timer: NodeJS.Timeout;

  constructor(
    @InjectRepository(MediaObject) private readonly objects: Repository<MediaObject>,
    @InjectRepository(QuestionnaireSession)
    private readonly sessions: Repository<QuestionnaireSession>,
    @InjectRepository(Question) private readonly questions: Repository<Question>,
    config: ConfigService,
  ) {
    this.max = Number(config.get('MEDIA_MAX_BYTES') || 50 * 1024 * 1024);
    this.directory = config.get('MEDIA_DIR') || './media';
    this.secret =
      config.get('MEDIA_SIGNING_SECRET') ||
      config.get('API_KEY') ||
      randomBytes(32).toString('hex');
    this.base = (
      config.get<string>('PUBLIC_URL') || `http://localhost:${config.get('PORT') || 3000}`
    ).replace(/\/$/, '');
    if (config.get('MEDIA_DRIVER') === 's3') {
      this.bucket = config.get<string>('S3_BUCKET');
      if (!this.bucket) throw new Error('S3_BUCKET is required');
      const accessKeyId = config.get<string>('S3_ACCESS_KEY_ID');
      const secretAccessKey = config.get<string>('S3_SECRET_ACCESS_KEY');
      this.s3 = new S3Client({
        region: config.get('S3_REGION') || 'us-east-1',
        endpoint: config.get('S3_ENDPOINT') || undefined,
        forcePathStyle: config.get('S3_FORCE_PATH_STYLE') === 'true',
        requestChecksumCalculation: 'WHEN_REQUIRED',
        ...(accessKeyId && secretAccessKey
          ? { credentials: { accessKeyId, secretAccessKey } }
          : {}),
      });
    }
    this.timer = setInterval(() => void this.cleanup().catch(() => undefined), 60 * 60 * 1000);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
    this.s3?.destroy();
  }

  private async authorize(sessionId: number, token?: string): Promise<QuestionnaireSession> {
    const session = await this.sessions
      .createQueryBuilder('s')
      .addSelect('s.tokenHash')
      .where('s.id = :id', { id: sessionId })
      .getOne();
    if (!session || !adoptTenant(session.tenantId)) throw new NotFoundException();
    const actual = Buffer.from(
      createHash('sha256')
        .update(token || '')
        .digest('hex'),
    );
    const expected = Buffer.from(session.tokenHash);
    if (
      !isStaff() &&
      (!token || actual.length !== expected.length || !timingSafeEqual(actual, expected))
    )
      throw new ForbiddenException();
    return session;
  }

  async create(
    input: {
      sessionId?: number;
      questionId?: number;
      fileName: string;
      mimeType: string;
      size: number;
    },
    token?: string,
  ) {
    if (!input.sessionId && !isStaff()) throw new ForbiddenException();
    const session = input.sessionId ? await this.authorize(input.sessionId, token) : undefined;
    if (!Number.isSafeInteger(input.size) || input.size < 1)
      throw new BadRequestException('Invalid size');
    if (input.size > this.max) throw new HttpException('File too large', 413);
    const mime = input.mimeType.toLowerCase();
    if (
      !/^[\w.+-]+\/[\w.+-]+$/.test(mime) ||
      mime === 'application/x-www-form-urlencoded' ||
      /(?:javascript|ecmascript|x-executable|x-msdownload|x-sh|x-elf|x-dosexec|x-mach-binary|x-bat|x-powershell|svg\+xml|html|xhtml\+xml)/i.test(
        mime,
      ) ||
      /\.(?:exe|com|bat|cmd|sh|ps1|js|mjs|cjs|html?|svg|msi|dll|elf)$/i.test(input.fileName)
    )
      throw new HttpException('Unsupported media type', 415);
    if (input.questionId) {
      const question = await this.questions.findOneBy({
        id: input.questionId,
        tenantId: currentTenant(),
      });
      if (!question) throw new NotFoundException();
      const accept = (question.content as unknown as { accept?: string | string[] }).accept;
      if (accept) {
        const allowed = (Array.isArray(accept) ? accept : accept.split(',')).map((v) =>
          v.trim().toLowerCase(),
        );
        if (
          !allowed.some(
            (v) =>
              v === mime ||
              (v.endsWith('/*') && mime.startsWith(v.slice(0, -1))) ||
              (v.startsWith('.') && input.fileName.toLowerCase().endsWith(v)),
          )
        )
          throw new HttpException('Unsupported media type', 415);
      }
    }
    const object = await this.objects.save(
      this.objects.create({
        tenantId: currentTenant(),
        sessionId: session?.id,
        userId: session?.userId,
        key: randomBytes(24).toString('hex'),
        mimeType: mime,
        size: input.size,
        status: 'pending',
      }),
    );
    let uploadUrl: string;
    if (this.s3) {
      uploadUrl = await getSignedUrl(
        this.s3,
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: object.key,
          ContentType: mime,
          ContentLength: object.size,
        }),
        { expiresIn: 300 },
      );
    } else {
      const expires = Math.floor(Date.now() / 1000) + 900;
      uploadUrl = `${this.base}/media/local/${object.id}?expires=${expires}&signature=${this.signature(object, expires)}`;
    }
    return {
      id: object.id,
      uploadUrl,
      method: 'PUT',
      headers: { 'content-type': mime },
      url: `${this.base}/media/${object.id}`,
    };
  }

  private signature(object: MediaObject, expires: number): string {
    return createHmac('sha256', this.secret)
      .update(`${object.id}:${object.key}:${expires}`)
      .digest('hex');
  }

  async upload(
    id: number,
    expires: string,
    signature: string,
    mime: string | undefined,
    stream: Readable,
  ): Promise<void> {
    const object = await this.objects.findOneBy({ id });
    const expiry = Number(expires);
    if (
      !object ||
      this.s3 ||
      object.status !== 'pending' ||
      !Number.isSafeInteger(expiry) ||
      expiry < Date.now() / 1000
    )
      throw new ForbiddenException();
    const expected = Buffer.from(this.signature(object, expiry));
    const given = Buffer.from(signature || '');
    if (given.length !== expected.length || !timingSafeEqual(given, expected))
      throw new ForbiddenException();
    if (mime !== object.mimeType) throw new HttpException('Unsupported media type', 415);
    await mkdir(this.directory, { recursive: true });
    const temporary = join(this.directory, `${object.key}.${randomBytes(8).toString('hex')}`);
    let size = 0;
    const limit = new Transform({
      transform: (chunk: Buffer, _encoding, callback) => {
        size += chunk.length;
        callback(
          size > object.size || size > this.max ? new HttpException('File too large', 413) : null,
          chunk,
        );
      },
    });
    try {
      stream.pipe(limit);
      try {
        await pipeline(limit, createWriteStream(temporary, { flags: 'wx' }));
      } catch (error) {
        stream.unpipe(limit);
        stream.resume();
        throw error;
      }
      if (size !== object.size) throw new BadRequestException('File size does not match');
      await rename(temporary, join(this.directory, object.key));
      await this.objects.update({ id: object.id, status: 'pending' }, { status: 'uploaded' });
    } finally {
      await rm(temporary, { force: true });
    }
  }

  private async authorizedObject(id: number, token?: string): Promise<MediaObject> {
    const object = await this.objects.findOneBy({ id });
    if (!object || object.status === 'deleting' || !adoptTenant(object.tenantId))
      throw new NotFoundException();
    if (object.sessionId) await this.authorize(object.sessionId, token);
    else if (!isStaff()) throw new ForbiddenException();
    return object;
  }

  async complete(id: number, token?: string): Promise<void> {
    const object = await this.authorizedObject(id, token);
    if (!this.s3 || object.status !== 'pending') {
      await this.ensureUploaded(object);
      return;
    }
    const head = await this.s3.send(
      new HeadObjectCommand({ Bucket: this.bucket, Key: object.key }),
    );
    if (head.ContentLength !== object.size || head.ContentLength > this.max) {
      await this.remove(object);
      throw new HttpException('File size does not match', 413);
    }
    if (head.ContentType !== object.mimeType || !head.ETag) {
      await this.remove(object);
      throw new HttpException('Unsupported media type', 415);
    }
    await this.objects.update(
      { id: object.id, status: 'pending' },
      { status: 'uploaded', etag: head.ETag },
    );
  }

  async get(id: number, token?: string): Promise<MediaObject> {
    const object = await this.authorizedObject(id, token);
    await this.ensureUploaded(object);
    return object;
  }

  private async ensureUploaded(object: MediaObject): Promise<void> {
    if (object.status === 'tampered') throw new HttpException('Media was modified', 409);
    if (object.status !== 'uploaded') throw new NotFoundException();
    if (!this.s3) return;
    const head = await this.s3.send(
      new HeadObjectCommand({ Bucket: this.bucket, Key: object.key }),
    );
    if (!object.etag || head.ETag !== object.etag) {
      await this.objects.update(object.id, { status: 'tampered' });
      throw new HttpException('Media was modified', 409);
    }
  }

  async read(object: MediaObject): Promise<Readable> {
    await this.ensureUploaded(object);
    if (!this.s3) return createReadStream(join(this.directory, object.key));
    const response = await this.s3.send(
      new GetObjectCommand({ Bucket: this.bucket, Key: object.key, IfMatch: object.etag }),
    );
    return response.Body as Readable;
  }

  async download(object: MediaObject): Promise<string | Readable> {
    await this.ensureUploaded(object);
    return this.read(object);
  }

  async assertOwned(response: unknown, sessionId: number | undefined): Promise<void> {
    if (typeof response === 'string') {
      const prefix = `${this.base}/media/`;
      if (!response.startsWith(prefix)) return;
      const id = response.slice(prefix.length);
      if (!/^\d+$/.test(id)) throw new QmlError('INVALID_RESPONSE', 'Invalid media URL');
      const object = await this.objects.findOneBy({ id: Number(id), tenantId: currentTenant() });
      if (!object || (object.sessionId ?? undefined) !== sessionId)
        throw new QmlError('INVALID_RESPONSE', 'Media does not belong to this session');
      try {
        await this.ensureUploaded(object);
      } catch {
        throw new QmlError('INVALID_RESPONSE', 'Media has not been uploaded');
      }
    } else if (Array.isArray(response)) {
      for (const value of response) await this.assertOwned(value, sessionId);
    } else if (response && typeof response === 'object') {
      for (const value of Object.values(response)) await this.assertOwned(value, sessionId);
    }
  }

  async ownUrl(url: string): Promise<MediaObject | undefined> {
    const prefix = `${this.base}/media/`;
    if (!url.startsWith(prefix) || !/^\d+$/.test(url.slice(prefix.length))) return undefined;
    const object = await this.objects.findOneBy({ id: Number(url.slice(prefix.length)) });
    if (!object) throw new NotFoundException();
    return object;
  }

  private async remove(object: MediaObject): Promise<void> {
    if (this.s3)
      await this.s3.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: object.key }));
    else await rm(join(this.directory, object.key), { force: true });
  }

  private async cleanup(): Promise<void> {
    const old = await this.objects.find({
      where: [
        { status: 'pending', createdAt: LessThan(new Date(Date.now() - 86400000)) },
        { status: 'deleting', deletedAt: LessThan(new Date(Date.now() - 60000)) },
      ],
      take: 100,
    });
    for (const object of old) {
      try {
        await this.remove(object);
        await this.objects.delete({ id: object.id, status: object.status });
      } catch (error) {
        Logger.error(
          `Media cleanup failed for ${object.id}: ${(error as Error).message}`,
          'MediaService',
        );
      }
    }
  }

  private scheduleCleanup(): void {
    const timer = setTimeout(() => void this.cleanup().catch(() => undefined), 61000);
    timer.unref();
  }

  async purgeSessions(
    manager: EntityManager,
    tenantId: string,
    sessionIds: number[],
  ): Promise<number> {
    if (!sessionIds.length) return 0;
    const result = await manager
      .getRepository(MediaObject)
      .createQueryBuilder()
      .update()
      .set({ status: 'deleting', userId: null, sessionId: null, deletedAt: new Date() })
      .where('tenantId = :tenantId AND sessionId IN (:...sessionIds)', { tenantId, sessionIds })
      .execute();
    this.scheduleCleanup();
    return result.affected ?? 0;
  }

  async eraseUser(manager: EntityManager, tenantId: string, userId: string): Promise<number> {
    const sessionIds = (
      await manager
        .getRepository(QuestionnaireSession)
        .find({ where: { tenantId, userId }, select: ['id'] })
    ).map((s) => s.id);
    const result = await manager
      .getRepository(MediaObject)
      .createQueryBuilder()
      .update()
      .set({ status: 'deleting', userId: null, sessionId: null, deletedAt: new Date() })
      .where('tenantId = :tenantId', { tenantId })
      .andWhere(
        sessionIds.length
          ? '(userId = :userId OR sessionId IN (:...sessionIds))'
          : 'userId = :userId',
        { userId, sessionIds },
      )
      .execute();
    this.scheduleCleanup();
    return result.affected ?? 0;
  }
}
