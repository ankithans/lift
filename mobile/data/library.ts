// Library's data: the exercise list (search, muscle and equipment filters, recents), one
// exercise's detail with the person's history and PRs, and creating a custom exercise. Each
// answers screens/library.contract from Lift's MCP tools (convex/core/library.ts).
import type { Result, Sources } from '../app.contract.d.ts';
import { isBake, localDay, MONTHS, legacyTool, legacyWriteWith } from './core.ts';

type Summary = {
  _id: string; slug: string; name: string; thumbnailUrl?: string | null;
  primaryGroups: string[]; categories: string[]; equipment: string[]; tracking: string; lastDoneAt?: number | null;
};
type Item = Result<'librarySearch'>[number];
type Detail = Result<'libraryExercise'>;

type SetT = { weightKg: number | null; reps: number | null; durationSec: number | null; isPr?: boolean };
type ExerciseT = {
  _id: string; slug: string; name: string; custom?: boolean; kind?: string; tracking: string;
  primaryGroups: string[]; secondaryGroups: string[]; equipment: string[]; thumbnailUrl?: string | null;
  videoUrl?: string | null; steps: string[]; cues: string[];
  muscles: { name: string; group: string; role: 'primary' | 'secondary' }[];
  stats?: { bestE1rmKg?: number | null; totalSets?: number | null; lastDoneAt?: number | null } | null;
  sessions: { at: number; title: string; workoutId: string; sets: SetT[] }[];
};

const LB_PER_KG = 2.20462262185;

// The web's groups (src/components/ExercisePicker.tsx GROUPS) and equipment classes.
export const EQUIPMENT: Record<string, RegExp> = {
  Barbell: /barbell|\bez\b|trap bar|landmine/i,
  Dumbbell: /dumbbell/i,
  Cable: /cable/i,
  Machine: /machine|smith/i,
  Bands: /band/i,
  Kettlebell: /kettle/i,
};
function equipmentMatches(e: Summary, equip: string) {
  if (!equip) return true;
  if (equip === 'Bodyweight') return e.equipment.length === 0 || e.equipment.some((x) => /bodyweight|pull-up bar|dip/i.test(x));
  if (equip === 'Machine') return e.equipment.some((x) => EQUIPMENT.Machine.test(x) && !/cable/i.test(x));
  const re = EQUIPMENT[equip];
  return re ? e.equipment.some((x) => re.test(x)) : true;
}

/** The implement that defines an exercise (dumbbell over the bench it's done on), as format.ts. */
function mainEquipment(list: string[]) {
  const main = list.find((e) => /dumbbell|barbell|cable|machine|band|kettlebell|smith|ez|trap bar|plate/i.test(e)) ?? list[0] ?? '';
  return main.charAt(0).toUpperCase() + main.slice(1);
}
// Drop the leading "(Bodyweight)" / "3 Point" style prefixes when sorting and grouping.
const sortKey = (n: string) => n.replace(/^\([^)]*\)\s*/, '').replace(/^\d+\s*/, '');

const dayMonth = (ms: number) => { const { d, m } = localDay(ms); return `${d} ${MONTHS[m - 1]}`; };
const num = (n: number) => (Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100));
function weight(kg: number | null | undefined, unit: string): number | null {
  if (kg === null || kg === undefined) return null;
  return unit === 'lb' ? Math.round(kg * LB_PER_KG * 2) / 2 : Math.round(kg * 100) / 100;
}
/** A set as the web's fmtSet: "27.5 × 7", "BW × 12", "12 reps", "45s". */
function setText(s: SetT, tracking: string, unit: string) {
  if (tracking === 'duration' || (s.durationSec && !s.reps)) return `${num(s.durationSec ?? 0)}s`;
  const reps = s.reps ?? '—';
  if (tracking === 'reps') return `${reps} reps`;
  if (!s.weightKg) return `BW × ${reps}`;
  return `${tracking === 'weighted_bodyweight' ? '+' : ''}${num(weight(s.weightKg, unit) ?? 0)} × ${reps}`;
}
function youtubeId(url: string | null | undefined) {
  const m = url?.match(/(?:v=|youtu\.be\/|embed\/|shorts\/)([\w-]{11})/);
  return m?.[1] ?? null;
}

function item(e: Summary, letter: string, picker: boolean): Item {
  const group = e.primaryGroups[0] ?? e.categories[0] ?? '';
  const equip = mainEquipment(e.equipment);
  return {
    id: e._id,
    slug: e.slug,
    name: e.name,
    detail: picker
      ? [e.primaryGroups.join(', '), e.equipment[0] ?? ''].filter(Boolean).join(' · ')
      : [group, equip].filter(Boolean).join(' · '),
    thumb: e.thumbnailUrl ?? '',
    letter,
    lastDone: e.lastDoneAt ? dayMonth(e.lastDoneAt) : '',
  };
}

const TRACKING_LABEL: Record<string, string> = {
  weight_reps: 'Weight × reps', reps: 'Bodyweight reps', weighted_bodyweight: 'Bodyweight + load', duration: 'Time',
};

export const sources: Pick<Sources, 'librarySearch' | 'libraryExercise' | 'libraryCreate'> = {
  // `scope` is "all" or "recent"; `layout` "library" (A–Z sections) or "picker" (as searched).
  librarySearch: async ([query, group, equip, scope, layout], store) => {
    const q = query.trim();
    const picker = layout === 'picker';
    let rows: Summary[];
    if (scope === 'recent') {
      const recent = await legacyTool<Summary[]>(store, 'list_recent_exercises', { limit: 60 });
      const t = q.toLowerCase();
      rows = recent.filter((e) => (!t || e.name.toLowerCase().includes(t)) && (!group || e.primaryGroups.includes(group) || e.categories.includes(group)));
    } else {
      rows = await legacyTool<Summary[]>(store, 'search_exercises', { query: q || undefined, group: group || undefined, limit: picker && !equip ? 120 : 400 });
    }
    rows = rows.filter((e) => equipmentMatches(e, equip));
    if (q || scope === 'recent' || picker) return rows.map((e) => item(e, '', picker));
    // A–Z: the first row of each letter carries it, so the view draws its header.
    let last = '';
    return [...rows]
      .sort((a, b) => sortKey(a.name).localeCompare(sortKey(b.name)))
      .map((e) => {
        const k = sortKey(e.name);
        const l = /[a-z]/i.test(k[0] ?? '') ? k[0].toUpperCase() : '#';
        const out = item(e, l === last ? '' : l, false);
        last = l;
        return out;
      });
  },

  libraryExercise: async ([slug, unit], store) => {
    const byId = /^[a-z0-9]{32}$/.test(slug) && !slug.includes('-');
    const e = await legacyTool<ExerciseT>(store, 'get_exercise', { ...(byId ? { id: slug } : { slug }), historyLimit: 30 });
    // "All Glutes" next to "Glutes" is noise; keep the specific labels.
    const muscles = e.muscles.filter((m, i, all) => !(m.name.startsWith('All ') && all.some((o, j) => j !== i && o.group === m.group)));
    const primary = muscles.filter((m) => m.role === 'primary');
    const secondary = muscles.filter((m) => m.role === 'secondary' && !primary.some((p) => p.name === m.name));
    const steps = e.steps.map((s) => s.trim()).filter(Boolean);
    const vid = youtubeId(e.videoUrl);

    // One metric, clearly named: the heaviest working set per session (reps for bodyweight,
    // time for holds), as the web's ExerciseBody.
    const anyLoad = e.sessions.some((s) => s.sets.some((x) => (x.weightKg ?? 0) > 0));
    const loaded = e.tracking === 'weight_reps' || (e.tracking === 'weighted_bodyweight' && anyLoad);
    const rank = (x: SetT) => (e.tracking === 'duration' ? x.durationSec ?? 0 : loaded ? (x.weightKg ?? 0) * 1000 + (x.reps ?? 0) : x.reps ?? 0);
    const value = (x: SetT | null) => (!x ? 0 : e.tracking === 'duration' ? x.durationSec ?? 0 : loaded ? weight(x.weightKg, unit) ?? 0 : x.reps ?? 0);
    const perSession = [...e.sessions].reverse().map((s) => ({
      at: s.at,
      top: s.sets.reduce<SetT | null>((best, x) => (rank(x) > (best ? rank(best) : -1) ? x : best), null),
    }));
    const bestIdx = perSession.reduce((bi, p, i) => (value(p.top) > value(perSession[bi]?.top ?? null) ? i : bi), 0);
    const best = perSession[bestIdx];
    const metricUnit = e.tracking === 'duration' ? 's' : loaded ? unit : 'reps';

    // The chart, drawn in a 358×150 box (the phone's content width), as the web's LineChart.
    const pts = perSession.filter((p) => p.top).map((p) => ({ x: p.at, y: value(p.top) }));
    const W = 358, H = 150, pad = { t: 12, r: 8, b: 12, l: 8 };
    let line = '', area = '';
    let dots: { key: string; x: number; y: number }[] = [];
    if (pts.length >= 2) {
      const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
      const minX = Math.min(...xs), maxX = Math.max(...xs);
      let minY = Math.min(...ys), maxY = Math.max(...ys);
      if (minY === maxY) { minY -= 1; maxY += 1; }
      const span = maxY - minY;
      minY -= span * 0.15; maxY += span * 0.15;
      const sx = (x: number) => pad.l + (maxX === minX ? (W - pad.l - pad.r) / 2 : ((x - minX) / (maxX - minX)) * (W - pad.l - pad.r));
      const sy = (y: number) => pad.t + (1 - (y - minY) / (maxY - minY)) * (H - pad.t - pad.b);
      dots = pts.map((p, i) => ({ key: `${i}`, x: Math.round(sx(p.x) * 10) / 10, y: Math.round(sy(p.y) * 10) / 10 }));
      line = dots.map((p, i) => `${i ? 'L' : 'M'}${p.x},${p.y}`).join(' ');
      area = `${line} L${dots[dots.length - 1].x},${H} L${dots[0].x},${H} Z`;
    }
    const last = pts[pts.length - 1];

    const out: Detail = {
      id: e._id,
      slug: e.slug,
      name: e.name,
      eyebrow: [e.primaryGroups[0] ?? '', mainEquipment(e.equipment)].filter(Boolean).join(' — '),
      equipment: e.equipment.join(', '),
      custom: !!e.custom || e.kind === 'custom',
      trackingLabel: TRACKING_LABEL[e.tracking] ?? '',
      thumb: e.thumbnailUrl ?? '',
      video: vid ? `https://www.youtube.com/watch?v=${vid}` : '',
      poster: vid ? `https://i.ytimg.com/vi/${vid}/hqdefault.jpg` : '',
      steps,
      cue: e.cues[0] ?? '',
      primary: primary.map((m) => m.name).join(', '),
      secondary: secondary.map((m) => m.name).join(', '),
      sessionCount: e.sessions.length,
      metricName: e.tracking === 'duration' ? 'Longest hold' : loaded ? 'Heaviest set' : 'Most reps',
      bestText: best?.top ? setText(best.top, e.tracking, unit) : '',
      bestDate: best?.top ? dayMonth(best.at) : '',
      e1rm: e.stats?.bestE1rmKg && loaded ? `${num(weight(e.stats.bestE1rmKg, unit) ?? 0)}` : '',
      unit,
      totalSets: e.stats?.totalSets ?? 0,
      lastDone: e.stats?.lastDoneAt ? dayMonth(e.stats.lastDoneAt) : '',
      chartLine: line,
      chartArea: area,
      chartDots: dots,
      chartFrom: pts.length >= 2 ? dayMonth(pts[0].x) : '',
      chartTo: pts.length >= 2 ? dayMonth(last.x) : '',
      chartLast: last ? `${num(last.y)}` : '',
      chartUnit: metricUnit,
      sessions: e.sessions.map((s) => ({
        workoutId: s.workoutId,
        date: dayMonth(s.at),
        title: s.title,
        sets: s.sets.map((x, i) => ({ key: `${i}`, text: setText(x, e.tracking, unit), pr: !!x.isPr })),
      })),
    };
    return out;
  },

  // `groups` is comma-separated. Answers the new exercise's id and slug.
  libraryCreate: async ([name, groups, tracking], store) => {
    const made = await legacyWriteWith<string>(store, 'create_custom_exercise', {
      name: name.trim(),
      primaryGroups: groups ? groups.split(',').filter(Boolean) : [],
      tracking,
    });
    if (!made.ok) return { ok: false, error: made.error, id: '', slug: '' };
    try {
      const e = await legacyTool<{ slug: string }>(store, 'get_exercise', { id: made.value, historyLimit: 1 });
      return { ok: true, error: '', id: made.value, slug: e.slug };
    } catch (e) {
      if (isBake(e)) throw e;
      return { ok: true, error: '', id: made.value, slug: made.value };
    }
  },
};
