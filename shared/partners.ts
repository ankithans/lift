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
