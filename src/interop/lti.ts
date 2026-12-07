import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Injectable,
  NotFoundException,
  OnModuleInit,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { IsArray, IsInt, IsOptional, IsString, IsUrl, Min } from 'class-validator';
import { randomBytes, randomUUID } from 'crypto';
import { Response } from 'express';
import { LessThan, QueryFailedError, Repository } from 'typeorm';
import { QuestionnaireSessionService } from '../answer/questionnaire-session.service';
import { Public, Roles } from '../common/api-key.guard';
import { decodeJwt, signJwt, verifyJwt } from '../common/jwt';
import { KeysService } from '../common/keys.service';
import { ListQuery, listOptions } from '../common/list-query';
import { adoptTenant, currentTenant } from '../common/request-context';
import { OutboxEvent } from '../integrations/outbox/outbox-event.entity';
import {
  OutboxService,
  OutboxTarget,
  PermanentDeliveryError,
  QmlEvent,
} from '../integrations/outbox/outbox.service';
import { QuestionnaireService } from '../question/questionnaire.service';
import { LtiPlatform } from './lti-platform.entity';
import { LtiNonce } from './lti/lti-nonce.entity';

const CLAIM = 'https://purl.imsglobal.org/spec/lti/claim/';
const AGS = 'https://purl.imsglobal.org/spec/lti-ags/claim/endpoint';
const SCORE_SCOPE = 'https://purl.imsglobal.org/spec/lti-ags/scope/score';
const urlOptions = { require_tld: false, require_protocol: true };
class PlatformDto {
  @IsString() issuer: string;
  @IsString() clientId: string;
  @IsUrl(urlOptions) authLoginUrl: string;
  @IsUrl(urlOptions) authTokenUrl: string;
  @IsUrl(urlOptions) jwksUrl: string;
  @IsArray() @IsString({ each: true }) deploymentIds: string[];
  @IsOptional() @IsInt() @Min(1) defaultQuestionnaireId?: number;
}
class UpdatePlatformDto {
  @IsOptional() @IsString() issuer?: string;
  @IsOptional() @IsString() clientId?: string;
  @IsOptional() @IsUrl(urlOptions) authLoginUrl?: string;
  @IsOptional() @IsUrl(urlOptions) authTokenUrl?: string;
  @IsOptional() @IsUrl(urlOptions) jwksUrl?: string;
  @IsOptional() @IsArray() @IsString({ each: true }) deploymentIds?: string[];
  @IsOptional() @IsInt() @Min(1) defaultQuestionnaireId?: number;
}
class LoginDto {
  @IsString() iss: string;
  @IsString() login_hint: string;
  @IsString() target_link_uri: string;
  @IsOptional() @IsString() lti_message_hint?: string;
  @IsOptional() @IsString() client_id?: string;
  @IsOptional() @IsString() lti_deployment_id?: string;
}
class LaunchDto {
  @IsString() id_token: string;
  @IsString() state: string;
}

@Injectable()
export class LtiService implements OnModuleInit, OutboxTarget {
  readonly name = 'lti';
  private readonly secrets: string[];
  private readonly jwks = new Map<string, { expires: number; keys: any[] }>();
  private lastNonceCleanup = 0;
  private readonly tokens = new Map<number, { token: string; expires: number }>();
  constructor(
    @InjectRepository(LtiPlatform) private readonly platforms: Repository<LtiPlatform>,
    @InjectRepository(LtiNonce) private readonly nonces: Repository<LtiNonce>,
    private readonly config: ConfigService,
    private readonly sessions: QuestionnaireSessionService,
    private readonly questionnaires: QuestionnaireService,
    private readonly outbox: OutboxService,
    private readonly keys: KeysService,
  ) {
    this.secrets = (config.get<string>('LTI_STATE_SECRET') || randomBytes(32).toString('hex'))
      .split(',')
      .map((secret) => secret.trim())
      .filter(Boolean);
    if (!this.secrets.length) throw new Error('LTI_STATE_SECRET must contain a secret');
  }
  onModuleInit() {
    this.outbox.register(this);
  }
  base() {
    return (
      this.config.get<string>('PUBLIC_URL') || `http://localhost:${this.config.get('PORT') || 3000}`
    ).replace(/\/$/, '');
  }
  async one(id: number) {
    const row = await this.platforms.findOneBy({ id, tenantId: currentTenant() });
    if (!row) throw new NotFoundException('Platform not found');
    return row;
  }
  async login(input: LoginDto) {
    const rows = await this.platforms.find({
      where: { issuer: input.iss, ...(input.client_id ? { clientId: input.client_id } : {}) },
    });
    if (
      rows.length !== 1 ||
      (input.lti_deployment_id && !rows[0].deploymentIds.includes(input.lti_deployment_id))
    )
      throw new BadRequestException('Unknown platform');
    const platform = rows[0],
      nonce = randomUUID(),
      now = Math.floor(Date.now() / 1000);
    const state = signJwt(
      { platformId: platform.id, nonce, exp: now + 600 },
      this.secrets[0],
      'HS256',
    );
    const target = new URL(platform.authLoginUrl);
    const params: Record<string, string> = {
      scope: 'openid',
      response_type: 'id_token',
      response_mode: 'form_post',
      prompt: 'none',
      client_id: platform.clientId,
      redirect_uri: `${this.base()}/lti/launch`,
      login_hint: input.login_hint,
      state,
      nonce,
    };
    if (input.lti_message_hint) params.lti_message_hint = input.lti_message_hint;
    Object.entries(params).forEach(([key, value]) => target.searchParams.set(key, value));
    return target.toString();
  }
  private async key(platform: LtiPlatform, kid: string) {
    const load = async () => {
      const response = await fetch(platform.jwksUrl);
      if (!response.ok) throw new Error('JWKS request failed');
      const data = (await response.json()) as { keys: any[] };
      if (!Array.isArray(data.keys)) throw new Error('Invalid JWKS');
      const entry = { expires: Date.now() + 600000, keys: data.keys };
      this.jwks.set(platform.jwksUrl, entry);
      return entry;
    };
    let entry = this.jwks.get(platform.jwksUrl);
    if (!entry || entry.expires <= Date.now()) entry = await load();
    let key = entry.keys.find(
      (k) =>
        k.kid === kid &&
        k.kty === 'RSA' &&
        (!k.use || k.use === 'sig') &&
        (!k.alg || k.alg === 'RS256'),
    );
    if (!key) {
      entry = await load();
      key = entry.keys.find(
        (k) =>
          k.kid === kid &&
          k.kty === 'RSA' &&
          (!k.use || k.use === 'sig') &&
          (!k.alg || k.alg === 'RS256'),
      );
    }
    if (!key) throw new Error('Unknown key');
    return key;
  }
  async launch(input: LaunchDto) {
    let state: any, claims: any, platform: LtiPlatform;
    try {
      for (const secret of this.secrets) {
        try {
          state = verifyJwt(input.state, secret, 'HS256', 0);
          break;
        } catch {
          // A rotated key may have signed the state.
        }
      }
      if (!state) throw new Error('Invalid state');
      if (
        typeof state.exp !== 'number' ||
        typeof state.nonce !== 'string' ||
        !Number.isInteger(state.platformId)
      )
        throw new Error('Invalid state');
      platform = await this.platforms.findOneBy({ id: state.platformId });
      if (!platform) throw new Error('Unknown platform');
      const header = decodeJwt(input.id_token).header;
      if (typeof header.kid !== 'string') throw new Error('Missing kid');
      claims = verifyJwt(input.id_token, await this.key(platform, header.kid), 'RS256', 0);
      const now = Math.floor(Date.now() / 1000),
        aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
      if (
        claims.iss !== platform.issuer ||
        !aud.includes(platform.clientId) ||
        (aud.length > 1 && claims.azp !== platform.clientId) ||
        claims.nonce !== state.nonce ||
        typeof claims.sub !== 'string' ||
        !claims.sub ||
        typeof claims.exp !== 'number' ||
        claims.exp <= now ||
        typeof claims.iat !== 'number' ||
        claims.iat > now + 60 ||
        !platform.deploymentIds.includes(claims[CLAIM + 'deployment_id']) ||
        claims[CLAIM + 'message_type'] !== 'LtiResourceLinkRequest' ||
        claims[CLAIM + 'version'] !== '1.3.0'
      )
        throw new Error('Invalid claims');
    } catch {
      throw new UnauthorizedException('Invalid LTI launch');
    }
    const now = Date.now();
    if (state.exp * 1000 <= now) throw new UnauthorizedException('Invalid LTI launch');
    if (now - this.lastNonceCleanup >= 3600000) {
      await this.nonces.delete({ expiresAt: LessThan(new Date(now)) });
      this.lastNonceCleanup = now;
    }
    try {
      // Retain expired claims briefly so concurrent launches cannot race cleanup.
      await this.nonces.insert({
        nonce: state.nonce,
        expiresAt: new Date(state.exp * 1000 + 60000),
      });
    } catch (error) {
      const driver = error instanceof QueryFailedError ? (error.driverError as any) : undefined;
      if (
        driver?.code === '23505' ||
        driver?.code === 'SQLITE_CONSTRAINT' ||
        /^UNIQUE constraint failed:/.test(driver?.message || '')
      ) {
        throw new UnauthorizedException('Invalid LTI launch');
      }
      throw error;
    }
    if (!adoptTenant(platform.tenantId)) throw new NotFoundException('Platform not found');
    const id = Number(
      claims[CLAIM + 'custom']?.questionnaire_id || platform.defaultQuestionnaireId,
    );
    if (!Number.isSafeInteger(id) || id < 1) throw new BadRequestException('Missing questionnaire');
    const questionnaire = await this.questionnaires.findOne(id);
    const endpoint = claims[AGS] || {};
    const session = await this.sessions.startFor(questionnaire, {
      userId: `lti:${platform.id}:${claims.sub}`,
      metadata: {
        lti: {
          platformId: platform.id,
          sub: claims.sub,
          contextId: claims[CLAIM + 'context']?.id,
          resourceLinkId: claims[CLAIM + 'resource_link']?.id,
          lineitem: endpoint.lineitem,
          scope: endpoint.scope,
          name: claims.name,
          email: claims.email,
        },
      },
    });
    const query = new URLSearchParams({
      api: this.base(),
      session: String(session.id),
      token: session.token,
    });
    return `${this.base()}/player/index.html?${query}`;
  }
  accepts(event: QmlEvent, _tenantId: string, data: any) {
    const lti = data?.metadata?.lti;
    return (
      event === 'session.completed' &&
      !!lti?.lineitem &&
      (Array.isArray(lti.scope) ? lti.scope : String(lti.scope || '').split(/\s+/)).includes(
        SCORE_SCOPE,
      )
    );
  }
  async deliver(row: OutboxEvent) {
    const data = row.payload.data as any,
      lti = data.metadata.lti;
    const platform = await this.platforms.findOneBy({ id: lti.platformId, tenantId: row.tenantId });
    if (!platform) throw new PermanentDeliveryError('Platform no longer exists');
    let token = this.tokens.get(platform.id);
    if (!token || token.expires <= Date.now()) {
      const now = Math.floor(Date.now() / 1000),
        { kid, key } = this.keys.signing('RS256');
      const assertion = signJwt(
        {
          iss: platform.clientId,
          sub: platform.clientId,
          aud: platform.authTokenUrl,
          jti: randomUUID(),
          iat: now,
          exp: now + 300,
        },
        key,
        'RS256',
        { kid },
      );
      const response = await fetch(platform.authTokenUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'client_credentials',
          client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
          client_assertion: assertion,
          scope: SCORE_SCOPE,
        }),
      });
      await check(response, `LTI token endpoint ${response.url}`);
      const value = (await response.json()) as { access_token: string; expires_in?: number };
      if (!value.access_token) throw new Error('Missing access token');
      token = {
        token: value.access_token,
        expires: Date.now() + Math.max(0, (value.expires_in || 300) - 30) * 1000,
      };
      this.tokens.set(platform.id, token);
    }
    const scoreUrl = new URL(String(lti.lineitem));
    scoreUrl.pathname = `${scoreUrl.pathname.replace(/\/$/, '')}/scores`;
    const response = await fetch(scoreUrl, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token.token}`,
        'content-type': 'application/vnd.ims.lis.v1.score+json',
      },
      body: JSON.stringify({
        userId: lti.sub,
        scoreGiven: data.totalScore,
        scoreMaximum: data.maxScore,
        activityProgress: 'Completed',
        gradingProgress: data.pendingReview > 0 ? 'PendingManual' : 'FullyGraded',
        timestamp: new Date().toISOString(),
      }),
    });
    await check(response, 'LTI score endpoint');
  }
}
export async function check(response: globalThis.Response, endpoint = '') {
  if (response.ok) return;
  if (
    response.status >= 400 &&
    response.status < 500 &&
    response.status !== 408 &&
    response.status !== 429
  )
    throw new PermanentDeliveryError(`${endpoint ? `${endpoint} ` : ''}HTTP ${response.status}`);
  throw new Error(`${endpoint ? `${endpoint} ` : ''}HTTP ${response.status}`);
}

@Controller('lti')
export class LtiController {
  constructor(
    private readonly service: LtiService,
    @InjectRepository(LtiPlatform) private readonly platforms: Repository<LtiPlatform>,
  ) {}
  @Public() @Get('config') config() {
    const base = this.service.base();
    return {
      loginUrl: `${base}/lti/login`,
      launchUrl: `${base}/lti/launch`,
      jwksUrl: `${base}/.well-known/jwks.json`,
    };
  }
  @Roles('admin') @Post('platforms') create(@Body() dto: PlatformDto) {
    return this.platforms.save(this.platforms.create(dto));
  }
  @Roles('admin') @Get('platforms') list(@Query() query: ListQuery) {
    return this.platforms.find(listOptions(query));
  }
  @Roles('admin') @Get('platforms/:id') get(@Param('id', ParseIntPipe) id: number) {
    return this.service.one(id);
  }
  @Roles('admin') @Patch('platforms/:id') async update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdatePlatformDto,
  ) {
    return this.platforms.save(Object.assign(await this.service.one(id), dto));
  }
  @Roles('admin') @Delete('platforms/:id') async remove(@Param('id', ParseIntPipe) id: number) {
    await this.platforms.remove(await this.service.one(id));
  }
  @Public() @Get('login') async loginGet(@Query() query: LoginDto, @Res() res: Response) {
    res.redirect(await this.service.login(query));
  }
  @Public() @Post('login') async loginPost(@Body() body: LoginDto, @Res() res: Response) {
    res.redirect(await this.service.login(body));
  }
  @Public() @Post('launch') async launch(@Body() body: LaunchDto, @Res() res: Response) {
    res.redirect(await this.service.launch(body));
  }
}
