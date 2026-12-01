import { v } from 'convex/values';
import { internal } from '../_generated/api';
import { access } from '../lib/access';
import { defineAction, defineMutation, defineQuery } from '../lib/commands';
import { randomUrlSafe, sha256Hex } from '../lib/crypto';
import { DAY_MS, INSTITUTION_NAMES } from '../money/store';
import { aiAvailable } from '../money/ai';
import { ingest, MAX_BATCH } from '../money/ingest';
import { captureOf } from '../moneyCapture';

const MONEY = access('money', 'read');
const APP_ONLY = access('money', 'none');

export const ALERT_KEY_PREFIX = 'lsms_';
export const FIRST_SCAN_DAYS = 7;

const countsV = v.object({
  added: v.number(),
  review: v.number(),
  duplicate: v.number(),
  unread: v.number(),
  ignored: v.number(),
});

const BANK_NAMES: Record<string, string> = { ...INSTITUTION_NAMES, other: 'Bank' };

export const alertEndpoint = () => {
  const site = (process.env.CONVEX_SITE_URL ?? '').replace(/\/$/, '');
  return site === '' ? '' : `${site}/money/alerts`;
};

export const getAlertCapture = defineQuery(MONEY, {
  name: 'get_alert_capture',
  description:
    "How bank SMS alerts reach the person's money: whether Android SMS capture and the iPhone Shortcut are on, whether clear alerts are added straight away, and the last 30 days of alerts (bank, amount in integer paise, what happened to each: added, waiting for review, already there, or unreadable). Never shows a message's text or the Shortcut's key.",
  args: {},
  returns: v.object({
    android: v.boolean(),
    shortcut: v.boolean(),
    keyHint: v.string(),
    keyAt: v.number(),
    autoAdd: v.boolean(),
    aiAssist: v.boolean(),
    aiAvailable: v.boolean(),
    endpoint: v.string(),
    lastAt: v.number(),
    scanFrom: v.number(),
    counts: v.object({ added: v.number(), review: v.number(), duplicate: v.number(), unread: v.number() }),
    recent: v.array(
      v.object({
        id: v.string(),
        bank: v.string(),
        via: v.string(),
        status: v.string(),
        amountPaise: v.number(),
        direction: v.string(),
        date: v.string(),
        receivedAt: v.number(),
        transactionId: v.string(),
      }),
    ),
  }),
  run: async (ctx, { userId }) => {
    const row = await captureOf(ctx, userId);
    const since = Date.now() - 30 * DAY_MS;
    const alerts = await ctx.db
      .query('moneyAlerts')
      .withIndex('by_userId_and_createdAt', (q) => q.eq('userId', userId).gte('createdAt', since))
      .order('desc')
      .take(500);
    const counts = { added: 0, review: 0, duplicate: 0, unread: 0 };
    for (const a of alerts) {
      if (a.status === 'added' || a.status === 'confirmed') counts.added++;
      else if (a.status === 'review') counts.review++;
      else if (a.status === 'duplicate') counts.duplicate++;
      else if (a.status === 'unread') counts.unread++;
    }
    return {
      android: row?.android === true,
      shortcut: row?.tokenHash !== undefined,
      keyHint: row?.tokenHint ?? '',
      keyAt: row?.tokenAt ?? 0,
      autoAdd: row?.autoAdd ?? true,
      aiAssist: row?.aiAssist === true,
      aiAvailable: aiAvailable(),
      endpoint: alertEndpoint(),
      lastAt: row?.lastAt ?? 0,
      scanFrom: row?.scannedTo ?? Date.now() - FIRST_SCAN_DAYS * DAY_MS,
      counts,
      recent: alerts.slice(0, 20).map((a) => ({
        id: a._id,
        bank: BANK_NAMES[a.bank] ?? 'Bank',
        via: a.via,
        status: a.status,
        amountPaise: a.amountPaise ?? 0,
        direction: a.direction ?? '',
        date: a.date ?? '',
        receivedAt: a.receivedAt,
        transactionId: a.transactionId ?? '',
      })),
    };
  },
  summarize: () => 'looked at how your bank alerts reach Lift',
});

export const setAlertCapture = defineMutation(APP_ONLY, {
  name: 'set_alert_capture',
  description:
    'Turn Android SMS capture on or off, stop the iPhone Shortcut (its key stops working at once), choose whether clear alerts are added straight away or all wait for review, and whether AI may read alerts Lift’s own rules don’t know (the text, with long numbers masked, goes to Anthropic).',
  args: {
    android: v.optional(v.boolean()),
    stopShortcut: v.optional(v.boolean()),
    autoAdd: v.optional(v.boolean()),
    aiAssist: v.optional(v.boolean()),
  },
  returns: v.null(),
  run: async (ctx, { userId }, a) => {
    const row = await captureOf(ctx, userId);
    const now = Date.now();
    const patch = {
      ...(a.android !== undefined ? { android: a.android } : {}),
      ...(a.stopShortcut ? { tokenHash: undefined, tokenHint: undefined, tokenAt: undefined } : {}),
      ...(a.autoAdd !== undefined ? { autoAdd: a.autoAdd } : {}),
      ...(a.aiAssist !== undefined ? { aiAssist: a.aiAssist } : {}),
    };
    const firstScan = a.android === true && !row?.scannedTo ? { scannedTo: now - FIRST_SCAN_DAYS * DAY_MS } : {};
    if (row) await ctx.db.patch(row._id, { ...patch, ...firstScan });
    else
      await ctx.db.insert('moneyCapture', {
        userId,
        android: a.android === true,
        autoAdd: a.autoAdd ?? true,
        aiAssist: a.aiAssist === true,
        createdAt: now,
        ...firstScan,
      });
    return null;
  },
});

export const createAlertKey = defineAction(APP_ONLY, {
  name: 'create_alert_key',
  description:
    'Make the key the iPhone Shortcut sends bank SMS alerts with. It is shown once and never stored; making a new one stops the old one.',
  args: {},
  returns: v.object({ key: v.string(), endpoint: v.string() }),
  run: async (ctx, { userId }) => {
    const key = `${ALERT_KEY_PREFIX}${randomUrlSafe(24)}`;
    await ctx.runMutation(internal.moneyCapture.storeKey, {
      userId,
      tokenHash: await sha256Hex(key),
      tokenHint: key.slice(-4),
    });
    return { key, endpoint: alertEndpoint() };
  },
});

export const captureAlerts = defineAction(APP_ONLY, {
  name: 'capture_alerts',
  description: `Bank SMS alerts the Android app found on the phone (at most ${MAX_BATCH} at a time; only messages from known bank senders that look like a transaction). Each is read, matched against what is already there, and added or left for review. The text is never kept.`,
  args: {
    messages: v.array(v.object({ sender: v.string(), body: v.string(), receivedAt: v.number() })),
    scannedTo: v.optional(v.number()),
  },
  returns: countsV,
  run: async (ctx, { userId }, a) => await ingest(ctx, userId, 'android', a.messages, a.scannedTo),
});
