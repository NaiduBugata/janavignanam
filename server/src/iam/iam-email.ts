import * as net from 'node:net';
import * as tls from 'node:tls';
import { type ConfigService } from '@nestjs/config';
import { postResendEmail } from '../reports/report-email';

export type EmailOperationType =
  'create_user' | 'resend_credentials' | 'password_reset';

export type EmailFailureCategory =
  | 'MISSING_CONFIG'
  | 'PROVIDER_AUTH_FAILED'
  | 'INVALID_SENDER'
  | 'UNVERIFIED_SENDER_DOMAIN'
  | 'INVALID_RECIPIENT'
  | 'SMTP_CONNECTION_TIMEOUT'
  | 'TLS_CONFIG_ERROR'
  | 'PROVIDER_REJECTED'
  | 'RATE_LIMITED'
  | 'TEMPLATE_ERROR'
  | 'UNEXPECTED_ERROR';

export interface EmailDeliveryDiagnostics {
  operationType: EmailOperationType;
  emailProvider: 'resend' | 'smtp' | 'none';
  errorCode: EmailFailureCategory | null;
  errorMessage: string | null;
  providerMessageId: string | null;
  attemptTimestamp: string;
  submissionStatus: 'submitted' | 'failed';
  retryCount: number;
}

export interface EmailSubmissionInput {
  to: string;
  subject: string;
  text: string;
  html: string;
  fromName?: string;
  idempotencyKey?: string;
  operationType?: EmailOperationType;
}

export interface EmailSubmissionResult {
  submitted: boolean;
  provider: 'resend' | 'smtp' | 'none';
  providerId?: string | null;
  error?: string | null;
  errorCode?: EmailFailureCategory | null;
  diagnostics: EmailDeliveryDiagnostics;
}

export interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  username: string;
  password: string;
  fromEmail: string;
  fromName: string;
}

const VALID_EMAIL_RE = /^[^@\s<>"',;[\]]+@[^@\s<>"',;[\]]+\.[^@\s<>"',;[\]]+$/;

function scrubSensitiveText(raw: string): string {
  return raw
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(/re_[A-Za-z0-9_]{8,}/g, '[REDACTED_KEY]');
}

export function classifyEmailFailure(rawError: unknown): {
  code: EmailFailureCategory;
  message: string;
} {
  const raw =
    typeof rawError === 'string'
      ? rawError.trim()
      : rawError instanceof Error
        ? rawError.message.trim()
        : '';
  if (!raw) {
    return {
      code: 'UNEXPECTED_ERROR',
      message: 'Email delivery failed due to an unexpected provider error.',
    };
  }

  const scrubbed = scrubSensitiveText(raw);
  const lower = scrubbed.toLowerCase();

  if (lower === 'email_disabled') {
    return {
      code: 'MISSING_CONFIG',
      message:
        'Email delivery is disabled on the server (EMAIL_ENABLED is not enabled).',
    };
  }
  if (
    lower === 'resend_api_key_missing' ||
    lower === 'smtp_config_incomplete'
  ) {
    return {
      code: 'MISSING_CONFIG',
      message:
        lower === 'resend_api_key_missing'
          ? 'Email provider API key is missing on the server (RESEND_API_KEY).'
          : 'SMTP configuration is incomplete (SMTP_HOST, SMTP_USERNAME, or SMTP_PASSWORD missing).',
    };
  }
  if (lower === 'sender_email_not_configured') {
    return {
      code: 'INVALID_SENDER',
      message:
        'Sender email address is not configured on the server (SMTP_FROM_EMAIL).',
    };
  }
  if (lower === 'invalid_recipient_email') {
    return {
      code: 'INVALID_RECIPIENT',
      message: 'Registered staff email address is invalid.',
    };
  }
  if (
    lower.includes('only send testing emails to your own email address') ||
    lower.includes('verify a domain at resend.com/domains') ||
    lower.includes('domain is not verified')
  ) {
    return {
      code: 'UNVERIFIED_SENDER_DOMAIN',
      message:
        'Resend rejected external recipient because sender domain onboarding@resend.dev is not verified. Verify a domain in Resend and update SMTP_FROM_EMAIL, or verify working SMTP credentials in Railway.',
    };
  }
  if (
    lower.includes('535') ||
    lower.includes('badcredentials') ||
    lower.includes('username and password not accepted') ||
    lower.includes('invalid_api_key') ||
    lower.includes('resend_http_401')
  ) {
    return {
      code: 'PROVIDER_AUTH_FAILED',
      message:
        lower.includes('535') || lower.includes('badcredentials')
          ? 'SMTP authentication failed (535 BadCredentials). Update SMTP_PASSWORD in Railway with a valid Gmail App Password.'
          : 'Email provider authentication failed. Verify RESEND_API_KEY in Railway.',
    };
  }
  if (
    lower.includes('429') ||
    lower.includes('rate limit') ||
    lower.includes('too many requests')
  ) {
    return {
      code: 'RATE_LIMITED',
      message:
        'Email provider rate limit reached. Retry after a short interval.',
    };
  }
  if (
    lower.includes('tls') ||
    lower.includes('certificate') ||
    lower.includes('ssl')
  ) {
    return {
      code: 'TLS_CONFIG_ERROR',
      message:
        'TLS/SSL handshake failed while connecting to the SMTP mail server.',
    };
  }
  if (
    lower.includes('timeout') ||
    lower.includes('timed out') ||
    lower.includes('etimedout') ||
    lower.includes('econnrefused') ||
    lower.includes('ehostunreach')
  ) {
    return {
      code: 'SMTP_CONNECTION_TIMEOUT',
      message:
        'Email provider connection timed out. Check SMTP/Resend connectivity.',
    };
  }
  if (lower.includes('resend_http_4') || lower.includes('smtp_5')) {
    return {
      code: 'PROVIDER_REJECTED',
      message: scrubbed.slice(0, 240),
    };
  }
  return {
    code: 'UNEXPECTED_ERROR',
    message: scrubbed.slice(0, 240),
  };
}

/**
 * Translates raw email provider failures into safe, actionable administrator messages.
 */
export function sanitizeEmailErrorMessage(rawError: unknown): string {
  return classifyEmailFailure(rawError).message;
}

function isResendDomainRestriction(status: number, bodyText: string): boolean {
  if (status !== 403) return false;
  const lower = bodyText.toLowerCase();
  return (
    lower.includes('testing emails') ||
    lower.includes('verify a domain') ||
    lower.includes('your own email address')
  );
}

function isTransientResendStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

function resolveEnvValue(
  env: NodeJS.ProcessEnv,
  config: ConfigService | undefined,
  envKey: string,
  configKey?: string,
): string {
  const fromEnv = (env[envKey] || '').trim();
  if (fromEnv) return fromEnv;
  if (config && configKey) {
    const fromCfg = config.get<unknown>(configKey);
    if (typeof fromCfg === 'string' && fromCfg.trim()) {
      return fromCfg.trim();
    }
  }
  return '';
}

function parseSslFlag(rawSsl: string, port: number): boolean {
  const normalized = rawSsl.trim().toLowerCase();
  if (['true', '1', 'yes', 'on'].includes(normalized)) {
    // Port 587 uses STARTTLS rather than implicit TLS even if SMTP_USE_SSL is set
    return port !== 587;
  }
  if (['false', '0', 'no', 'off'].includes(normalized)) {
    return false;
  }
  return port === 465;
}

function getSmtpConfig(
  env: NodeJS.ProcessEnv,
  config?: ConfigService,
  fromNameOverride?: string,
): SmtpConfig | null {
  const host = resolveEnvValue(env, config, 'SMTP_HOST');
  const port =
    Number(resolveEnvValue(env, config, 'SMTP_PORT') || '465') || 465;
  const secure = parseSslFlag(
    resolveEnvValue(env, config, 'SMTP_USE_SSL'),
    port,
  );
  const username =
    resolveEnvValue(env, config, 'SMTP_USERNAME', 'email.smtpUsername') ||
    resolveEnvValue(env, config, 'SMTP_USER');
  const password =
    resolveEnvValue(env, config, 'SMTP_PASSWORD', 'email.smtpPassword') ||
    resolveEnvValue(env, config, 'SMTP_PASS');
  const rawFrom = resolveEnvValue(env, config, 'SMTP_FROM_EMAIL');
  // Gmail SMTP blocks or rewrites unverified testing domains such as onboarding@resend.dev
  const fromEmail =
    !rawFrom || rawFrom.toLowerCase().endsWith('@resend.dev')
      ? username
      : rawFrom;
  const fromName = (
    fromNameOverride ||
    resolveEnvValue(env, config, 'SMTP_FROM_NAME') ||
    'JanaVignanam Administration'
  ).trim();

  if (!host || !username || !password || !fromEmail) {
    return null;
  }
  return { host, port, secure, username, password, fromEmail, fromName };
}

function readSmtpReply(
  socket: net.Socket | tls.TLSSocket,
  timeoutMs = 12000,
): Promise<{ code: number; text: string }> {
  return new Promise((resolve, reject) => {
    let buffer = '';
    const onTimeout = () => {
      cleanup();
      reject(new Error('smtp_timeout'));
    };
    const timer = setTimeout(onTimeout, timeoutMs);

    const onData = (chunk: Buffer) => {
      buffer += chunk.toString('utf8');
      const lines = buffer.split(/\r?\n/);
      for (let i = lines.length - 2; i >= 0; i -= 1) {
        const line = lines[i];
        if (/^\d{3}\s/.test(line)) {
          cleanup();
          resolve({ code: Number(line.slice(0, 3)), text: buffer.trim() });
          return;
        }
      }
    };
    const onError = (err: Error) => {
      cleanup();
      reject(err);
    };
    const cleanup = () => {
      clearTimeout(timer);
      socket.off('data', onData);
      socket.off('error', onError);
    };

    socket.on('data', onData);
    socket.on('error', onError);
  });
}

function buildMimeMessage(
  fromHeader: string,
  to: string,
  subject: string,
  text: string,
  html: string,
): string {
  const boundary = `jv_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  const encodedSubject = `=?UTF-8?B?${Buffer.from(subject, 'utf8').toString('base64')}?=`;
  return [
    `From: ${fromHeader}`,
    `To: ${to}`,
    `Subject: ${encodedSubject}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from(text, 'utf8').toString('base64'),
    `--${boundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from(html, 'utf8').toString('base64'),
    `--${boundary}--`,
    '',
  ].join('\r\n');
}

export async function sendViaSmtp(
  cfg: SmtpConfig,
  input: EmailSubmissionInput,
): Promise<EmailSubmissionResult> {
  const attemptTimestamp = new Date().toISOString();
  const operationType = input.operationType || 'create_user';
  let socket: net.Socket | tls.TLSSocket = cfg.secure
    ? tls.connect({ host: cfg.host, port: cfg.port, servername: cfg.host })
    : net.connect({ host: cfg.host, port: cfg.port });

  const cmd = async (
    line: string,
    expectedCodes: number[],
  ): Promise<string> => {
    const replyPromise = readSmtpReply(socket);
    socket.write(`${line}\r\n`);
    const reply = await replyPromise;
    if (!expectedCodes.includes(reply.code)) {
      throw new Error(`smtp_${reply.code}: ${reply.text.slice(0, 180)}`);
    }
    return reply.text;
  };

  try {
    const greeting = await readSmtpReply(socket);
    if (greeting.code !== 220) {
      throw new Error(
        `smtp_greeting_${greeting.code}: ${greeting.text.slice(0, 120)}`,
      );
    }
    await cmd('EHLO janavignanam.local', [250]);
    if (!cfg.secure) {
      await cmd('STARTTLS', [220]);
      socket = await new Promise<tls.TLSSocket>((resolve, reject) => {
        const upgraded = tls.connect({ socket, servername: cfg.host }, () =>
          resolve(upgraded),
        );
        upgraded.once('error', reject);
      });
      await cmd('EHLO janavignanam.local', [250]);
    }
    await cmd('AUTH LOGIN', [334]);
    await cmd(Buffer.from(cfg.username, 'utf8').toString('base64'), [334]);
    await cmd(Buffer.from(cfg.password, 'utf8').toString('base64'), [235]);
    await cmd(`MAIL FROM:<${cfg.fromEmail}>`, [250]);
    await cmd(`RCPT TO:<${input.to}>`, [250, 251]);
    await cmd('DATA', [354]);

    const mime = buildMimeMessage(
      `${cfg.fromName} <${cfg.fromEmail}>`,
      input.to,
      input.subject,
      input.text,
      input.html,
    );
    const safeBody = mime.replace(/(^|\r\n)\./g, '$1..');
    await cmd(`${safeBody}\r\n.`, [250]);
    await cmd('QUIT', [221]).catch(() => '');
    socket.end();
    return {
      submitted: true,
      provider: 'smtp',
      providerId: null,
      error: null,
      errorCode: null,
      diagnostics: {
        operationType,
        emailProvider: 'smtp',
        errorCode: null,
        errorMessage: null,
        providerMessageId: null,
        attemptTimestamp,
        submissionStatus: 'submitted',
        retryCount: 0,
      },
    };
  } catch (err) {
    socket.destroy();
    const classified = classifyEmailFailure(
      err instanceof Error ? err.message : 'smtp_delivery_failed',
    );
    return {
      submitted: false,
      provider: 'smtp',
      providerId: null,
      error: classified.message,
      errorCode: classified.code,
      diagnostics: {
        operationType,
        emailProvider: 'smtp',
        errorCode: classified.code,
        errorMessage: classified.message,
        providerMessageId: null,
        attemptTimestamp,
        submissionStatus: 'failed',
        retryCount: 0,
      },
    };
  }
}

export async function deliverCredentialEmail(
  input: EmailSubmissionInput,
  options: {
    env?: NodeJS.ProcessEnv;
    config?: ConfigService;
    fetchImpl?: typeof fetch;
    smtpSender?: typeof sendViaSmtp;
  } = {},
): Promise<EmailSubmissionResult> {
  const env = options.env || process.env;
  const cfg = options.config;
  const fetchImpl = options.fetchImpl || fetch;
  const smtpSender = options.smtpSender || sendViaSmtp;
  const operationType = input.operationType || 'create_user';
  const attemptTimestamp = new Date().toISOString();

  const buildFailure = (
    provider: 'resend' | 'smtp' | 'none',
    rawErr: unknown,
    retryCount = 0,
  ): EmailSubmissionResult => {
    const classified = classifyEmailFailure(rawErr);
    return {
      submitted: false,
      provider,
      providerId: null,
      error: classified.message,
      errorCode: classified.code,
      diagnostics: {
        operationType,
        emailProvider: provider,
        errorCode: classified.code,
        errorMessage: classified.message,
        providerMessageId: null,
        attemptTimestamp,
        submissionStatus: 'failed',
        retryCount,
      },
    };
  };

  if (!VALID_EMAIL_RE.test(input.to.trim())) {
    return buildFailure('none', 'invalid_recipient_email');
  }

  const enabled = ['1', 'true', 'yes', 'on'].includes(
    resolveEnvValue(env, cfg, 'EMAIL_ENABLED', 'email.enabled').toLowerCase(),
  );
  if (!enabled) {
    return buildFailure('none', 'email_disabled');
  }

  const providerPref = (
    resolveEnvValue(env, cfg, 'EMAIL_PROVIDER', 'email.provider') || 'auto'
  ).toLowerCase();
  const resendKey = resolveEnvValue(
    env,
    cfg,
    'RESEND_API_KEY',
    'email.resendApiKey',
  );
  const fromName = (
    input.fromName ||
    resolveEnvValue(env, cfg, 'SMTP_FROM_NAME') ||
    'JanaVignanam Administration'
  ).trim();
  const fromEmail =
    resolveEnvValue(env, cfg, 'SMTP_FROM_EMAIL') ||
    resolveEnvValue(env, cfg, 'SMTP_USERNAME', 'email.smtpUsername');
  const smtpCfg = getSmtpConfig(env, cfg, fromName);

  if (providerPref === 'smtp') {
    if (!smtpCfg) {
      return buildFailure('smtp', 'smtp_config_incomplete');
    }
    return smtpSender(smtpCfg, input);
  }

  if (!resendKey) {
    if (providerPref === 'auto' && smtpCfg) {
      return smtpSender(smtpCfg, input);
    }
    return buildFailure('resend', 'resend_api_key_missing');
  }

  if (!fromEmail) {
    return buildFailure('resend', 'sender_email_not_configured');
  }

  const maxAttempts = Math.min(
    3,
    Math.max(
      1,
      Number(resolveEnvValue(env, cfg, 'SMTP_MAX_RETRIES') || '2') || 2,
    ),
  );
  const backoffMs = Math.min(
    2000,
    Math.max(
      0,
      Number(resolveEnvValue(env, cfg, 'SMTP_RETRY_BACKOFF_SECONDS') || '1'),
    ) * 1000,
  );

  let lastRawErr = 'provider_request_failed';
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const res = await postResendEmail(
        {
          from: `${fromName} <${fromEmail}>`,
          to: [input.to.trim()],
          subject: input.subject,
          text: input.text,
          html: input.html,
          idempotencyKey: input.idempotencyKey,
          timeoutMs: 12000,
        },
        resendKey,
        fetchImpl,
      );

      if (res.ok) {
        return {
          submitted: true,
          provider: 'resend',
          providerId: res.id,
          error: null,
          errorCode: null,
          diagnostics: {
            operationType,
            emailProvider: 'resend',
            errorCode: null,
            errorMessage: null,
            providerMessageId: res.id,
            attemptTimestamp,
            submissionStatus: 'submitted',
            retryCount: attempt - 1,
          },
        };
      }

      if (
        isResendDomainRestriction(res.status, res.bodyText) &&
        smtpCfg &&
        (fetchImpl === fetch || Boolean(options.smtpSender))
      ) {
        const smtpResult = await smtpSender(smtpCfg, input);
        if (smtpResult.submitted) {
          return smtpResult;
        }
        return {
          submitted: false,
          provider: 'resend',
          providerId: null,
          error: `${sanitizeEmailErrorMessage(res.bodyText)} Fallback SMTP failed: ${smtpResult.error}`,
          errorCode: smtpResult.errorCode || 'UNVERIFIED_SENDER_DOMAIN',
          diagnostics: {
            operationType,
            emailProvider: 'resend',
            errorCode: smtpResult.errorCode || 'UNVERIFIED_SENDER_DOMAIN',
            errorMessage: `${sanitizeEmailErrorMessage(res.bodyText)} Fallback SMTP failed: ${smtpResult.error}`,
            providerMessageId: null,
            attemptTimestamp,
            submissionStatus: 'failed',
            retryCount: attempt - 1,
          },
        };
      }

      lastRawErr = res.bodyText
        ? `resend_http_${res.status}: ${res.bodyText.slice(0, 220)}`
        : `resend_http_${res.status}`;
      // Do not retry deterministic 4xx client/auth/domain errors
      if (!isTransientResendStatus(res.status) || attempt >= maxAttempts) {
        return buildFailure('resend', lastRawErr, attempt - 1);
      }
    } catch (err) {
      const isTimeout =
        err instanceof Error &&
        (err.name === 'AbortError' ||
          err.message.toLowerCase().includes('abort'));
      lastRawErr = isTimeout ? 'provider_timeout' : 'provider_request_failed';
      if (attempt >= maxAttempts) {
        return buildFailure('resend', lastRawErr, attempt - 1);
      }
    }
    if (backoffMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, backoffMs * attempt));
    }
  }

  return buildFailure('resend', lastRawErr, maxAttempts - 1);
}
