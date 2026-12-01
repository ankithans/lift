// Seed "Alex", the demo person in the App Store and Google Play screenshots, into a local stand-in
// (mobile/server.ts: Lift's real backend, in memory) through its /test/* routes.
//
//   node tools/store-demo.mjs morning [--port 3240]   a fresh stand-in → Alex on a Thursday at 07:20
//   node tools/store-demo.mjs evening [--port 3240]   then: that evening's session under way, 18:23
//
// `morning` moves the stand-in's clock to the next Thursday, 07:20 in Alex's zone (Asia/Kolkata),
// then writes: the 4-Day Upper / Lower program (Mon Upper B, Tue Lower B, Thu Upper A, Fri Lower A),
// ten weeks of finished sessions (double progression: reps climb, then the weight steps up, so a
// few records fall each week), body weight easing down, the planner's usual day (the Rhythm) with
// the walk done and a check-in, WHOOP scores, and two AI-access tokens. `evening` moves the clock
// to 18:02, starts Upper A, logs bench (a new best) and two rows by 18:23, so the rest timer runs,
// and marks the day's earlier blocks done.
//
// Each prints one JSON line, {"now": <ms>, "date": "YYYY-MM-DD", "zone"}: the moment the
// screenshots show, which docs/launch/store/screenshots/shoot.mjs sets the browser's clock to.
// The stand-in must be fresh (`morning` once per server): its clock only moves forward.
// This script only ever talks to http://127.0.0.1:<port>, never to a deployment.

const args = process.argv.slice(2);
const stage = args.find((a) => !a.startsWith('--') && !/^\d+$/.test(a)) ?? 'help';
const portAt = args.indexOf('--port');
const port = Number(portAt >= 0 ? args[portAt + 1] : (process.env.STORE_DEMO_PORT ?? 3240));
const ZONE = 'Asia/Kolkata';
const WHO = 'alex'; // the stand-in names the person after this: "Alex", alex@example.com

if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error(`--port ${port}: not a port`);
const BASE = `http://127.0.0.1:${port}`; // loopback only: this script cannot reach production

// The stand-in.

async function post(route, body = {}) {
  const res = await fetch(`${BASE}${route}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${WHO}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.error)
    throw new Error(`${route} ${JSON.stringify(body).slice(0, 200)}: ${json.error ?? res.status}`);
  return json.value;
}
const query = (path, a = {}) => post('/test/call', { path, kind: 'query', args: a });
const mutate = (path, a = {}) => post('/test/call', { path, kind: 'mutation', args: a });
const action = (path, a = {}) => post('/test/call', { path, kind: 'action', args: a });
/** Move the stand-in's clock forward to the next hh:mm in Alex's zone (a whole day when it is hh:mm). */
const clockTo = (next) => post('/test/time', { next, zone: ZONE });

async function standIn() {
  const res = await fetch(`${BASE}/`).catch(() => null);
  const text = res ? await res.text() : '';
  if (!text.includes('backend in memory'))
    throw new Error(`${BASE} is not Lift's stand-in: start one with PORT=${port} bun mobile/server.ts`);
}

/** The stand-in's clock: a weigh-in stamped "now", read back and deleted. */
async function standInNow() {
  const id = await mutate('progress:logBodyMetric', { kind: 'weight', value: 77 });
  const rows = await query('progress:bodyMetrics', { kind: 'weight', limit: 5 });
  await mutate('progress:deleteBodyMetric', { metricId: id });
  return rows.find((m) => m._id === id).measuredAt;
}

// Local dates in Alex's zone.

const parts = (ms) =>
  Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: ZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      weekday: 'short',
      hourCycle: 'h23',
    })
      .formatToParts(ms)
      .map((p) => [p.type, p.value]),
  );
const dateOf = (ms) => {
  const p = parts(ms);
  return `${p.year}-${p.month}-${p.day}`;
};
const weekdayOf = (ms) => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(parts(ms).weekday);
/** The instant hh:mm local, `daysAgo` days before the local date of `today`. */
function at(today, daysAgo, hh, mm = 0) {
  const p = parts(today);
  const noon = Date.UTC(+p.year, +p.month - 1, +p.day - daysAgo, 12);
  const q = parts(noon);
  const offset = noon - Date.UTC(+q.year, +q.month - 1, +q.day, +q.hour, +q.minute);
  return Date.UTC(+p.year, +p.month - 1, +p.day - daysAgo, hh, mm) + offset;
}

// A fixed sequence of "random" numbers, so every run seeds the same history.
let seed = 42;
const rand = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;

// The program and how Alex progressed on it.

const WEEKS = 10; // weeks of history before this one
const TODAY = 4; // Thursday
// The week, Monday first: [program day, weekday]. Today (Thursday) is Upper A, with bench.
const SCHEDULE = [
  ['Upper B', 1],
  ['Lower B', 2],
  ['Upper A', 4],
  ['Lower A', 5],
];
// Sessions Alex missed, as `${week}:${day}` (week 0 is ten weeks ago): a slow start, one busy week.
const MISSED = new Set(['0:Upper A', '0:Lower A', '1:Lower A', '6:Lower B']);

// slug → [the weight ten weeks ago, the step it climbs by]. 0: bodyweight, reps only.
const LOADS = {
  'barbell-bench-press': [70, 2.5],
  'chest-supported-machine-row': [50, 2.5],
  'seated-dumbbell-shoulder-press': [20, 2],
  'lat-pulldowns': [55, 2.5],
  'dumbbell-lateral-raises': [8, 1],
  'tricep-bar-pushdowns': [27.5, 2.5],
  'barbell-back-squat': [80, 5],
  'barbell-romanian-deadlift': [70, 5],
  'seated-leg-extensions': [45, 2.5],
  'seated-leg-curls': [35, 2.5],
  'leg-press-calf-raises': [90, 10],
  'low-incline-dumbbell-press': [24, 2],
  'pull-ups': [0, 0],
  'pec-deck-machine-fly': [40, 2.5],
  'lat-focused-cable-row': [45, 2.5],
  'incline-dumbbell-curls': [10, 1],
  'dumbbell-overhead-tricep-extensions': [16, 2],
  'barbell-deadlift': [110, 5],
  'bulgarian-split-squat-glute-focused': [14, 2],
  'barbell-hip-thrust': [90, 10],
  'dumbbell-lying-leg-curls': [12, 1],
  'hanging-leg-raises': [0, 0],
};

/**
 * One exercise's sets in week `k` (0 = ten weeks ago … WEEKS = this week): double progression in
 * three-week waves, each exercise a week out of step with its neighbour, so records are spread out.
 * This week only the day's first lift (order 0) steps up, to a record; the rest repeat last week's
 * weights a rep short, so "Recent records" leads with the big lifts.
 */
function setsFor(slot, k, order) {
  const [from, step] = LOADS[slot.exercise.slug] ?? [20, 2.5];
  if (k === WEEKS && order > 0)
    return setsFor(slot, k - 1, order).map((set) => ({ ...set, reps: Math.max(slot.repLow, set.reps - 1) }));
  const wave = k + (order % 3);
  const level = Math.floor(wave / 3) + (k === WEEKS ? 1 : 0);
  const lift = from > 0 ? from + step * level : 0;
  const reps = k === WEEKS ? 2 : [1, 1, 3][wave % 3];
  const top = Math.min(slot.repHigh, slot.repLow + reps + (from === 0 ? level : 0));
  return Array.from({ length: slot.sets }, (_, i) => ({
    ...(lift > 0 ? { weightKg: lift } : {}),
    reps: Math.max(slot.repLow, top - (i === slot.sets - 1 && (k + order) % 2 === 0 ? 1 : 0)),
    rir: i === slot.sets - 1 ? 1 : 2,
  }));
}

// Stages.

async function morning() {
  if (await query('programs:active'))
    throw new Error('Alex already has a program here: start a fresh stand-in (its clock only moves forward).');

  // The clock: the next Thursday, 07:20.
  await clockTo('07:20');
  for (let n = (TODAY - weekdayOf(await standInNow()) + 7) % 7; n > 0; n--) await clockTo('07:20');
  await mutate('profile:update', {
    displayName: 'Alex',
    unit: 'kg',
    timezone: ZONE,
    weekStartsOn: 1,
    defaultRestSec: 120,
    bodyweightKg: 76.8,
  });
  const weighId = await mutate('progress:logBodyMetric', { kind: 'weight', value: 76.8 }); // today's
  const now = (await query('progress:bodyMetrics', { kind: 'weight', limit: 1 })).find(
    (m) => m._id === weighId,
  ).measuredAt;
  const today = dateOf(now);

  // The program, on Alex's weekdays.
  await mutate('programs:startFromTemplate', { template: 'upper-lower' });
  const program = await query('programs:active');
  const day = Object.fromEntries(program.days.filter((d) => d.kind === 'workout').map((d) => [d.title, d]));
  await mutate('programs:arrangeWeek', {
    slots: Array.from({ length: 7 }, (_, weekday) => {
      const hit = SCHEDULE.find(([, wd]) => wd === weekday);
      return { weekday, dayId: hit ? day[hit[0]]._id : null };
    }),
  });

  // Ten weeks of sessions and this week's Monday and Tuesday, oldest first, from about 18:05.
  for (let k = 0; k <= WEEKS; k++) {
    for (const [title, wd] of SCHEDULE) {
      const daysAgo = (WEEKS - k) * 7 + (TODAY - wd);
      if (daysAgo <= 0 || MISSED.has(`${k}:${title}`)) continue;
      const start = at(now, daysAgo, 18, 2 + Math.floor(rand() * 12));
      await mutate('workouts:log', {
        workout: {
          title,
          programDayId: day[title]._id,
          startedAt: start,
          finishedAt: start + (54 + Math.floor(rand() * 16)) * 60_000,
          exercises: day[title].exercises.map((slot, order) => ({
            exerciseId: slot.exerciseId,
            ...(slot.group ? { group: slot.group } : {}),
            restSec: slot.restSec,
            sets: setsFor(slot, k, order),
          })),
        },
      });
    }
  }

  // Body weight: three mornings a week, easing from about 79.4 kg to today's 76.8 kg.
  for (let daysAgo = (WEEKS + 1) * 7; daysAgo >= 1; daysAgo--) {
    if (![1, 3, 5].includes((TODAY - daysAgo + 70) % 7)) continue;
    const trend = 76.8 + (2.6 * daysAgo) / ((WEEKS + 1) * 7);
    await mutate('progress:logBodyMetric', {
      kind: 'weight',
      value: Math.round((trend + (rand() - 0.5) * 0.6) * 10) / 10,
      measuredAt: at(now, daysAgo, 7, 5 + Math.floor(rand() * 20)),
    });
  }

  // The planner: starter areas and its gym slot, moved to Alex's training days; then the usual day.
  await mutate('planner:setup');
  const rhythm = await query('planner:rhythm');
  const area = Object.fromEntries(rhythm.areas.map((a) => [a.name, a._id]));
  const gym = rhythm.blocks.find((b) => b.kind === 'workout');
  await mutate('planner:setRhythmBlock', {
    id: gym._id,
    weekdays: SCHEDULE.map(([, wd]) => wd),
    start: 18 * 60,
    end: 19 * 60 + 15,
    areaId: gym.areaId,
    title: 'Gym',
    kind: 'workout',
  });
  const ALL = [0, 1, 2, 3, 4, 5, 6];
  const WEEKDAYS = [1, 2, 3, 4, 5];
  const usual = [
    ['Rituals', 'Morning walk', ALL, '6:45', '7:15', { kind: 'ritual' }],
    ['Personal', 'Breakfast and reading', ALL, '7:30', '8:15'],
    ['Deep work', 'Deep work', WEEKDAYS, '9:00', '11:30', { intent: 'Finish the pricing page draft' }],
    ['Work', 'Team standup', WEEKDAYS, '11:30', '12:00', { fixed: true }],
    ['Personal', 'Lunch', ALL, '12:30', '13:15'],
    ['Work', 'Reviews and email', WEEKDAYS, '13:30', '16:00'],
    ['Work', 'Design review', WEEKDAYS, '16:00', '17:00', { fixed: true }],
    ['Side project', 'Side project', ALL, '20:30', '21:30'],
    ['Rituals', 'Wind down', ALL, '22:00', '22:15', { kind: 'ritual' }],
  ];
  const minutes = (hm) => hm.split(':').reduce((h, m) => h * 60 + Number(m), 0);
  for (const [a, title, weekdays, start, end, more = {}] of usual) {
    await mutate('planner:setRhythmBlock', {
      weekdays,
      start: minutes(start),
      end: minutes(end),
      areaId: area[a],
      title,
      kind: more.kind ?? 'block',
      fixed: more.fixed ?? false,
      ...(more.intent ? { intent: more.intent } : {}),
    });
  }
  // Today: the walk done, two steps for the deep-work block, and a good morning's check-in.
  const planned = await query('planner:day', { date: today, nowMin: 7 * 60 + 20 });
  const key = (title) => planned.blocks.find((b) => b.title === title).key;
  await mutate('planner:updateBlock', { date: today, key: key('Morning walk'), status: 'done' });
  await mutate('planner:updateBlock', {
    date: today,
    key: key('Deep work'),
    todos: [
      { text: 'Outline the three tiers', done: false },
      { text: 'Write the FAQ', done: false },
    ],
  });
  await mutate('planner:checkIn', { date: today, energy: 4 });

  // WHOOP: 49 days, because with the stand-in's fixed seed (mobile/server.ts seedWhoop) this week
  // then has a score every day (each night's sleep began after midnight, and Lift files a WHOOP day
  // under the local date its cycle began) and today is a green 89%, with the day's strain at 16.3
  // (which reads right in the evening, after the gym: the Today shots are taken then). To pick again,
  // replay seedWhoop's generator for each day count: wake is 07:00 here, so a night under 7 h starts
  // after midnight and files under its own date.
  await post('/test/whoop', { days: 49 });

  // The agents Alex lets in (Settings → AI access).
  await action('tokens:create', { name: 'Claude' });
  await action('tokens:create', { name: 'ChatGPT' });
  // Both in use this morning (the MCP endpoint stamps a token when an agent calls with it).
  for (const token of await query('tokens:list')) await mutate('agent:touchToken', { tokenId: token._id });

  return { now, date: today, zone: ZONE };
}

async function evening() {
  await clockTo('18:02');
  const program = await query('programs:active');
  const upperA = program.days.find((d) => d.title === 'Upper A');
  const workoutId = await mutate('workouts:start', { programDayId: upperA._id });
  let workout = await query('workouts:get', { workoutId });
  const today = dateOf(workout.startedAt);

  // Bench steps up to a new best; then the first two sets of rows. Each at its minute.
  const [bench, row] = workout.exercises;
  const benchKg = setsFor(upperA.exercises[0], WEEKS, 0)[0].weightKg;
  const rowKg = setsFor(upperA.exercises[1], WEEKS, 1)[0].weightKg;
  const done = [
    [bench, 0, '18:08', { weightKg: benchKg, reps: 8, rir: 2 }],
    [bench, 1, '18:12', { weightKg: benchKg, reps: 8, rir: 2 }],
    [bench, 2, '18:16', { weightKg: benchKg, reps: 7, rir: 1 }],
    [row, 0, '18:19', { weightKg: rowKg, reps: 10, rir: 2 }],
    [row, 1, '18:23', { weightKg: rowKg, reps: 10, rir: 2 }],
  ];
  for (const [ex, i, time, values] of done) {
    await clockTo(time);
    await mutate('workouts:completeSet', { setId: ex.sets[i]._id, ...values });
  }

  // The day so far: everything before the gym happened.
  const plan = await query('planner:day', { date: today, nowMin: 18 * 60 + 23 });
  for (const b of plan.blocks)
    if (b.end <= 18 * 60 && b.status === 'planned')
      await mutate('planner:updateBlock', { date: today, key: b.key, status: 'done' });

  // The screenshots read the clock 30 s into the rest after the last set.
  workout = await query('workouts:get', { workoutId });
  const lastSet = workout.restEndsAt - workout.restTotalSec * 1000;
  return { now: lastSet + 30_000, date: today, zone: ZONE };
}

const STAGES = { morning, evening };
if (!STAGES[stage]) {
  console.log('node tools/store-demo.mjs morning|evening [--port 3240]   (the comment at the top says more)');
  process.exit(stage === 'help' ? 0 : 1);
}
await standIn();
console.log(JSON.stringify(await STAGES[stage]()));
