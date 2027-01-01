import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ArticleRepository } from '../database/repositories/article.repository';
import { NotificationStatusRepository } from '../database/repositories/notification-status.repository';
import { DailyReportRepository } from '../database/repositories/daily-report.repository';
import { truthy } from '../common/utils/truthy';
import { whatsappAlertsEnabled } from '../whatsapp/whatsapp.send';

export type ChannelHealthState =
  'operational' | 'configured' | 'disabled' | 'not_configured' | 'error';

export function evaluateNotificationChannels(
  config: ConfigService,
  stored: {
    email: {
      last_status?: unknown;
      last_error?: unknown;
      last_at?: unknown;
    } | null;
    whatsapp: {
      last_status?: unknown;
      last_error?: unknown;
      last_at?: unknown;
    } | null;
  },
) {
  const emailEnabled = truthy(config.get('email.enabled'));
  const recipients = String(config.get('email.recipients') || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const provider = String(config.get('email.provider') || 'auto').toLowerCase();
  const hasResend = Boolean(config.get('email.resendApiKey'));
  const hasSmtp = Boolean(
    config.get('email.smtpUsername') && config.get('email.smtpPassword'),
  );
  let emailConfigured = recipients.length > 0 && (hasResend || hasSmtp);
  if (provider === 'resend') {
    emailConfigured = recipients.length > 0 && hasResend;
  }

  const waEnabled = truthy(config.get('whatsapp.enabled'));
  const waConfigured = Boolean(
    config.get('whatsapp.accessToken') &&
    config.get('whatsapp.phoneNumberId') &&
    String(config.get('whatsapp.recipients') || '').trim(),
  );

  const derive = (
    enabled: boolean,
    configured: boolean,
    row: {
      last_status?: unknown;
      last_error?: unknown;
      last_at?: unknown;
    } | null,
    missingMsg: string,
  ): {
    enabled: boolean;
    configured: boolean;
    state: ChannelHealthState;
    status: string;
    lastAt: unknown;
    lastError: string | null;
  } => {
    let state: ChannelHealthState;
    let status: string;
    if (!enabled) {
      state = 'disabled';
      status = 'disabled';
    } else if (!configured) {
      state = 'not_configured';
      status = 'failed';
    } else {
      const rawLast =
        typeof row?.last_status === 'string' ? row.last_status : '';
      if (rawLast === 'ok' || rawLast === 'skipped') {
        state = 'operational';
        status = 'ok';
      } else if (rawLast === 'failed') {
        state = 'error';
        status = 'failed';
      } else {
        state = 'configured';
        status = 'configured';
      }
    }
    const rawErr = row?.last_error;
    const errText =
      typeof rawErr === 'string'
        ? rawErr
        : rawErr != null
          ? JSON.stringify(rawErr)
          : null;
    const lastError =
      enabled && !configured ? missingMsg : state === 'error' ? errText : null;
    return {
      enabled,
      configured,
      state,
      status,
      lastAt: row?.last_at ?? null,
      lastError,
    };
  };

  return {
    email: derive(
      emailEnabled,
      emailConfigured,
      stored.email,
      'missing_recipients_or_provider_credentials',
    ),
    whatsapp: derive(
      waEnabled,
      waConfigured,
      stored.whatsapp,
      'missing_token_phone_id_or_recipients',
    ),
  };
}

@Injectable()
export class NotificationsService {
  constructor(
    private readonly config: ConfigService,
    private readonly articles: ArticleRepository,
    private readonly statusStore: NotificationStatusRepository,
    private readonly dailyReports: DailyReportRepository,
  ) {}

  async buildStatusSnapshot() {
    const emailPending = 0;
    let waPending = 0;
    try {
      if (whatsappAlertsEnabled())
        waPending = await this.articles.countWhatsappPending();
    } catch {
      waPending = 0;
    }

    const stored = await this.statusStore
      .getAll()
      .catch(() => ({ email: null, whatsapp: null }));
    const evaluated = evaluateNotificationChannels(this.config, stored);

    let lastDaily: Record<string, unknown> | null = null;
    try {
      const row = await this.dailyReports.latest();
      if (row) {
        lastDaily = {
          status: row.status ?? null,
          report_date: row.report_date ?? null,
          error: row.error ?? null,
          // Flask always emits sent_time (null when missing); JSON must keep the key.
          sent_time: row.sent_time ?? null,
        };
      }
    } catch {
      lastDaily = null;
    }

    return {
      email: {
        enabled: evaluated.email.enabled,
        configured: evaluated.email.configured,
        state: evaluated.email.state,
        status: evaluated.email.status,
        last_at: evaluated.email.lastAt,
        last_error: evaluated.email.lastError,
        pending_articles: emailPending,
        last_daily_report: lastDaily,
      },
      whatsapp: {
        enabled: evaluated.whatsapp.enabled,
        configured: evaluated.whatsapp.configured,
        state: evaluated.whatsapp.state,
        status: evaluated.whatsapp.status,
        last_at: evaluated.whatsapp.lastAt,
        last_error: evaluated.whatsapp.lastError,
        pending_articles: waPending,
      },
    };
  }
}
