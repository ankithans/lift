import type { Sources } from '../app.contract.d.ts';
import type { Id } from './api.gen.ts';
import { api, clock, dayLabel, localDay, parseNumber, read, refusal, write } from './core.ts';

type Kind = 'meal' | 'supplement' | 'caffeine' | 'alcohol';
type Slot = 'breakfast' | 'lunch' | 'dinner' | 'snack';

const isKind = (v: string): v is Kind => v === 'meal' || v === 'supplement' || v === 'caffeine' || v === 'alcohol';
const isSlot = (v: string): v is Slot => v === 'breakfast' || v === 'lunch' || v === 'dinner' || v === 'snack';
const isEntryId = (id: string): id is Id<'nutritionEntries'> => id.length > 0;

const KIND_LABELS: Record<Kind, string> = {
  meal: 'Meal',
  supplement: 'Supplement',
  caffeine: 'Caffeine',
  alcohol: 'Alcohol',
};

const SLOT_LABELS: Record<Slot, string> = {
  breakfast: 'Breakfast',
  lunch: 'Lunch',
  dinner: 'Dinner',
  snack: 'Snack',
};

function numOrUndef(raw: string): number | undefined | 'bad' {
  if (raw.trim() === '') return undefined;
  if (!/^(?:\d+(?:[.,]\d*)?|[.,]\d+)$/.test(raw.trim())) return 'bad';
  const n = parseNumber(raw);
  if (n === null || n === 'bad' || n < 0) return 'bad';
  return n;
}

function target(raw: string, whole = false): number | null | 'bad' {
  const n = numOrUndef(raw);
  if (n === undefined) return null;
  if (n === 'bad' || Math.round(n * (whole ? 1 : 10)) === 0) return 'bad';
  return n;
}

export const sources: Pick<Sources, 'nutritionDay' | 'nutritionLog' | 'nutritionSetTargets' | 'nutritionDelete'> = {
  nutritionDay: ([date, rev]) =>
    read(rev, api.nutrition.day, { date }, (d) => {
      const t = d.targets;
      const tot = d.totals;
      const tCal = t?.calories ?? 0;
      const tProt = t?.proteinG ?? 0;
      const tCarb = t?.carbsG ?? 0;
      const tFat = t?.fatG ?? 0;
      const tCaff = t?.caffeineMaxMg ?? 0;
      const summaryParts: string[] = [];
      if (tot.proteinG > 0 || tProt > 0)
        summaryParts.push(tProt > 0 ? `${tot.proteinG}/${tProt} g protein` : `${tot.proteinG} g protein`);
      if (tot.caffeineMg > 0) summaryParts.push(`${tot.caffeineMg} mg caffeine`);
      if (tot.supplementCount > 0)
        summaryParts.push(`${tot.supplementCount} ${tot.supplementCount === 1 ? 'supp' : 'supps'}`);
      const summaryLine =
        summaryParts.length > 0
          ? summaryParts.join(' · ')
          : tCal > 0
            ? `Target ${tCal} kcal${tProt > 0 ? ` · ${tProt} g protein` : ''}`
            : 'Log meals, macros & supplements';
      return {
        date: d.date,
        label: dayLabel(d.date),
        calories: tot.calories,
        proteinG: tot.proteinG,
        carbsG: tot.carbsG,
        fatG: tot.fatG,
        caffeineMg: tot.caffeineMg,
        alcoholDrinks: tot.alcoholDrinks,
        targetCalories: tCal,
        targetProteinG: tProt,
        targetCarbsG: tCarb,
        targetFatG: tFat,
        targetCaffeineMg: tCaff,
        calFrac: tCal > 0 ? tot.calories / tCal : 0,
        proteinFrac: tProt > 0 ? tot.proteinG / tProt : 0,
        carbsFrac: tCarb > 0 ? tot.carbsG / tCarb : 0,
        fatFrac: tFat > 0 ? tot.fatG / tFat : 0,
        summaryLine,
        entries: d.entries.map((e) => {
          const parts: string[] = [];
          if (e.proteinG !== undefined) parts.push(`${e.proteinG} g protein`);
          if (e.carbsG !== undefined) parts.push(`${e.carbsG} g carbs`);
          if (e.fatG !== undefined) parts.push(`${e.fatG} g fat`);
          if (e.dose) parts.push(e.dose);
          if (e.caffeineMg !== undefined) parts.push(`${e.caffeineMg} mg`);
          if (e.alcoholDrinks !== undefined)
            parts.push(`${e.alcoholDrinks} ${e.alcoholDrinks === 1 ? 'drink' : 'drinks'}`);
          return {
            id: e._id,
            kind: e.kind,
            kindLabel: e.kind === 'meal' && e.mealSlot ? SLOT_LABELS[e.mealSlot] : KIND_LABELS[e.kind],
            name: e.name,
            detail: parts.join(' · '),
            calories: e.calories !== undefined ? `${e.calories} kcal` : '',
            time: clock(localDay(e.loggedAt).minutes),
          };
        }),
      };
    }),

  nutritionLog: async ([date, kind, name, slot, cal, prot, carb, fat, dose, caff, alc]) => {
    if (!isKind(kind)) return refusal('Pick meal, supplement, caffeine or alcohol.');
    if (name.length > 160) return refusal('Shorten the name to 160 characters or fewer.');
    if (dose.trim().length > 80) return refusal('Shorten the dose to 80 characters or fewer.');
    const calories = numOrUndef(cal);
    const proteinG = numOrUndef(prot);
    const carbsG = numOrUndef(carb);
    const fatG = numOrUndef(fat);
    const caffeineMg = numOrUndef(caff);
    const alcoholDrinks = numOrUndef(alc);
    if (calories === 'bad') return refusal('Enter calories as zero or a positive number.');
    if (proteinG === 'bad') return refusal('Enter protein in grams as zero or a positive number.');
    if (carbsG === 'bad') return refusal('Enter carbs in grams as zero or a positive number.');
    if (fatG === 'bad') return refusal('Enter fat in grams as zero or a positive number.');
    if (kind === 'caffeine' && (caffeineMg === undefined || caffeineMg === 'bad'))
      return refusal('Enter the caffeine amount in mg, using zero or a positive number.');
    if (kind === 'alcohol' && (alcoholDrinks === undefined || alcoholDrinks === 'bad'))
      return refusal('Enter the number of standard drinks, using zero or a positive number.');
    return write(api.nutrition.log, {
      date,
      kind,
      name,
      ...(kind === 'meal' && isSlot(slot) ? { mealSlot: slot } : {}),
      ...(typeof calories === 'number' ? { calories } : {}),
      ...(typeof proteinG === 'number' ? { proteinG } : {}),
      ...(typeof carbsG === 'number' ? { carbsG } : {}),
      ...(typeof fatG === 'number' ? { fatG } : {}),
      ...(dose.trim() ? { dose: dose.trim() } : {}),
      ...(typeof caffeineMg === 'number' ? { caffeineMg } : {}),
      ...(typeof alcoholDrinks === 'number' ? { alcoholDrinks } : {}),
    });
  },

  nutritionSetTargets: async ([cal, prot, carb, fat, caff]) => {
    const calories = target(cal, true);
    const proteinG = target(prot);
    const carbsG = target(carb);
    const fatG = target(fat);
    const caffeineMaxMg = target(caff, true);
    if (calories === 'bad') return refusal('Enter a positive calorie target in whole kcal or leave it blank.');
    if (proteinG === 'bad') return refusal('Enter a positive protein target in grams or leave it blank.');
    if (carbsG === 'bad') return refusal('Enter a positive carb target in grams or leave it blank.');
    if (fatG === 'bad') return refusal('Enter a positive fat target in grams or leave it blank.');
    if (caffeineMaxMg === 'bad') return refusal('Enter a positive caffeine cap in whole mg or leave it blank.');
    return write(api.nutrition.setTargets, { calories, proteinG, carbsG, fatG, caffeineMaxMg });
  },

  nutritionDelete: async ([id]) =>
    isEntryId(id) ? write(api.nutrition.remove, { entryId: id }) : refusal('Entry not found.'),
};
