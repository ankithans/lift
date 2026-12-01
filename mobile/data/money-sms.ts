export const SMS_SENDERS = [
  'HDFCBK',
  'HDFCBN',
  'HDFCCC',
  'HDFCSL',
  'ICICIB',
  'ICICIT',
  'ICICIO',
  'ICICRD',
  'SBIUPI',
  'SBIINB',
  'ATMSBI',
  'SBIPSG',
  'CBSSBI',
  'SBICRD',
  'SBIBNK',
  'SBMSMS',
  'AXISBK',
  'AXISMR',
  'AXISBN',
  'AXISCC',
  'KOTAKB',
  'KOTKBK',
  'KOTAK',
  'PAYTMB',
  'PYTMBK',
  'IPAYTM',
  'PHONPE',
  'PHNEPE',
  'GPAYIN',
  'GOOGPY',
];

export const SMS_BODY_BANKS = String.raw`\bhdfc\s*bank\b|\bicici\s*bank\b|\bsbi\b|\bstate bank of india\b|\baxis\s*bank\b|\bkotak\b|\bpaytm payments bank\b`;

const OTP =
  /\b(otp|one[- ]time (pass(word|code)|pin)|verification code|do not share (it|this|the code)|is your (code|pin))\b/i;
const NOT_YET =
  /\b(will be (debited|deducted|charged)|is due|due (on|by|date)|min(imum)? (amt|amount) due|total (amt|amount) due|has requested|requested (money|rs|inr|₹)|collect request|payment request|mandate (has been )?(created|registered|set up)|autopay (has been )?(set up|registered|activated)|is scheduled|declined|has failed|was unsuccessful|could not be processed|not processed)\b/i;
const PROMO =
  /\b(pre-?approved|offer|apply now|click here to apply|get (a )?loan|loan of up to|limit (increase|upgrade)|eligible for|cashback of up to|win |voucher)\b/i;
const MOVED =
  /\b(debited|credited|spent|sent|received|paid|withdrawn|withdrawal|deposited|transferred|purchase|refund(ed)?|reversed|txn of|transaction of)\b/i;
const MONEY = /(?:rs\.?|inr|₹)\s*[\d,]+(?:\.\d+)?|\b(?:debited|credited) (?:by|with|for) [\d,]+(?:\.\d+)?/i;

export function smsHeader(sender: string): string {
  return sender
    .trim()
    .toUpperCase()
    .replace(/^[A-Z]{2}-/, '')
    .replace(/-[A-Z]$/, '')
    .replace(/[^A-Z0-9]/g, '');
}

export function looksLikeMoney(body: string): boolean {
  const text = body.replace(/\s+/g, ' ').trim();
  if (OTP.test(text) || !MONEY.test(text) || !MOVED.test(text) || NOT_YET.test(text)) return false;
  return !(PROMO.test(text) && !/\b(debited|credited|spent)\b/i.test(text));
}

export function isBankAlert(sender: string, body: string): boolean {
  const fromBank = SMS_SENDERS.includes(smsHeader(sender)) || new RegExp(SMS_BODY_BANKS, 'i').test(body);
  return fromBank && looksLikeMoney(body);
}
