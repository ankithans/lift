import { Email } from '@convex-dev/auth/providers/Email';
import { BRAND } from '../lib/brand';
import { fail } from '../lib/util';

const CODE_MINUTES = 15;

export function sixDigits(): string {
  const limit = 4_000_000_000;
  for (;;) {
    const [n] = crypto.getRandomValues(new Uint32Array(1));
    if (n < limit) return String(n % 1_000_000).padStart(6, '0');
  }
}

export const emailCodesOn = () => Boolean(process.env.AUTH_RESEND_KEY);

type Message = { to: string; subject: string; text: string; html: string };

export async function sendEmail(message: Message): Promise<void> {
  const key = process.env.AUTH_RESEND_KEY;
  if (!key) fail('Email codes are not set up on this server yet. Sign in with Apple or Google, or try again later.');
  const from = process.env.AUTH_EMAIL_FROM || `${BRAND} <onboarding@resend.dev>`;
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from, ...message }),
  });
  if (!response.ok) fail('We could not send the email just now. Check the address and try again in a minute.');
}

const escape = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

function codeEmail(to: string, code: string, purpose: 'verify' | 'reset'): Message {
  const ask =
    purpose === 'verify'
      ? `Enter this code in ${BRAND} to finish creating your account.`
      : `Enter this code in ${BRAND} with your new password.`;
  const tail = `It works for ${CODE_MINUTES} minutes. If you didn't ask for it, ignore this email: nothing changes without the code.`;
  return {
    to,
    subject: purpose === 'verify' ? `${code} is your ${BRAND} code` : `${code} resets your ${BRAND} password`,
    text: `${code}\n\n${ask}\n\n${tail}\n`,
    html:
      `<div style="font-family:-apple-system,Segoe UI,Inter,sans-serif;font-size:16px;line-height:1.5;color:#111">` +
      `<p>${escape(ask)}</p>` +
      `<p style="font-size:32px;font-weight:700;letter-spacing:0.2em;margin:24px 0">${code}</p>` +
      `<p style="color:#555">${escape(tail)}</p></div>`,
  };
}

function codeProvider(id: string, purpose: 'verify' | 'reset') {
  return Email({
    id,
    maxAge: CODE_MINUTES * 60,
    generateVerificationToken: async () => sixDigits(),
    sendVerificationRequest: async ({ identifier, token }) => {
      await sendEmail(codeEmail(identifier, token, purpose));
    },
  });
}

export const verifyEmail = codeProvider('email-code', 'verify');
export const resetEmail = codeProvider('password-reset', 'reset');
