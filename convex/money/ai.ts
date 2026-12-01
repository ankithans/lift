import Anthropic from '@anthropic-ai/sdk';
import { parseAmount } from './amount';
import { maskText } from './merchant';
import { dateNear, type Alert, type Bank } from './sms';

export const AI_MODEL = 'claude-opus-5-5';

export const aiAvailable = () => Boolean(process.env.ANTHROPIC_API_KEY);

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['isTransaction', 'direction', 'amount', 'accountLast4', 'isCard', 'counterparty', 'date', 'channel'],
  properties: {
    isTransaction: {
      type: 'boolean',
      description:
        'True only when money already moved in or out of the account (not an OTP, offer, reminder, request or decline).',
    },
    direction: { type: 'string', enum: ['debit', 'credit'] },
    amount: {
      type: 'string',
      description: 'The amount that moved, digits and an optional decimal point, e.g. "1299.00".',
    },
    accountLast4: { type: 'string', description: 'The last 3 or 4 digits of the account or card, or "".' },
    isCard: { type: 'boolean' },
    counterparty: { type: 'string', description: 'Who was paid or who paid, as written, or "".' },
    date: { type: 'string', description: 'The transaction date as YYYY-MM-DD, or "" when the message has none.' },
    channel: { type: 'string', enum: ['upi', 'card', 'neft', 'imps', 'rtgs', 'atm', 'nach', 'other'] },
  },
} as const;

type Read = {
  isTransaction: boolean;
  direction: 'debit' | 'credit';
  amount: string;
  accountLast4: string;
  isCard: boolean;
  counterparty: string;
  date: string;
  channel: Alert['channel'];
};

const isRead = (x: unknown): x is Read => {
  if (typeof x !== 'object' || x === null) return false;
  const r = x as Record<string, unknown>;
  return (
    typeof r.isTransaction === 'boolean' &&
    (r.direction === 'debit' || r.direction === 'credit') &&
    typeof r.amount === 'string' &&
    typeof r.accountLast4 === 'string' &&
    typeof r.isCard === 'boolean' &&
    typeof r.counterparty === 'string' &&
    typeof r.date === 'string' &&
    typeof r.channel === 'string' &&
    (SCHEMA.properties.channel.enum as readonly string[]).includes(r.channel)
  );
};

export function forAi(body: string): string {
  return maskText(body.replace(/\s+/g, ' ').trim()).slice(0, 600);
}

export function alertFromRead(read: Read, bank: Bank, received: string): Alert | null {
  if (!read.isTransaction) return null;
  const amount = parseAmount(read.amount);
  if (!amount || amount.paise <= 0) return null;
  const last4 = /^\d{3,4}$/.test(read.accountLast4) ? read.accountLast4 : '';
  return {
    institution: bank,
    kind: read.isCard ? 'card' : 'bank',
    last4,
    direction: read.direction,
    amountPaise: amount.paise,
    date: dateNear(read.date || undefined, received),
    counterparty: read.counterparty.replace(/\s+/g, ' ').trim().slice(0, 80),
    channel: read.channel,
    parser: 'ai',
    confident: false,
  };
}

export async function readWithAi(body: string, bank: Bank, received: string): Promise<Alert | null> {
  const client = new Anthropic({ maxRetries: 1, timeout: 30_000 });
  const response = await client.beta.messages.create({
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    model: AI_MODEL,
    max_tokens: 1024,
    output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
    system:
      'You read one Indian bank or card SMS alert and report the transaction in it. Long numbers are masked. Report only what the message says.',
    messages: [{ role: 'user', content: `The message, received ${received}:\n\n${forAi(body)}` }],
  });
  if (response.stop_reason !== 'end_turn') return null;
  const text = response.content.find((b) => b.type === 'text')?.text ?? '';
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  return isRead(parsed) ? alertFromRead(parsed, bank, received) : null;
}
