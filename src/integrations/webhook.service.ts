import { Injectable, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac } from 'crypto';
import { EntityManager } from 'typeorm';
import { Tenant } from '../tenant/entities/tenant.entity';
import { TenantService } from '../tenant/tenant.service';
import { OutboxEvent } from './outbox/outbox-event.entity';
import { OutboxService, OutboxTarget, PermanentDeliveryError } from './outbox/outbox.service';

/**
 * Webhook channel of the outbox: POSTs events to the tenant's webhook URL (or WEBHOOK_URL)
 * with `x-qml-event`, `x-qml-delivery` and an HMAC-SHA256 `x-qml-signature` of the raw body.
 */
@Injectable()
export class WebhookService implements OutboxTarget, OnModuleInit {
  readonly name = 'webhook';

  constructor(
    private readonly config: ConfigService,
    private readonly tenants: TenantService,
    private readonly outbox: OutboxService,
  ) {}

  onModuleInit(): void {
    this.outbox.register(this);
  }

  private async endpoint(tenantId: string): Promise<{ url?: string; secrets: string[] }> {
    const tenant = await this.tenants.get(tenantId).catch(() => undefined);
    if (tenant?.webhookUrl) {
      const secrets = [tenant.webhookSecret];
      if (tenant.previousSecretExpiresAt && tenant.previousSecretExpiresAt > new Date())
        secrets.push(tenant.previousWebhookSecret);
      return {
        url: tenant.webhookUrl,
        secrets: secrets.filter((secret): secret is string => !!secret),
      };
    }
    return {
      url: this.config.get('WEBHOOK_URL'),
      secrets: (this.config.get<string>('WEBHOOK_SECRET') ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    };
  }

  async accepts(
    _event: string,
    tenantId: string,
    _data: unknown,
    manager: EntityManager,
  ): Promise<boolean> {
    const tenant = await manager.findOne(Tenant, {
      where: { id: tenantId },
      select: ['id', 'webhookUrl'],
    });
    return !!(tenant?.webhookUrl || this.config.get('WEBHOOK_URL'));
  }

  async deliver(row: OutboxEvent): Promise<void> {
    const { url, secrets } = await this.endpoint(row.tenantId);
    if (!url) throw new PermanentDeliveryError('No webhook URL configured anymore');
    const body = JSON.stringify({ ...row.payload, delivery: row.delivery });
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      'x-qml-event': row.event,
      'x-qml-delivery': row.delivery,
    };
    if (secrets.length)
      headers['x-qml-signature'] = secrets
        .map((secret) => `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`)
        .join(',');
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body,
      signal: AbortSignal.timeout(10_000),
    });
    if (res.ok) return;
    const message = `Webhook receiver answered HTTP ${res.status}`;
    if (res.status >= 500 || res.status === 408 || res.status === 429) throw new Error(message);
    throw new PermanentDeliveryError(message);
  }
}
