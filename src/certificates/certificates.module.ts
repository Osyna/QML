import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Module,
  Param,
  ParseIntPipe,
  Post,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository, TypeOrmModule } from '@nestjs/typeorm';
import { IsString } from 'class-validator';
import { createHmac } from 'crypto';
import { Repository } from 'typeorm';
import { AnswerModule } from '../answer/answer.module';
import { QuestionnaireSession } from '../answer/entities/questionnaire-session.entity';
import { QuestionnaireSessionService } from '../answer/questionnaire-session.service';
import { Public } from '../common/api-key.guard';
import { apiError } from '../common/api-error';
import { decodeJwt, signJwt, verifyJwt } from '../common/jwt';
import { KeysService } from '../common/keys.service';
import { adoptTenant, currentTenant } from '../common/request-context';
import { QuestionnaireVersion } from '../question/entities/questionnaire-version.entity';

class VerifyDto {
  @IsString()
  jwt: string;
}

@Controller()
class CertificatesController {
  constructor(
    @InjectRepository(QuestionnaireSession) private readonly rows: Repository<QuestionnaireSession>,
    @InjectRepository(QuestionnaireVersion)
    private readonly versions: Repository<QuestionnaireVersion>,
    private readonly sessions: QuestionnaireSessionService,
    private readonly keys: KeysService,
    private readonly config: ConfigService,
  ) {}

  private base(): string {
    return (
      this.config.get<string>('PUBLIC_URL') || `http://localhost:${this.config.get('PORT') || 3000}`
    ).replace(/\/$/, '');
  }

  private async find(id: number) {
    const row = await this.rows.findOne({ where: { id } });
    if (!row || !adoptTenant(row.tenantId)) return null;
    return this.rows.findOne({ where: { id, tenantId: currentTenant() } });
  }

  private eligible(row: QuestionnaireSession | null): boolean {
    return !!row && row.status === 'completed' && row.passed === true && !!row.completedAt;
  }

  private async credential(row: QuestionnaireSession) {
    const version = await this.versions.findOneOrFail({
      where: { id: row.versionId, tenantId: currentTenant() },
    });
    const q = version.document.questionnaire;
    const base = this.base();
    const key = this.keys.signing('EdDSA').key;
    const salt =
      this.config.get<string>('CERT_IDENTITY_SALT') || key.export({ type: 'pkcs8', format: 'der' });
    const identifier = row.userId
      ? `sha256$${createHmac('sha256', salt).update(row.userId).digest('hex')}`
      : String(row.id);
    const narrative =
      q.passPercentage != null
        ? `Score at least ${q.passPercentage}%`
        : q.passPoints != null
          ? `Score at least ${q.passPoints} points`
          : 'Complete the questionnaire';
    return {
      '@context': [
        'https://www.w3.org/ns/credentials/v2',
        'https://purl.imsglobal.org/spec/ob/v3p0/context-3.0.3.json',
      ],
      type: ['VerifiableCredential', 'OpenBadgeCredential'],
      id: `${base}/certificates/${row.id}`,
      issuer: {
        id: base,
        type: 'Profile',
        name: this.config.get<string>('CERT_ISSUER_NAME') || 'QML',
      },
      validFrom: new Date(row.completedAt).toISOString(),
      credentialSubject: {
        type: 'AchievementSubject',
        identifier: [
          {
            type: 'IdentityObject',
            identityHash: identifier,
            hashed: !!row.userId,
            identityType: 'identifier',
          },
        ],
        achievement: {
          id: `${base}/questionnaires/${row.questionnaireId}`,
          type: 'Achievement',
          name: q.name,
          criteria: { narrative },
        },
        result: [
          {
            type: 'Result',
            value: String(
              row.maxScore ? Math.round((row.totalScore / row.maxScore) * 10000) / 100 : 0,
            ),
          },
        ],
      },
    };
  }

  @Public()
  @Get('sessions/:id/certificate')
  async issue(@Param('id', ParseIntPipe) id: number, @Headers('x-session-token') token?: string) {
    await this.sessions.get(id, token);
    const row = await this.find(id);
    if (!this.eligible(row))
      throw apiError(
        HttpStatus.CONFLICT,
        'NOT_ELIGIBLE',
        'Session is not eligible for a certificate',
      );
    const credential = await this.credential(row);
    const { kid, key } = this.keys.signing('EdDSA');
    const jwt = signJwt(
      {
        iss: this.base(),
        sub: credential.credentialSubject.identifier[0].identityHash,
        jti: credential.id,
        nbf: Math.floor(new Date(row.completedAt).getTime() / 1000),
        vc: credential,
      },
      key,
      'EdDSA',
      { kid },
    );
    return { jwt, credential };
  }

  @Public()
  @Post('certificates/verify')
  @HttpCode(200)
  async verify(@Body() body: VerifyDto) {
    let payload: ReturnType<typeof verifyJwt>;
    try {
      const { header } = decodeJwt(body.jwt);
      const key = await this.keys.publicKey(header.kid, 'EdDSA');
      if (!key) throw new Error('Unknown key');
      payload = verifyJwt(body.jwt, key, 'EdDSA');
    } catch {
      return { valid: false, reason: 'invalid' };
    }
    const prefix = `${this.base()}/certificates/`;
    const suffix =
      typeof payload.jti === 'string' && payload.jti.startsWith(prefix)
        ? payload.jti.slice(prefix.length)
        : '';
    if (
      payload.iss !== this.base() ||
      !/^[1-9]\d*$/.test(suffix) ||
      !payload.vc ||
      typeof payload.vc !== 'object'
    )
      return { valid: false, reason: 'invalid' };
    const row = await this.find(Number(suffix));
    if (!this.eligible(row)) return { valid: false, reason: 'revoked' };
    return { valid: true, credential: payload.vc };
  }

  @Public()
  @Get('certificates/:sessionId')
  async page(@Param('sessionId', ParseIntPipe) id: number) {
    const row = await this.find(id);
    if (!this.eligible(row)) return { valid: false, credential: null };
    return { valid: true, credential: await this.credential(row) };
  }
}

@Module({
  imports: [AnswerModule, TypeOrmModule.forFeature([QuestionnaireSession, QuestionnaireVersion])],
  controllers: [CertificatesController],
})
export class CertificatesModule {}
