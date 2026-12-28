import { randomInt } from 'node:crypto';

const UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const LOWER = 'abcdefghijkmnopqrstuvwxyz';
const DIGITS = '23456789';
const SYMBOLS = '!@#$%&*?';
const ALL_CHARS = UPPER + LOWER + DIGITS + SYMBOLS;

const COMMON_PASSWORDS = new Set([
  'password1234',
  'password12345',
  'password@123',
  '123456789012',
  '1234567890123',
  'qwertyuiop12',
  'qwerty123456',
  'admin1234567',
  'welcome12345',
  'janavignanam',
  'janavignanam123',
  'letmein12345',
  'changeme1234',
  'Passw0rd!234',
]);

export function generateTemporaryPassword(
  length = 18,
  avoidTokens: string[] = [],
): string {
  const safeLen = Math.max(16, length);
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const chars: string[] = [
      UPPER[randomInt(UPPER.length)],
      LOWER[randomInt(LOWER.length)],
      DIGITS[randomInt(DIGITS.length)],
      SYMBOLS[randomInt(SYMBOLS.length)],
    ];
    while (chars.length < safeLen) {
      chars.push(ALL_CHARS[randomInt(ALL_CHARS.length)]);
    }
    for (let i = chars.length - 1; i > 0; i -= 1) {
      const j = randomInt(i + 1);
      const tmp = chars[i];
      chars[i] = chars[j];
      chars[j] = tmp;
    }
    const candidate = chars.join('');
    const lower = candidate.toLowerCase();
    const leaksToken = avoidTokens
      .map((t) => t.trim().toLowerCase())
      .filter((t) => t.length >= 3)
      .some((t) => lower.includes(t));
    if (!leaksToken) return candidate;
  }
  return Array.from({ length: safeLen }, () => ALL_CHARS[randomInt(ALL_CHARS.length)]).join('');
}

export function validateNewPasswordStrength(
  newPassword: string,
  options: {
    temporaryPassword?: string;
    email?: string;
    name?: string;
  } = {},
): { valid: boolean; error?: string } {
  if (typeof newPassword !== 'string') {
    return { valid: false, error: 'New password is required.' };
  }
  if (newPassword.length < 12) {
    return {
      valid: false,
      error: 'New password must be at least 12 characters long.',
    };
  }
  if (newPassword.length > 256) {
    return {
      valid: false,
      error: 'New password exceeds maximum supported length (256 characters).',
    };
  }
  if (!newPassword.trim() || /^\s|\s$/.test(newPassword) && newPassword.trim().length < 12) {
    return {
      valid: false,
      error: 'Password cannot consist solely of whitespace.',
    };
  }
  if (
    options.temporaryPassword &&
    newPassword === options.temporaryPassword
  ) {
    return {
      valid: false,
      error: 'New password cannot be the same as your temporary password.',
    };
  }

  const lower = newPassword.toLowerCase();
  if (COMMON_PASSWORDS.has(lower)) {
    return {
      valid: false,
      error: 'This password is too common. Choose a stronger, unique password or passphrase.',
    };
  }

  if (/^(.)\1+$/.test(newPassword)) {
    return {
      valid: false,
      error: 'Password cannot consist of repeated identical characters.',
    };
  }

  if (options.email) {
    const localPart = options.email.split('@')[0]?.trim().toLowerCase() || '';
    if (localPart.length >= 4 && lower.includes(localPart)) {
      return {
        valid: false,
        error: 'Password must not contain your email address.',
      };
    }
  }

  if (options.name) {
    const parts = options.name
      .toLowerCase()
      .split(/\s+/)
      .filter((p) => p.length >= 4);
    if (parts.some((p) => lower.includes(p))) {
      return {
        valid: false,
        error: 'Password must not contain your name.',
      };
    }
  }

  // Passphrases >= 16 chars are accepted cleanly; 12-15 char passwords need at least 3 character classes
  if (newPassword.length < 16) {
    let classes = 0;
    if (/[a-z]/.test(newPassword)) classes += 1;
    if (/[A-Z]/.test(newPassword)) classes += 1;
    if (/[0-9]/.test(newPassword)) classes += 1;
    if (/[^A-Za-z0-9]/.test(newPassword)) classes += 1;
    if (classes < 3) {
      return {
        valid: false,
        error:
          'Passwords under 16 characters must include at least 3 of: uppercase, lowercase, number, and symbol.',
      };
    }
  }

  return { valid: true };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildWelcomeCredentialEmail(params: {
  fullName: string;
  designation: string;
  roleName: string;
  email: string;
  temporaryPassword: string;
  loginUrl: string;
}): { subject: string; text: string; html: string } {
  const fullName = params.fullName.trim() || 'User';
  const designation = params.designation.trim() || 'Staff Member';
  const role = params.roleName.trim() || 'Staff';
  const loginEmail = params.email.trim().toLowerCase();
  const loginUrl = params.loginUrl.trim() || 'https://janavignanam-three.vercel.app';
  const tempPass = params.temporaryPassword;

  const subject = 'Your JanaVignanam Account Has Been Created';

  const text = [
    `Dear ${fullName},`,
    '',
    'Welcome to JanaVignanam.',
    '',
    'Your official account has been successfully created by your authorized office administrator.',
    '',
    'Your account details are provided below:',
    '',
    `Full Name: ${fullName}`,
    '',
    `Designation: ${designation}`,
    '',
    `Assigned Role: ${role}`,
    '',
    `Login Email: ${loginEmail}`,
    '',
    `Temporary Password: ${tempPass}`,
    '',
    'Password Validity: 24 Hours',
    '',
    'Login Portal:',
    '',
    loginUrl,
    '',
    'For security purposes, you are required to change your temporary password during your first login before accessing the dashboard.',
    '',
    'Your account access is restricted according to the roles, permissions and geographical access assigned by your administrator.',
    '',
    'Please keep your login credentials confidential.',
    '',
    'Regards,',
    '',
    'JanaVignanam Administration',
    '',
    'This is an automatically generated email. Do not share your login credentials with anyone.',
  ].join('\n');

  const html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8" /><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:24px;background-color:#0b0b0c;font-family:Arial,Helvetica,sans-serif;color:#f4f4f5;">
  <div style="max-width:600px;margin:0 auto;background-color:#141416;border:1px solid #eab308;border-radius:12px;overflow:hidden;">
    <div style="background-color:#0a0a0b;padding:20px 24px;border-bottom:2px solid #eab308;">
      <div style="display:inline-block;background-color:#eab308;color:#0a0a0b;font-weight:700;padding:6px 12px;border-radius:8px;font-size:14px;letter-spacing:0.5px;">JV</div>
      <span style="margin-left:10px;font-size:20px;font-weight:700;color:#eab308;vertical-align:middle;">JanaVignanam</span>
    </div>
    <div style="padding:24px;font-size:14px;line-height:1.6;color:#e4e4e7;">
      <p style="margin:0 0 12px;">Dear <strong>${escapeHtml(fullName)}</strong>,</p>
      <p style="margin:0 0 12px;">Welcome to JanaVignanam.</p>
      <p style="margin:0 0 16px;">Your official account has been successfully created by your authorized office administrator.</p>
      <p style="margin:0 0 12px;font-weight:600;color:#eab308;">Your account details are provided below:</p>
      <table role="presentation" style="width:100%;border-collapse:collapse;background-color:#0a0a0b;border:1px solid #27272a;border-radius:8px;margin-bottom:18px;">
        <tr><td style="padding:10px 14px;color:#a1a1aa;border-bottom:1px solid #27272a;width:42%;">Full Name</td><td style="padding:10px 14px;color:#ffffff;font-weight:600;border-bottom:1px solid #27272a;">${escapeHtml(fullName)}</td></tr>
        <tr><td style="padding:10px 14px;color:#a1a1aa;border-bottom:1px solid #27272a;">Designation</td><td style="padding:10px 14px;color:#ffffff;border-bottom:1px solid #27272a;">${escapeHtml(designation)}</td></tr>
        <tr><td style="padding:10px 14px;color:#a1a1aa;border-bottom:1px solid #27272a;">Assigned Role</td><td style="padding:10px 14px;color:#eab308;font-weight:600;border-bottom:1px solid #27272a;">${escapeHtml(role)}</td></tr>
        <tr><td style="padding:10px 14px;color:#a1a1aa;border-bottom:1px solid #27272a;">Login Email</td><td style="padding:10px 14px;color:#ffffff;border-bottom:1px solid #27272a;">${escapeHtml(loginEmail)}</td></tr>
        <tr><td style="padding:10px 14px;color:#a1a1aa;border-bottom:1px solid #27272a;">Temporary Password</td><td style="padding:10px 14px;color:#facc15;font-family:Consolas,Monaco,monospace;font-size:15px;font-weight:700;letter-spacing:0.5px;border-bottom:1px solid #27272a;">${escapeHtml(tempPass)}</td></tr>
        <tr><td style="padding:10px 14px;color:#a1a1aa;">Password Validity</td><td style="padding:10px 14px;color:#ffffff;font-weight:600;">24 Hours</td></tr>
      </table>
      <p style="margin:0 0 8px;font-weight:600;color:#eab308;">Login Portal:</p>
      <p style="margin:0 0 18px;">
        <a href="${escapeHtml(loginUrl)}" style="display:inline-block;background-color:#eab308;color:#0a0a0b;text-decoration:none;font-weight:700;padding:11px 20px;border-radius:8px;">Open Login Portal</a>
      </p>
      <p style="margin:0 0 12px;color:#a1a1aa;font-size:12px;">${escapeHtml(loginUrl)}</p>
      <p style="margin:0 0 12px;">For security purposes, you are required to change your temporary password during your first login before accessing the dashboard.</p>
      <p style="margin:0 0 12px;">Your account access is restricted according to the roles, permissions and geographical access assigned by your administrator.</p>
      <p style="margin:0 0 18px;">Please keep your login credentials confidential.</p>
      <p style="margin:0 0 4px;">Regards,</p>
      <p style="margin:0 0 16px;font-weight:700;color:#eab308;">JanaVignanam Administration</p>
      <p style="margin:0;padding-top:12px;border-top:1px solid #27272a;font-size:11px;color:#71717a;">This is an automatically generated email. Do not share your login credentials with anyone.</p>
    </div>
  </div>
</body>
</html>`;

  return { subject, text, html };
}
