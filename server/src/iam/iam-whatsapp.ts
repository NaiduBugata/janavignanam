import { type ConfigService } from '@nestjs/config';
import {
  fetchMetaTemplateStatus,
  sendTemplateWithUrlButton,
  sendTextMessage,
  WhatsAppSendError,
} from '../whatsapp/whatsapp.send';

export type WhatsAppDeliveryStatus =
  | 'not_configured'
  | 'pending'
  | 'awaiting_template_approval'
  | 'submitted'
  | 'sent'
  | 'delivered'
  | 'read'
  | 'failed'
  | 'expired';

export interface WhatsAppDeliveryResult {
  submitted: boolean;
  status: WhatsAppDeliveryStatus;
  messageId: string | null;
  templateName: string;
  templateStatus: string | null;
  usedWindowMode: 'template' | 'session_text' | 'none';
  error: string | null;
  attemptTimestamp: string;
}

const DEFAULT_IAM_TEMPLATE = 'jv_iam_account_activation';
const DEFAULT_IAM_TEMPLATE_LANG = 'en';

function resolveEnv(
  env: NodeJS.ProcessEnv,
  config: ConfigService | undefined,
  key: string,
): string {
  const raw = (env[key] || '').trim();
  if (raw) return raw;
  if (config) {
    const val = config.get<unknown>(key);
    if (typeof val === 'string' && val.trim()) return val.trim();
  }
  return '';
}

export function resolveDeliveryChannel(
  config?: ConfigService,
  env: NodeJS.ProcessEnv = process.env,
): 'whatsapp' | 'email' {
  const raw = (
    resolveEnv(env, config, 'IAM_CREDENTIAL_DELIVERY_CHANNEL') || 'whatsapp'
  ).toLowerCase();
  return raw === 'email' ? 'email' : 'whatsapp';
}

export function resolveActivationExpiryHours(
  config?: ConfigService,
  env: NodeJS.ProcessEnv = process.env,
): number {
  const parsed = Number(
    resolveEnv(env, config, 'IAM_ACTIVATION_EXPIRY_HOURS') || '24',
  );
  return Number.isFinite(parsed) && parsed > 0 ? Math.min(72, parsed) : 24;
}

/**
 * Normalizes a staff mobile number into Meta Cloud API digit format (defaulting
 * valid 10-digit Indian mobile numbers `[6-9]XXXXXXXXX` to `91...`), while
 * supporting explicit international country codes (8-15 E.164 digits).
 */
export function normalizeWhatsAppNumber(raw: unknown): {
  valid: boolean;
  e164Digits: string;
  masked: string;
  error?: string;
} {
  const input = typeof raw === 'string' ? raw.trim() : '';
  if (!input) {
    return {
      valid: false,
      e164Digits: '',
      masked: '',
      error: 'WhatsApp Mobile Number is required.',
    };
  }

  let digits = input.replace(/[^\d+]/g, '');
  const hasPlus = digits.startsWith('+');
  digits = digits.replace(/\+/g, '').replace(/^00/, '');

  if (!digits || !/^\d+$/.test(digits)) {
    return {
      valid: false,
      e164Digits: '',
      masked: '',
      error: 'Enter a valid WhatsApp mobile number.',
    };
  }

  // Strip leading trunk 0 on local 11-digit Indian number `09876543210`
  if (!hasPlus && digits.length === 11 && digits.startsWith('0')) {
    digits = digits.slice(1);
  }

  if (!hasPlus && digits.length === 10) {
    if (!/^[6-9]\d{9}$/.test(digits)) {
      return {
        valid: false,
        e164Digits: '',
        masked: '',
        error:
          '10-digit Indian mobile numbers must start with 6, 7, 8, or 9. Include country code (e.g. +1...) for international numbers.',
      };
    }
    digits = `91${digits}`;
  } else if (hasPlus && digits.length === 10 && /^[6-9]\d{9}$/.test(digits)) {
    // Handles accidental "+9876543210" missing 91 vs valid US "+1..." (US starts with 1, so only if 10 digits without country code)
    return {
      valid: false,
      e164Digits: '',
      masked: '',
      error:
        'Include the full country code after + (for India use +91 followed by 10 digits).',
    };
  }

  if (digits.length < 8 || digits.length > 15 || digits.startsWith('0')) {
    return {
      valid: false,
      e164Digits: '',
      masked: '',
      error:
        'WhatsApp number must be 8–15 digits including country code (e.g., +919876543210).',
    };
  }

  if (/^(\d)\1{7,}$/.test(digits) || digits === '911234567890') {
    return {
      valid: false,
      e164Digits: '',
      masked: '',
      error: 'Placeholder or repeated digit phone numbers are not permitted.',
    };
  }

  return {
    valid: true,
    e164Digits: digits,
    masked: maskWhatsAppNumber(digits),
  };
}

export function maskWhatsAppNumber(raw: unknown): string {
  const digits = typeof raw === 'string' ? raw.replace(/\D/g, '') : '';
  if (!digits) return '';
  if (digits.length <= 4) return '••••';
  if (digits.startsWith('91') && digits.length === 12) {
    return `+91 ••••••${digits.slice(-4)}`;
  }
  return `+${digits.slice(0, 2)}${'•'.repeat(Math.max(4, digits.length - 6))}${digits.slice(-4)}`;
}

export function scrubWhatsAppError(raw: unknown, secretToken = ''): string {
  let msg =
    typeof raw === 'string'
      ? raw.trim()
      : raw instanceof Error
        ? raw.message.trim()
        : 'WhatsApp delivery failed.';
  if (secretToken) {
    msg = msg.split(secretToken).join('[REDACTED_TOKEN]');
  }
  return msg
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(/EAA[A-Za-z0-9]{10,}/g, '[REDACTED_META_TOKEN]')
    .replace(/\/activate-account\/[^\s"'<>]+/g, '/activate-account/[REDACTED]')
    .slice(0, 300);
}

export function buildOpenWindowActivationText(params: {
  fullName: string;
  email: string;
  roleName: string;
  activationUrl: string;
}): string {
  return [
    `Dear ${params.fullName},`,
    '',
    'Your JanaVignanam account has been created successfully by your authorized administrator.',
    '',
    `Registered Email: ${params.email}`,
    `Assigned Role: ${params.roleName}`,
    '',
    'Please activate your account and set your password using the secure link below:',
    params.activationUrl,
    '',
    'This activation link is valid for 24 hours and can be used only once.',
    'If you did not expect this account, please contact your administrator.',
    '',
    'Regards,',
    'JanaVignanam Administration',
  ].join('\n');
}

export async function deliverIamWhatsAppActivation(params: {
  recipientNumber: string;
  fullName: string;
  email: string;
  roleName: string;
  activationToken: string;
  activationUrl: string;
  hasOpen24hWindow: boolean;
  config?: ConfigService;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
}): Promise<WhatsAppDeliveryResult> {
  const env = params.env || process.env;
  const fetchImpl = params.fetchImpl || fetch;
  const attemptTimestamp = new Date().toISOString();
  const templateName =
    resolveEnv(env, params.config, 'WHATSAPP_IAM_TEMPLATE_NAME') ||
    DEFAULT_IAM_TEMPLATE;
  const templateLanguage =
    resolveEnv(env, params.config, 'WHATSAPP_IAM_TEMPLATE_LANGUAGE') ||
    DEFAULT_IAM_TEMPLATE_LANG;

  const effectiveEnv: NodeJS.ProcessEnv = {
    ...env,
    WHATSAPP_ENABLED:
      resolveEnv(env, params.config, 'WHATSAPP_ENABLED') ||
      env.WHATSAPP_ENABLED,
    WHATSAPP_ACCESS_TOKEN:
      resolveEnv(env, params.config, 'WHATSAPP_ACCESS_TOKEN') ||
      env.WHATSAPP_ACCESS_TOKEN,
    WHATSAPP_PHONE_NUMBER_ID:
      resolveEnv(env, params.config, 'WHATSAPP_PHONE_NUMBER_ID') ||
      env.WHATSAPP_PHONE_NUMBER_ID,
    WHATSAPP_BUSINESS_ACCOUNT_ID:
      resolveEnv(env, params.config, 'WHATSAPP_BUSINESS_ACCOUNT_ID') ||
      env.WHATSAPP_BUSINESS_ACCOUNT_ID,
    WHATSAPP_WABA_ID:
      resolveEnv(env, params.config, 'WHATSAPP_WABA_ID') ||
      env.WHATSAPP_WABA_ID,
    WHATSAPP_GRAPH_API_VERSION:
      resolveEnv(env, params.config, 'WHATSAPP_GRAPH_API_VERSION') ||
      env.WHATSAPP_GRAPH_API_VERSION,
  };

  const enabled = ['1', 'true', 'yes', 'on'].includes(
    (effectiveEnv.WHATSAPP_ENABLED || '').trim().toLowerCase(),
  );
  if (!enabled) {
    return {
      submitted: false,
      status: 'failed',
      messageId: null,
      templateName,
      templateStatus: null,
      usedWindowMode: 'none',
      error:
        'WhatsApp delivery is disabled on the server (WHATSAPP_ENABLED is not enabled).',
      attemptTimestamp,
    };
  }
  if (
    !(effectiveEnv.WHATSAPP_ACCESS_TOKEN || '').trim() ||
    !(effectiveEnv.WHATSAPP_PHONE_NUMBER_ID || '').trim()
  ) {
    return {
      submitted: false,
      status: 'failed',
      messageId: null,
      templateName,
      templateStatus: null,
      usedWindowMode: 'none',
      error:
        'Meta WhatsApp credentials (WHATSAPP_ACCESS_TOKEN or WHATSAPP_PHONE_NUMBER_ID) are missing on the server.',
      attemptTimestamp,
    };
  }

  const normalizedPhone = normalizeWhatsAppNumber(params.recipientNumber);
  if (!normalizedPhone.valid) {
    return {
      submitted: false,
      status: 'failed',
      messageId: null,
      templateName,
      templateStatus: null,
      usedWindowMode: 'none',
      error: normalizedPhone.error || 'Invalid WhatsApp mobile number.',
      attemptTimestamp,
    };
  }

  try {
    const tpl = await fetchMetaTemplateStatus(
      templateName,
      templateLanguage,
      fetchImpl,
      effectiveEnv,
    );

    // Within an active 24h customer-care window, use permitted session messaging if template isn't approved yet
    if (params.hasOpen24hWindow && tpl.status !== 'APPROVED') {
      const textBody = buildOpenWindowActivationText({
        fullName: params.fullName,
        email: params.email,
        roleName: params.roleName,
        activationUrl: params.activationUrl,
      });
      const resp = await sendTextMessage(
        normalizedPhone.e164Digits,
        textBody,
        fetchImpl,
        effectiveEnv,
      );
      const messages = Array.isArray(resp.messages)
        ? (resp.messages as Array<Record<string, unknown>>)
        : [];
      const messageId =
        typeof messages[0]?.id === 'string' ? messages[0].id : null;
      return {
        submitted: true,
        status: 'submitted',
        messageId,
        templateName,
        templateStatus: tpl.status,
        usedWindowMode: 'session_text',
        error: null,
        attemptTimestamp,
      };
    }

    if (tpl.status === 'PENDING' || tpl.status === 'IN_APPEAL') {
      return {
        submitted: false,
        status: 'awaiting_template_approval',
        messageId: null,
        templateName,
        templateStatus: tpl.status,
        usedWindowMode: 'none',
        error:
          'WhatsApp account activation is temporarily unavailable because the onboarding template is awaiting Meta approval.',
        attemptTimestamp,
      };
    }

    if (tpl.status !== 'APPROVED') {
      const detail = tpl.found
        ? `Meta template "${templateName}" status is ${tpl.status || 'UNKNOWN'}${tpl.rejectedReason && tpl.rejectedReason !== 'NONE' ? ` (${tpl.rejectedReason})` : ''}.`
        : `Meta template "${templateName}" was not found or could not be verified on the WhatsApp Business Account.`;
      return {
        submitted: false,
        status: 'failed',
        messageId: null,
        templateName,
        templateStatus: tpl.status,
        usedWindowMode: 'none',
        error: detail,
        attemptTimestamp,
      };
    }

    const resp = await sendTemplateWithUrlButton(
      normalizedPhone.e164Digits,
      templateName,
      {
        language: templateLanguage,
        bodyParameters: [params.fullName, params.email, params.roleName],
        urlButtonToken: params.activationToken,
        fetchImpl,
        env: effectiveEnv,
      },
    );
    const messages = Array.isArray(resp.messages)
      ? (resp.messages as Array<Record<string, unknown>>)
      : [];
    const messageId =
      typeof messages[0]?.id === 'string' ? messages[0].id : null;
    return {
      submitted: true,
      status: 'submitted',
      messageId,
      templateName,
      templateStatus: tpl.status,
      usedWindowMode: 'template',
      error: null,
      attemptTimestamp,
    };
  } catch (err) {
    const rawMsg =
      err instanceof WhatsAppSendError || err instanceof Error
        ? err.message
        : 'WhatsApp delivery error';
    return {
      submitted: false,
      status: 'failed',
      messageId: null,
      templateName,
      templateStatus: null,
      usedWindowMode: 'none',
      error: scrubWhatsAppError(rawMsg, params.activationToken),
      attemptTimestamp,
    };
  }
}
