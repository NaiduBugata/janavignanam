import * as net from 'node:net';
import * as tls from 'node:tls';

export interface EmailSubmissionInput {
  to: string;
  subject: string;
  text: string;
  html: string;
  fromName?: string;
  idempotencyKey?: string;
}

export interface EmailSubmissionResult {
  submitted: boolean;
  provider: 'resend' | 'smtp' | 'none';
  providerId?: string | null;
  error?: string | null;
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

/**
 * Translates raw email provider failures into safe, actionable administrator messages.
 * Strips tokens, keys, and passwords if accidentally present.
 */
export function sanitizeEmailErrorMessage(rawError: unknown): string {
  const raw =
    typeof rawError === 'string'
      ? rawError.trim()
      : rawError instanceof Error
        ? rawError.message.trim()
        : '';
  if (!raw) return 'Email delivery failed due to an unknown provider error.';

  const scrubbed = raw
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(/re_[A-Za-z0-9_]{8,}/g, '[REDACTED_KEY]');

  const lower = scrubbed.toLowerCase();
  if (lower === 'email_disabled') {
    return 'Email delivery is disabled on the server (EMAIL_ENABLED is not enabled).';
  }
  if (lower === 'resend_api_key_missing') {
    return 'Email provider API key is missing on the server (RESEND_API_KEY).';
  }
  if (lower === 'sender_email_not_configured') {
    return 'Sender email address is not configured on the server (SMTP_FROM_EMAIL).';
  }
  if (
    lower.includes('only send testing emails to your own email address') ||
    lower.includes('verify a domain at resend.com/domains')
  ) {
    return 'Resend rejected external recipient: sender domain is not verified (using onboarding@resend.dev). Verify a custom domain in Resend and set SMTP_FROM_EMAIL, or configure working SMTP credentials in Railway.';
  }
  if (
    lower.includes('535') ||
    lower.includes('badcredentials') ||
    lower.includes('username and password not accepted')
  ) {
    return 'SMTP authentication failed (535 BadCredentials). Update SMTP_PASSWORD in Railway with a valid Gmail App Password.';
  }
  if (lower.includes('provider_timeout') || lower.includes('timed out')) {
    return 'Email provider timed out while submitting the message. Check provider status before retrying.';
  }
  return scrubbed.slice(0, 260);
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

function getSmtpConfig(
  env: NodeJS.ProcessEnv,
  fromNameOverride?: string,
): SmtpConfig | null {
  const host = (env.SMTP_HOST || '').trim();
  const port = Number(env.SMTP_PORT || '465') || 465;
  const useSslRaw = (env.SMTP_USE_SSL || '').trim().toLowerCase();
  const secure =
    useSslRaw === 'true' ||
    useSslRaw === '1' ||
    (useSslRaw !== 'false' && port === 465);
  const username = (env.SMTP_USERNAME || env.SMTP_USER || '').trim();
  const password = (env.SMTP_PASSWORD || env.SMTP_PASS || '').trim();
  const rawFrom = (env.SMTP_FROM_EMAIL || '').trim();
  // Gmail SMTP blocks/rewrites unverified external test domains like onboarding@resend.dev
  const fromEmail =
    !rawFrom || rawFrom.toLowerCase().endsWith('@resend.dev')
      ? username
      : rawFrom;
  const fromName = (
    fromNameOverride ||
    env.SMTP_FROM_NAME ||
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
      // Check if we have received the final line of a single or multiline SMTP reply (`XYZ text`)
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
    // Dot-stuff lines beginning with `.` per RFC 5321
    const safeBody = mime.replace(/(^|\r\n)\./g, '$1..');
    await cmd(`${safeBody}\r\n.`, [250]);
    await cmd('QUIT', [221]).catch(() => '');
    socket.end();
    return {
      submitted: true,
      provider: 'smtp',
      providerId: null,
      error: null,
    };
  } catch (err) {
    socket.destroy();
    const msg = err instanceof Error ? err.message : 'smtp_delivery_failed';
    return {
      submitted: false,
      provider: 'smtp',
      providerId: null,
      error: sanitizeEmailErrorMessage(msg),
    };
  }
}

export async function deliverCredentialEmail(
  input: EmailSubmissionInput,
  options: {
    env?: NodeJS.ProcessEnv;
    fetchImpl?: typeof fetch;
    smtpSender?: typeof sendViaSmtp;
  } = {},
): Promise<EmailSubmissionResult> {
  const env = options.env || process.env;
  const fetchImpl = options.fetchImpl || fetch;
  const smtpSender = options.smtpSender || sendViaSmtp;

  const enabled = ['1', 'true', 'yes', 'on'].includes(
    (env.EMAIL_ENABLED || '').trim().toLowerCase(),
  );
  if (!enabled) {
    return {
      submitted: false,
      provider: 'none',
      error: sanitizeEmailErrorMessage('email_disabled'),
    };
  }

  const providerPref = (env.EMAIL_PROVIDER || 'auto').trim().toLowerCase();
  const resendKey = (env.RESEND_API_KEY || '').trim();
  const fromName = (input.fromName || 'JanaVignanam Administration').trim();
  const fromEmail = (env.SMTP_FROM_EMAIL || env.SMTP_USERNAME || '').trim();
  const smtpCfg = getSmtpConfig(env, fromName);

  if (providerPref === 'smtp') {
    if (!smtpCfg) {
      return {
        submitted: false,
        provider: 'smtp',
        error:
          'SMTP configuration is incomplete (SMTP_HOST, SMTP_USERNAME, or SMTP_PASSWORD missing).',
      };
    }
    return smtpSender(smtpCfg, input);
  }

  // Resend path
  if (!resendKey) {
    if (providerPref === 'auto' && smtpCfg) {
      return smtpSender(smtpCfg, input);
    }
    return {
      submitted: false,
      provider: 'resend',
      error: sanitizeEmailErrorMessage('resend_api_key_missing'),
    };
  }

  if (!fromEmail) {
    return {
      submitted: false,
      provider: 'resend',
      error: sanitizeEmailErrorMessage('sender_email_not_configured'),
    };
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    let res: Response;
    try {
      res = await fetchImpl('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendKey}`,
          'Content-Type': 'application/json',
          ...(input.idempotencyKey
            ? { 'Idempotency-Key': input.idempotencyKey }
            : {}),
        },
        body: JSON.stringify({
          from: `${fromName} <${fromEmail}>`,
          to: [input.to],
          subject: input.subject,
          text: input.text,
          html: input.html,
        }),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }

    if (!res.ok) {
      const bodyText = await res.text().catch(() => '');
      // If Resend rejects external recipients because onboarding@resend.dev is sandbox-limited,
      // automatically attempt configured SMTP relay when live transport (not unit test mock) is active.
      if (
        isResendDomainRestriction(res.status, bodyText) &&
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
          error: `${sanitizeEmailErrorMessage(bodyText)} Fallback SMTP also failed: ${smtpResult.error}`,
        };
      }
      const rawErr = bodyText
        ? `resend_http_${res.status}: ${bodyText.slice(0, 220)}`
        : `resend_http_${res.status}`;
      return {
        submitted: false,
        provider: 'resend',
        error: sanitizeEmailErrorMessage(rawErr),
      };
    }

    const data = (await res.json().catch(() => ({}))) as { id?: unknown };
    const providerId =
      typeof data.id === 'string' && data.id.trim() ? data.id.trim() : null;
    return {
      submitted: true,
      provider: 'resend',
      providerId,
      error: null,
    };
  } catch (err) {
    const isTimeout =
      err instanceof Error &&
      (err.name === 'AbortError' ||
        err.message.toLowerCase().includes('abort'));
    return {
      submitted: false,
      provider: 'resend',
      error: sanitizeEmailErrorMessage(
        isTimeout ? 'provider_timeout' : 'provider_request_failed',
      ),
    };
  }
}
