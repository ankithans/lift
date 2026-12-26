type Slot = { start: number; end: number };

/** Other calendar events, minus exact copies of a Lift block (e.g. the routine you used to add by hand). */
export const withoutCopies = <B extends Slot>(busy: B[], blocks: (Slot & { status: string })[]): B[] =>
  busy.filter((x) => !blocks.some((b) => b.status !== 'skipped' && b.start === x.start && b.end === x.end));

export function afterTick(day: { due: number; done: number; streak: number }, ticked: boolean) {
  const done = day.done + (ticked ? 1 : -1);
  const before = day.due > 0 && day.done === day.due;
  const allDone = day.due > 0 && done === day.due;
  const status: 'done' | 'partial' | 'empty' = allDone ? 'done' : done > 0 ? 'partial' : 'empty';
  return { done, allDone, status, streak: day.streak + Number(allDone) - Number(before) };
}

export type NotesKind = 'note' | 'journal';
export type NotesPart = 'recent' | 'older';
export type NotesCut = { at: number; newest: number | null; next: number | null };
export type NotesHalf<T> = { rows: T[]; places: number[]; scanned: number; pinnedScanned: number; newest: number };
export type NotesParts<T> = {
  recent?: NotesHalf<T>;
  older?: NotesHalf<T>;
  nextRecent?: NotesHalf<T>;
  nextOlder?: NotesHalf<T>;
};
type NotesRow = { pinned: boolean; date: string | null; updatedAt: number };

export const NOTES_LISTED = 200;
export const NOTES_SCANNED = 600;
export const NOTES_PINNED_SCANNED = 50;
export const NOTES_JOURNAL_SPARE = 20;
export const NOTES_RECENT = 20;
const NOTES_CLOCK_SLACK_MS = 10_000;
const NOTES_JOURNAL_DAYS = 7;

export const notesCutAt = (at: number): NotesCut => ({ at, newest: null, next: null });
export const notesFirstCut = (now: number) => notesCutAt(now - NOTES_CLOCK_SLACK_MS);
export const notesJournalCut = (at: number) =>
  new Date(at - NOTES_JOURNAL_DAYS * 86_400_000).toISOString().slice(0, 10);

export function notesMerged<T extends NotesRow>(kind: NotesKind, recent: NotesHalf<T>, older: NotesHalf<T>): T[] {
  const within = (limit: number, before: number, wanted: (n: T) => boolean) => [
    ...recent.rows.filter(wanted),
    ...older.rows.filter((n, i) => wanted(n) && before + older.places[i] < limit),
  ];
  if (kind === 'journal')
    return within(NOTES_LISTED + NOTES_JOURNAL_SPARE, recent.scanned, () => true).slice(0, NOTES_LISTED);
  return [
    ...within(NOTES_PINNED_SCANNED, recent.pinnedScanned, (n) => n.pinned),
    ...within(NOTES_SCANNED, recent.scanned, (n) => !n.pinned),
  ].slice(0, NOTES_LISTED);
}

function notesRecut<T extends NotesRow>(
  kind: NotesKind,
  was: NotesCut,
  recent: NotesHalf<T>,
  older: NotesHalf<T>,
): NotesCut {
  if (was.next !== null) return was;
  const base = was.newest ?? older.newest;
  const cut = was.newest === null ? { ...was, newest: base } : was;
  const grown = recent.scanned > NOTES_RECENT;
  if (kind === 'note') {
    const next = grown ? recent.newest : older.newest > base ? older.newest : cut.at;
    return next === cut.at ? cut : { ...cut, next };
  }
  if (grown && notesJournalCut(recent.newest) > notesJournalCut(cut.at)) return { ...cut, next: recent.newest };
  const clockAhead = older.rows.some(
    (n) => n.updatedAt > base && n.date !== null && n.date > notesJournalCut(n.updatedAt),
  );
  return clockAhead ? { ...cut, next: older.newest } : cut;
}

export function notesListed<T extends NotesRow>(
  kind: NotesKind,
  was: NotesCut,
  got: NotesParts<T>,
): { rows: T[] | undefined; cut: NotesCut } {
  const moved = was.next !== null && got.nextRecent && got.nextOlder;
  const cut = moved && was.next !== null ? notesCutAt(was.next) : was;
  const [recent, older] = moved ? [got.nextRecent, got.nextOlder] : [got.recent, got.older];
  if (!recent || !older) return { rows: undefined, cut };
  return { rows: notesMerged(kind, recent, older), cut: notesRecut(kind, cut, recent, older) };
}

export const PARTNER_CATEGORIES = [
  'plan',
  'recovery',
  'sleep',
  'workouts',
  'habits',
  'strain',
  'tasks',
  'nutrition',
] as const;
export type PartnerCategory = (typeof PARTNER_CATEGORIES)[number];

export const PARTNER_BASICS: PartnerCategory[] = ['plan', 'workouts', 'habits', 'tasks'];

export const PARTNER_TASK_TARGET = 3;
export const PARTNER_STRAIN_LOW = 10;
export const PARTNER_STRAIN_HIGH = 18;

export type PartnerCategoryInfo = {
  key: PartnerCategory;
  label: string;
  weight: number;
  shares: string;
  never: string;
  rule: string;
};

export const PARTNER_CATEGORY_INFO: PartnerCategoryInfo[] = [
  {
    key: 'plan',
    label: 'Plan',
    weight: 20,
    shares: "Today's blocks: their names, times and whether each is done, and what you are in now",
    never: "never a block's notes, intent or steps",
    rule: 'Blocks done ÷ blocks planned',
  },
  {
    key: 'recovery',
    label: 'Recovery',
    weight: 15,
    shares: "Today's WHOOP recovery %, HRV and resting heart rate",
    never: 'never SpO2, skin temperature or breathing',
    rule: 'Your WHOOP recovery %',
  },
  {
    key: 'sleep',
    label: 'Sleep',
    weight: 15,
    shares: 'Hours asleep and sleep performance %',
    never: 'never bedtime, wake time or stages',
    rule: 'Your WHOOP sleep performance %',
  },
  {
    key: 'workouts',
    label: 'Workout',
    weight: 15,
    shares: "Today's session: its name, minutes, sets, total volume and PRs, or a rest day",
    never: 'never the exercises, the weights or your notes',
    rule: '100 once a workout is finished, or on a planned rest day',
  },
  {
    key: 'habits',
    label: 'Habits',
    weight: 15,
    shares: "Today's habits by name, each ticked or not, and your streak",
    never: 'never habits that are not due today',
    rule: 'Habits done ÷ habits due',
  },
  {
    key: 'strain',
    label: 'Strain',
    weight: 10,
    shares: "Today's WHOOP day strain",
    never: 'never heart rate or activities',
    rule: `Full marks from ${PARTNER_STRAIN_LOW} to ${PARTNER_STRAIN_HIGH}; easing off above`,
  },
  {
    key: 'tasks',
    label: 'Tasks',
    weight: 10,
    shares: "Today's tasks by title: the ones done and the ones still open",
    never: 'never notes, links or anything not due today',
    rule: `${PARTNER_TASK_TARGET} finished tasks is a full day`,
  },
  {
    key: 'nutrition',
    label: 'Nutrition',
    weight: 0,
    shares: "Today's protein and calories against your targets",
    never: 'never meals, supplements, caffeine or alcohol',
    rule: 'Shown side by side; not part of the score',
  },
];

export const PARTNER_NEVER_SHARED = ['Money', 'Notes and journal', 'Health records', 'Photos'];

export function isPartnerCategory(value: string): value is PartnerCategory {
  return (PARTNER_CATEGORIES as readonly string[]).includes(value);
}

export function partnerCategoryInfo(key: PartnerCategory): PartnerCategoryInfo {
  return PARTNER_CATEGORY_INFO.find((c) => c.key === key) ?? PARTNER_CATEGORY_INFO[0];
}

export function partnerCleanShares(asked: readonly string[]): PartnerCategory[] {
  return PARTNER_CATEGORIES.filter((c) => asked.includes(c));
}

const partnerClamp = (n: number) => Math.max(0, Math.min(100, n));

export function partnerRatioScore(done: number, planned: number): number | null {
  if (!(planned > 0)) return null;
  return Math.round(partnerClamp((done / planned) * 100));
}

export function partnerPercentScore(percent: number | null | undefined): number | null {
  if (percent === null || percent === undefined || !Number.isFinite(percent)) return null;
  return Math.round(partnerClamp(percent));
}

export function partnerStrainScore(strain: number | null | undefined): number | null {
  if (strain === null || strain === undefined || !Number.isFinite(strain) || strain < 0) return null;
  if (strain < PARTNER_STRAIN_LOW) return Math.round(partnerClamp((strain / PARTNER_STRAIN_LOW) * 100));
  if (strain <= PARTNER_STRAIN_HIGH) return 100;
  return Math.round(partnerClamp(100 - (strain - PARTNER_STRAIN_HIGH) * 10));
}

export function partnerTaskScore(done: number, open: number): number | null {
  if (done + open <= 0) return null;
  return Math.round(partnerClamp((Math.min(done, PARTNER_TASK_TARGET) / PARTNER_TASK_TARGET) * 100));
}

export function partnerWorkoutScore(w: { done: number; planned: boolean; rest: boolean }): number | null {
  if (w.done > 0) return 100;
  if (w.planned) return 0;
  return w.rest ? 100 : null;
}

export type PartnerScores = Partial<Record<PartnerCategory, number | null>>;

export function partnerCounted(
  mutual: readonly (readonly PartnerCategory[])[],
  scores: readonly PartnerScores[],
): PartnerCategory[] {
  if (scores.length < 2) return [];
  return PARTNER_CATEGORIES.filter(
    (c) => mutual.every((m) => m.includes(c)) && scores.every((s) => typeof s[c] === 'number'),
  );
}

export function partnerScore(scores: PartnerScores, counted: readonly PartnerCategory[]): number | null {
  let total = 0;
  let weight = 0;
  for (const c of counted) {
    const s = scores[c];
    if (typeof s !== 'number') return null;
    const w = partnerCategoryInfo(c).weight;
    total += s * w;
    weight += w;
  }
  return weight > 0 ? Math.round(total / weight) : null;
}

export function partnerRanks(scores: readonly (number | null)[]): (number | null)[] {
  return scores.map((s) => (s === null ? null : 1 + scores.filter((o) => o !== null && o > s).length));
}

export function partnerWinners<T>(entries: readonly { id: T; score: number | null }[]): T[] {
  const scored = entries.filter((e): e is { id: T; score: number } => e.score !== null);
  if (scored.length < 2) return [];
  const top = Math.max(...scored.map((e) => e.score));
  return top > 0 ? scored.filter((e) => e.score === top).map((e) => e.id) : [];
}

export type PartnerLead = 'left' | 'right' | null;

export function partnerLead(left: number | null | undefined, right: number | null | undefined): PartnerLead {
  if (typeof left !== 'number' || typeof right !== 'number' || left === right) return null;
  return left > right ? 'left' : 'right';
}

export function partnerHours(minutes: number): string {
  const whole = Math.max(0, Math.round(minutes));
  const h = Math.floor(whole / 60);
  const m = whole - h * 60;
  if (h === 0) return `${m}m`;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

export function partnerInitial(name: string): string {
  return name.trim().charAt(0).toUpperCase() || '?';
}

export function partnerNormalizeCode(raw: string): string | null {
  const plain = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return plain.length === 12 ? `${plain.slice(0, 4)}-${plain.slice(4, 8)}-${plain.slice(8)}` : null;
}

export type QuickKind = 'date' | 'time' | 'duration' | 'area';
export type QuickArea = { id: string; name: string; archived?: boolean };
export type QuickToken = { kind: QuickKind; text: string; at: number };
export type QuickContext = {
  today: string;
  nowMin: number;
  areas: readonly QuickArea[];
  ignore?: readonly QuickKind[];
};
export type QuickParse = {
  title: string;
  taskTitle: string;
  date: string | null;
  start: number | null;
  end: number | null;
  minutes: number | null;
  areaId: string | null;
  areaGuessed: boolean;
  tag: string | null;
  tokens: QuickToken[];
};
export type QuickFix = {
  kind?: 'block' | 'task';
  date?: string | null;
  start?: number | null;
  minutes?: number;
  areaId?: string;
};
export type QuickPlan = {
  kind: 'block' | 'task';
  title: string;
  date: string;
  start: number;
  end: number;
  areaId: string;
  dueMin: number | null;
};
export type QuickChip = { kind: 'what' | QuickKind; label: string; parsed: boolean; warn: boolean };

export const QUICK_DEFAULT_MINUTES = 30;
export const QUICK_TASK_DUE = 9 * 60;
export const QUICK_LENGTHS = [15, 30, 45, 60, 90, 120, 180];

const WEEKDAY_WORDS: [RegExp, number][] = [
  [/^sun(day)?$/, 0],
  [/^mon(day)?$/, 1],
  [/^tue(s|sday)?$/, 2],
  [/^wed(s|nesday)?$/, 3],
  [/^thu(r|rs|rsday)?$/, 4],
  [/^fri(day)?$/, 5],
  [/^sat(urday)?$/, 6],
];
const WEEKDAY = 'sun(?:day)?|mon(?:day)?|tue(?:s|sday)?|wed(?:s|nesday)?|thu(?:r|rs|rsday)?|fri(?:day)?|sat(?:urday)?';
const MONTH =
  'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';
const MONTH_KEYS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const SHORT_WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const NUMBER_WORDS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };
const MERIDIEM = '(a\\.?m\\.?|p\\.?m\\.?)';
const CLOCK = `(\\d{1,2})(?:[:.](\\d{2}))?\\s*${MERIDIEM}?`;
const PART_OF_DAY: Record<string, number> = { morning: 9 * 60, afternoon: 14 * 60, evening: 18 * 60, tonight: 18 * 60 };
const HALF_OF_DAY: Record<string, 'am' | 'pm'> = { morning: 'am', afternoon: 'pm', evening: 'pm', tonight: 'pm' };
const NOON = 12 * 60;
const MIDNIGHT = 24 * 60;

const pad2 = (n: number) => String(n).padStart(2, '0');

function parts(date: string) {
  const [y, m, d] = date.split('-').map(Number);
  return { y, m, d };
}

export function quickTaskDue(at: number, now: number, offset: (ms: number) => number): number {
  if (at >= now || now - at > 3 * 3600000) return at;
  const before = offset(at);
  const after = offset(at + 3 * 3600000);
  const later = at + (before - after) * 60000;
  return later >= now && offset(later) === after ? later : at;
}

export function quickAddDays(date: string, days: number) {
  const { y, m, d } = parts(date);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return `${t.getUTCFullYear()}-${pad2(t.getUTCMonth() + 1)}-${pad2(t.getUTCDate())}`;
}

export function quickWeekday(date: string) {
  const { y, m, d } = parts(date);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

function daysBetween(from: string, to: string) {
  const a = parts(from);
  const b = parts(to);
  return Math.round((Date.UTC(b.y, b.m - 1, b.d) - Date.UTC(a.y, a.m - 1, a.d)) / 86400000);
}

function validDate(y: number, m: number, d: number) {
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

function onOrAfter(today: string, month: number, day: number) {
  const { y } = parts(today);
  for (const year of [y, y + 1]) {
    if (!validDate(year, month, day)) continue;
    const date = `${year}-${pad2(month)}-${pad2(day)}`;
    if (date >= today) return date;
  }
  return null;
}

function weekdayIndex(word: string) {
  return WEEKDAY_WORDS.find(([re]) => re.test(word))?.[1] ?? -1;
}

function monthIndex(word: string) {
  return MONTH_KEYS.indexOf(word.slice(0, 3));
}

type Clock = { h: number; m: number; meridiem: 'am' | 'pm' | null };

function clockOf(h: string, m: string | undefined, meridiem: string | undefined): Clock | null {
  const hour = Number(h);
  const minute = m === undefined ? 0 : Number(m);
  if (minute > 59) return null;
  const mer = meridiem ? (meridiem[0].toLowerCase() === 'p' ? 'pm' : 'am') : null;
  if (mer ? hour < 1 || hour > 12 : hour > 24) return null;
  const padded = m !== undefined && h.length === 2 && h.startsWith('0');
  return { h: hour, m: minute, meridiem: mer ?? (padded ? 'am' : null) };
}

function to24(c: Clock) {
  if (c.meridiem === 'am') return (c.h % 12) * 60 + c.m;
  if (c.meridiem === 'pm') return ((c.h % 12) + 12) * 60 + c.m;
  return Math.min(1440, c.h * 60 + c.m);
}

function guessHalf(c: Clock, nowMin: number, sameDay: boolean) {
  if (c.meridiem || c.h === 0 || c.h > 12) return to24(c);
  if (c.h === 12) return 12 * 60 + c.m;
  const am = c.h * 60 + c.m;
  const pm = am + 12 * 60;
  if (c.h <= 6) return pm;
  return sameDay && am < nowMin && pm > nowMin ? pm : am;
}

type Hit = { kind: QuickKind; at: number; text: string };

function take(work: string[], hits: Hit[], kind: QuickKind, re: RegExp, read: (m: RegExpExecArray) => boolean) {
  const source = work.join('');
  re.lastIndex = 0;
  for (let m = re.exec(source); m; m = re.exec(source)) {
    const lead = m[0].length - m[0].trimStart().length;
    const at = m.index + lead;
    const text = m[0].trim();
    if (!text) continue;
    if (work.slice(at, at + text.length).some((ch) => ch === '\u0000')) continue;
    if (!read(m)) continue;
    for (let i = at; i < at + text.length; i++) work[i] = '\u0000';
    hits.push({ kind, at, text });
    return true;
  }
  return false;
}

function findArea(areas: readonly QuickArea[], tag: string) {
  const want = tag.toLowerCase().replace(/[-_]/g, '');
  const live = areas.filter((a) => !a.archived);
  const compact = (a: QuickArea) => a.name.toLowerCase().replace(/[\s_-]+/g, '');
  return (
    live.find((a) => compact(a) === want) ??
    live.find((a) => compact(a).startsWith(want)) ??
    live.find((a) =>
      a.name
        .toLowerCase()
        .split(/\s+/)
        .some((w) => w.startsWith(want)),
    ) ??
    null
  );
}

function guessArea(areas: readonly QuickArea[], title: string) {
  const words = ` ${title.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ')} `;
  return (
    areas
      .filter((a) => !a.archived && a.name.trim())
      .sort((a, b) => b.name.length - a.name.length)
      .find((a) => words.includes(` ${a.name.toLowerCase().trim()} `)) ?? null
  );
}

function cleanTitle(work: string[]) {
  const words = work.join('').split('\u0000').join(' ').split(/\s+/).filter(Boolean);
  return words
    .join(' ')
    .replace(/\s+([,.;:!?])/g, '$1')
    .replace(/^[,.;:\s-]+|[,;:\s-]+$/g, '');
}

export function parseQuickAdd(text: string, ctx: QuickContext): QuickParse {
  const ignore = new Set(ctx.ignore ?? []);
  const work = text.split('');
  const hits: Hit[] = [];
  let date: string | null = null;
  let start: number | null = null;
  let end: number | null = null;
  let minutes: number | null = null;
  let tag: string | null = null;
  let areaId: string | null = null;
  let impliedStart: number | null = null;
  let impliedHalf: 'am' | 'pm' | null = null;
  let impliedLate = false;
  const pendingClocks: { clock: Clock; endClock?: Clock }[] = [];

  if (!ignore.has('area')) {
    take(work, hits, 'area', /(^|\s)#([\p{L}\p{N}_-]+)/gu, (m) => {
      tag = m[2];
      areaId = findArea(ctx.areas, m[2])?.id ?? null;
      return true;
    });
  }

  if (!ignore.has('time')) {
    const range = new RegExp(
      `(^|\\s)(?:(?:from|at)\\s+)?${CLOCK}\\s*(?:-|–|—|to|till|until)\\s*${CLOCK}(?=$|[\\s,.;!?])`,
      'gi',
    );
    take(work, hits, 'time', range, (m) => {
      const a = clockOf(m[2], m[3], m[4]);
      const b = clockOf(m[5], m[6], m[7]);
      if (!a || !b) return false;
      const marked = !!(m[4] || m[7] || m[3] || m[6] || /^\s*(from|at)\b/i.test(m[0]));
      if (!marked) return false;
      if (!a.meridiem && b.meridiem && a.h <= 12) {
        const endsAfterMidnight = b.meridiem === 'am' && a.h % 12 > b.h % 12;
        a.meridiem = endsAfterMidnight || (b.meridiem === 'pm' && a.h % 12 < b.h % 12) ? 'pm' : 'am';
      }
      pendingClocks.push({ clock: a, endClock: b });
      return true;
    });
    if (!pendingClocks.length) {
      take(work, hits, 'time', /(^|\s)(?:at\s+)?(noon|midday)(?=$|[\s,.;!?])/gi, () => {
        pendingClocks.push({ clock: { h: 12, m: 0, meridiem: 'pm' } });
        return true;
      });
    }
    if (!pendingClocks.length) {
      const single = new RegExp(`(^|\\s)(?:(at|@)\\s*)?${CLOCK}(?=$|[\\s,.;!?])`, 'gi');
      take(work, hits, 'time', single, (m) => {
        const c = clockOf(m[3], m[4], m[5]);
        if (!c) return false;
        if (!m[2] && !m[4] && !m[5]) return false;
        pendingClocks.push({ clock: c });
        return true;
      });
    }
  }

  if (!ignore.has('duration')) {
    const durationRules: [RegExp, (m: RegExpExecArray) => number][] = [
      [
        /(^|\s)(?:for\s+)?(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hour|hours)(?:\s*(\d{1,2})\s*(?:m|min|mins|minutes?)?)?(?=$|[\s,.;!?])/gi,
        (m) => Math.round(Number(m[2]) * 60) + (m[3] ? Number(m[3]) : 0),
      ],
      [/(^|\s)(?:for\s+)?(\d{1,3})\s*(?:m|min|mins|minute|minutes)(?=$|[\s,.;!?])/gi, (m) => Number(m[2])],
      [/(^|\s)(?:for\s+)?(half an hour|an hour|one hour)(?=$|[\s,.;!?])/gi, (m) => (/half/i.test(m[2]) ? 30 : 60)],
    ];
    for (const [re, read] of durationRules) {
      const found = take(work, hits, 'duration', re, (m) => {
        const total = read(m);
        if (total < 5 || total > 24 * 60) return false;
        minutes = total;
        return true;
      });
      if (found) break;
    }
  }

  if (!ignore.has('date')) {
    const dateRules: [RegExp, (m: RegExpExecArray) => string | null][] = [
      [/(^|\s)(?:the\s+)?day after (?:tomorrow|tmrw)(?=$|[\s,.;!?])/gi, () => quickAddDays(ctx.today, 2)],
      [/(^|\s)(?:(?:on|by)\s+)?today(?=$|[\s,.;!?])/gi, () => ctx.today],
      [
        /(^|\s)tonight(?=$|[\s,.;!?])/gi,
        () => {
          impliedStart = PART_OF_DAY.tonight;
          impliedHalf = HALF_OF_DAY.tonight;
          impliedLate = true;
          return ctx.today;
        },
      ],
      [/(^|\s)(?:(?:on|by)\s+)?(?:tomorrow|tmrw|tmr|tomorow)(?=$|[\s,.;!?])/gi, () => quickAddDays(ctx.today, 1)],
      [
        new RegExp(`(^|\\s)(?:(next|this|on|by)\\s+)?(${WEEKDAY})(?=$|[\\s,.;!?])`, 'gi'),
        (m) => {
          const want = weekdayIndex(m[3].toLowerCase());
          if (want < 0) return null;
          const alsoAWord = /^(sun|sat)$/i.test(m[3]);
          const after = m.input
            .slice(m.index + m[0].length)
            .split('\u0000')
            .join('');
          const lastWord = !/[^\s,.;!?]/.test(after);
          if (alsoAWord && !m[2] && !lastWord) return null;
          const ahead = (want - quickWeekday(ctx.today) + 7) % 7;
          const days = ahead === 0 && m[2]?.toLowerCase() !== 'this' ? 7 : ahead;
          return quickAddDays(ctx.today, days);
        },
      ],
      [
        /(^|\s)in\s+(\d{1,3}|an?|one|two|three|four|five|six)\s+(days?|weeks?)(?=$|[\s,.;!?])/gi,
        (m) => {
          const n = NUMBER_WORDS[m[2].toLowerCase()] ?? Number(m[2]);
          return quickAddDays(ctx.today, /week/i.test(m[3]) ? n * 7 : n);
        },
      ],
      [/(^|\s)next week(?=$|[\s,.;!?])/gi, () => quickAddDays(ctx.today, (8 - quickWeekday(ctx.today)) % 7 || 7)],
      [
        new RegExp(`(^|\\s)(?:on\\s+)?(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${MONTH})(?=$|[\\s,.;!?])`, 'gi'),
        (m) => onOrAfter(ctx.today, monthIndex(m[3].toLowerCase()) + 1, Number(m[2])),
      ],
      [
        new RegExp(`(^|\\s)(?:on\\s+)?(${MONTH})\\s+(\\d{1,2})(?:st|nd|rd|th)?(?=$|[\\s,.;!?])`, 'gi'),
        (m) => onOrAfter(ctx.today, monthIndex(m[2].toLowerCase()) + 1, Number(m[3])),
      ],
      [/(^|\s)(?:on\s+)?(\d{1,2})\/(\d{1,2})(?=$|[\s,.;!?])/g, (m) => onOrAfter(ctx.today, Number(m[3]), Number(m[2]))],
    ];
    for (const [re, read] of dateRules) {
      const found = take(work, hits, 'date', re, (m) => {
        const d = read(m);
        if (d) date = d;
        return d !== null;
      });
      if (found) break;
    }
  }

  if (!ignore.has('time') && impliedStart === null) {
    take(work, hits, 'time', /(^|\s)(?:in the\s+|this\s+)?(morning|afternoon|evening)(?=$|[\s,.;!?])/gi, (m) => {
      impliedStart = PART_OF_DAY[m[2].toLowerCase()];
      impliedHalf = HALF_OF_DAY[m[2].toLowerCase()];
      impliedLate = m[2].toLowerCase() === 'evening';
      return true;
    });
  }

  const sameDay = date === null || date === ctx.today;
  const first = pendingClocks[0];
  if (first) {
    start =
      impliedHalf !== null && !first.clock.meridiem && first.clock.h < 12
        ? to24({ ...first.clock, meridiem: impliedHalf })
        : guessHalf(first.clock, ctx.nowMin, sameDay);
    if (first.endClock) {
      let e = first.endClock.meridiem ? to24(first.endClock) : guessHalf(first.endClock, -1, false);
      if (e <= start && !first.endClock.meridiem && e + 720 > start && e + 720 <= 1440) e += 720;
      if (e <= start && start >= NOON && e < NOON) e = MIDNIGHT;
      if (e > start) end = e;
    }
  } else if (impliedStart !== null && !ignore.has('time')) {
    const alreadyUnderWay = impliedLate && sameDay && impliedStart < ctx.nowMin;
    start = alreadyUnderWay ? quickNextSlot(ctx.nowMin) : impliedStart;
    if (alreadyUnderWay) date = ctx.today;
  }
  if (end !== null) minutes = end - start!;
  if (start !== null && date === null && start < ctx.nowMin) date = quickAddDays(ctx.today, 1);

  const title = cleanTitle(work);
  for (const hit of hits) {
    if (hit.kind === 'duration' || hit.kind === 'area') {
      for (let i = 0; i < hit.text.length; i++) work[hit.at + i] = hit.text[i];
    }
  }
  let areaGuessed = false;
  if (areaId === null && tag === null && !ignore.has('area')) {
    const g = guessArea(ctx.areas, title);
    if (g) {
      areaId = g.id;
      areaGuessed = true;
    }
  }

  return {
    title,
    taskTitle: cleanTitle(work),
    date,
    start,
    end,
    minutes,
    areaId,
    areaGuessed,
    tag,
    tokens: hits.sort((a, b) => a.at - b.at).map((h) => ({ kind: h.kind, text: h.text, at: h.at })),
  };
}

export function quickNextSlot(nowMin: number) {
  const step = nowMin > 1425 ? 5 : 15;
  return Math.min(1435, Math.max(0, Math.ceil(nowMin / step) * step));
}

export function planQuickAdd(p: QuickParse, ctx: QuickContext, fix: QuickFix = {}): QuickPlan {
  const start0 = fix.start !== undefined ? fix.start : p.start;
  const kind = fix.kind ?? (start0 !== null ? 'block' : 'task');
  const date0 = fix.date !== undefined ? fix.date : p.date;
  const date = date0 ?? ctx.today;
  const fallbackStart = date === ctx.today ? quickNextSlot(ctx.nowMin) : 9 * 60;
  const start = Math.min(1435, Math.max(0, start0 ?? fallbackStart));
  const minutes = Math.max(5, fix.minutes ?? p.minutes ?? QUICK_DEFAULT_MINUTES);
  const end = Math.min(1440, start + minutes);
  const firstArea = ctx.areas.find((a) => !a.archived)?.id ?? '';
  const requestedArea = fix.areaId ?? p.areaId ?? (p.tag === null ? firstArea : '');
  const areaId = ctx.areas.some((a) => !a.archived && a.id === requestedArea) ? requestedArea : '';
  const dueMin =
    kind === 'task' && fix.date !== null && (date0 !== null || start0 !== null) ? (start0 ?? QUICK_TASK_DUE) : null;
  return {
    kind,
    title: kind === 'task' ? p.taskTitle : p.title,
    date,
    start,
    end: Math.max(end, start + 5),
    areaId,
    dueMin,
  };
}

export function quickClock(min: number) {
  const m = Math.round(min);
  return `${Math.floor(m / 60) % 24}:${pad2(m % 60)}`;
}

export function quickLength(min: number) {
  const m = Math.round(min);
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (!h) return `${r}m`;
  return r ? `${h}h ${r}m` : `${h}h`;
}

export function quickDateLabel(date: string, today: string) {
  const days = daysBetween(today, date);
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  if (days === -1) return 'Yesterday';
  const { m, d } = parts(date);
  const weekday = SHORT_WEEKDAYS[quickWeekday(date)];
  return days > 1 && days < 7 ? weekday : `${weekday} ${d} ${SHORT_MONTHS[m - 1]}`;
}

export function quickChips(p: QuickParse, plan: QuickPlan, ctx: QuickContext, fix: QuickFix = {}): QuickChip[] {
  const parsedKind = (k: QuickKind) => p.tokens.some((t) => t.kind === k);
  const areaName = ctx.areas.find((a) => a.id === plan.areaId)?.name ?? '';
  const chips: QuickChip[] = [
    { kind: 'what', label: plan.kind === 'block' ? 'Time block' : 'Task · Inbox', parsed: false, warn: false },
  ];
  const dated = plan.kind === 'block' || plan.dueMin !== null;
  chips.push({
    kind: 'date',
    label: dated ? quickDateLabel(plan.date, ctx.today) : 'No date',
    parsed: parsedKind('date') && fix.date === undefined,
    warn: false,
  });
  if (plan.kind === 'block') {
    chips.push({
      kind: 'time',
      label: `${quickClock(plan.start)}–${quickClock(plan.end)}`,
      parsed: parsedKind('time') && fix.start === undefined,
      warn: false,
    });
    chips.push({
      kind: 'duration',
      label: quickLength(plan.end - plan.start),
      parsed: parsedKind('duration') && fix.minutes === undefined,
      warn: false,
    });
    const unknownTag = p.tag !== null && p.areaId === null && fix.areaId === undefined;
    if (unknownTag || ctx.areas.some((a) => !a.archived)) {
      chips.push({
        kind: 'area',
        label: unknownTag ? `#${p.tag} · pick an area` : areaName || 'Pick an area',
        parsed: (parsedKind('area') || p.areaGuessed) && fix.areaId === undefined,
        warn: unknownTag || !areaName,
      });
    }
  } else if (plan.dueMin !== null) {
    chips.push({ kind: 'time', label: `Due ${quickClock(plan.dueMin)}`, parsed: parsedKind('time'), warn: false });
  }
  return chips;
}

export function quickSummary(plan: QuickPlan, today: string) {
  const when = quickDateLabel(plan.date, today);
  if (plan.kind === 'block') return `Added ${plan.title} · ${when} ${quickClock(plan.start)}`;
  return plan.dueMin === null ? 'Added to Inbox' : `Added to Inbox · due ${when} ${quickClock(plan.dueMin)}`;
}

export function quickDays(today: string, count = 8) {
  return Array.from({ length: count }, (_, i) => quickAddDays(today, i)).map((date) => ({
    date,
    label: quickDateLabel(date, today),
  }));
}
