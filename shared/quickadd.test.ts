import { describe, expect, it } from 'vitest';
import {
  parseQuickAdd,
  planQuickAdd,
  quickChips,
  quickClock,
  quickDateLabel,
  quickDays,
  quickLength,
  quickSummary,
  quickTaskDue,
  type QuickContext,
} from './quickadd';

const areas = [
  { id: 'deep', name: 'Deep work' },
  { id: 'work', name: 'Work' },
  { id: 'side', name: 'Side project' },
  { id: 'gym', name: 'Gym' },
  { id: 'health', name: 'Health' },
  { id: 'old', name: 'Old stuff', archived: true },
];
const ctx = (nowMin = 10 * 60, today = '2026-12-01'): QuickContext => ({ today, nowMin, areas });

describe('parseQuickAdd', () => {
  it('reads the brief: gym tomorrow 7am 1h #health', () => {
    const p = parseQuickAdd('gym tomorrow 7am 1h #health', ctx());
    expect(p).toMatchObject({
      title: 'gym',
      date: '2026-12-02',
      start: 7 * 60,
      minutes: 60,
      areaId: 'health',
      areaGuessed: false,
      tag: 'health',
    });
    expect(p.tokens.map((t) => [t.kind, t.text])).toEqual([
      ['date', 'tomorrow'],
      ['time', '7am'],
      ['duration', '1h'],
      ['area', '#health'],
    ]);
  });

  it('keeps emoji and title words around a date and time', () => {
    const line = '🏃🏽 The long run tomorrow 7am #health';
    const parsed = parseQuickAdd(line, ctx());
    expect(parsed).toMatchObject({ title: '🏃🏽 The long run', date: '2026-12-02', start: 420, areaId: 'health' });
    for (const token of parsed.tokens) expect(line.slice(token.at, token.at + token.text.length)).toBe(token.text);
    expect(parseQuickAdd('For the weekend', ctx()).title).toBe('For the weekend');
    expect(parseQuickAdd('Check in', ctx()).title).toBe('Check in');
    expect(parseQuickAdd('Check in tomorrow', ctx()).title).toBe('Check in');
  });

  it('leaves a plain title alone', () => {
    const p = parseQuickAdd('Buy kettlebell chalk', ctx());
    expect(p).toMatchObject({ title: 'Buy kettlebell chalk', date: null, start: null, minutes: null, areaId: null });
    expect(p.tokens).toEqual([]);
  });

  it.each([
    ['call mom at 5pm', 17 * 60],
    ['call mom at 5', 17 * 60],
    ['call mom 7:30pm', 19 * 60 + 30],
    ['call mom 7.30 pm', 19 * 60 + 30],
    ['call mom 19:00', 19 * 60],
    ['call mom @11am', 11 * 60],
    ['lunch at noon', 12 * 60],
    ['standup 12:15', 12 * 60 + 15],
  ])('reads the time in %s', (text, start) => {
    const p = parseQuickAdd(text, ctx(9 * 60));
    expect(p.start).toBe(start);
    expect(p.title).toBe(text.startsWith('lunch') ? 'lunch' : text.startsWith('standup') ? 'standup' : 'call mom');
  });

  it('takes a bare hour that has passed this morning as the evening', () => {
    expect(parseQuickAdd('read at 8', ctx(15 * 60)).start).toBe(20 * 60);
    expect(parseQuickAdd('read at 8', ctx(7 * 60)).start).toBe(8 * 60);
  });

  it('honours a leading zero in 24-hour times, even after that time has passed', () => {
    expect(parseQuickAdd('Swim 06:30', ctx())).toMatchObject({ start: 390, date: '2026-12-02' });
    expect(parseQuickAdd('Swim 05:15–06:15', ctx())).toMatchObject({ start: 315, end: 375, minutes: 60 });
    expect(parseQuickAdd('Swim 06:30pm', ctx()).start).toBe(1110);
  });

  it('moves a time that has already passed today to tomorrow when no date is given', () => {
    const p = parseQuickAdd('stretch 7am', ctx(15 * 60));
    expect(p.date).toBe('2026-12-02');
    expect(parseQuickAdd('stretch 7am today', ctx(15 * 60)).date).toBe('2026-12-01');
  });

  it.each([
    ['deep work 9-11am', 9 * 60, 11 * 60],
    ['deep work 7-9pm', 19 * 60, 21 * 60],
    ['deep work 11-1pm', 11 * 60, 13 * 60],
    ['deep work 10am to 12pm', 10 * 60, 12 * 60],
    ['deep work 19:00–20:30', 19 * 60, 20 * 60 + 30],
    ['deep work from 9 to 11', 9 * 60, 11 * 60],
  ])('reads the range in %s', (text, start, end) => {
    const p = parseQuickAdd(text, ctx(8 * 60));
    expect([p.start, p.end, p.minutes]).toEqual([start, end, end - start]);
    expect(p.title).toBe('deep work');
  });

  it.each([
    ['plan week 45m', 45],
    ['plan week 45 mins', 45],
    ['plan week for 90 minutes', 90],
    ['plan week 1.5h', 90],
    ['plan week 1h30', 90],
    ['plan week 2 hours', 120],
    ['plan week for half an hour', 30],
    ['plan week for an hour', 60],
  ])('reads the length in %s', (text, minutes) => {
    const p = parseQuickAdd(text, ctx());
    expect(p.minutes).toBe(minutes);
    expect(p.title).toBe('plan week');
  });

  it.each([
    ['pay rent today', '2026-12-01'],
    ['pay rent tomorrow', '2026-12-02'],
    ['pay rent tmrw', '2026-12-02'],
    ['pay rent day after tomorrow', '2026-12-03'],
    ['pay rent fri', '2026-12-04'],
    ['pay rent on friday', '2026-12-04'],
    ['pay rent tuesday', '2026-12-08'],
    ['pay rent this tuesday', '2026-12-01'],
    ['pay rent next week', '2026-12-07'],
    ['pay rent in 3 days', '2026-12-04'],
    ['pay rent in a week', '2026-12-08'],
    ['pay rent dec 5', '2026-12-05'],
    ['pay rent 5th december', '2026-12-05'],
    ['pay rent on 3 jan', '2027-01-03'],
    ['pay rent 25/12', '2026-12-25'],
  ])('reads the date in %s', (text, date) => {
    const p = parseQuickAdd(text, ctx());
    expect(p.date).toBe(date);
    expect(p.title).toBe('pay rent');
  });

  it('puts tonight or this evening, typed once the evening is under way, at the next slot today', () => {
    expect(parseQuickAdd('dinner tonight', ctx(20 * 60 + 5))).toMatchObject({
      title: 'dinner',
      date: '2026-12-01',
      start: 20 * 60 + 15,
    });
    expect(parseQuickAdd('call mum this evening', ctx(19 * 60))).toMatchObject({
      title: 'call mum',
      date: '2026-12-01',
      start: 19 * 60,
    });
    expect(parseQuickAdd('dinner tonight', ctx(15 * 60))).toMatchObject({ date: '2026-12-01', start: 18 * 60 });
    expect(parseQuickAdd('walk this morning', ctx(20 * 60))).toMatchObject({ date: '2026-12-02', start: 9 * 60 });
  });

  it('reads sun and sat as days only at the end or after next, this or on', () => {
    expect(parseQuickAdd('buy sun cream', ctx())).toMatchObject({ title: 'buy sun cream', date: null });
    expect(parseQuickAdd('sat nav update', ctx())).toMatchObject({ title: 'sat nav update', date: null });
    expect(parseQuickAdd('buy sun cream sat', ctx())).toMatchObject({ title: 'buy sun cream', date: '2026-12-05' });
    expect(parseQuickAdd('long run sun 7am', ctx())).toMatchObject({ title: 'long run', date: '2026-12-06' });
    expect(parseQuickAdd('on sun call dad', ctx())).toMatchObject({ title: 'call dad', date: '2026-12-06' });
    expect(parseQuickAdd('brunch sunday with Asha', ctx())).toMatchObject({ date: '2026-12-06' });
  });

  it('reads tonight and parts of the day', () => {
    expect(parseQuickAdd('movie tonight', ctx())).toMatchObject({ title: 'movie', date: '2026-12-01', start: 18 * 60 });
    expect(parseQuickAdd('movie tonight at 9', ctx(8 * 60))).toMatchObject({ start: 21 * 60 });
    expect(parseQuickAdd('run tomorrow morning', ctx())).toMatchObject({
      title: 'run',
      date: '2026-12-02',
      start: 9 * 60,
    });
    expect(parseQuickAdd('review in the evening', ctx())).toMatchObject({ title: 'review', start: 18 * 60 });
  });

  it('lets the part of the day decide which half a bare hour is in', () => {
    expect(parseQuickAdd('dinner tomorrow evening at 7', ctx())).toMatchObject({
      title: 'dinner',
      date: '2026-12-02',
      start: 19 * 60,
    });
    expect(parseQuickAdd('run tomorrow morning at 6', ctx())).toMatchObject({
      title: 'run',
      date: '2026-12-02',
      start: 6 * 60,
    });
    expect(parseQuickAdd('walk this afternoon at 4:30', ctx())).toMatchObject({ title: 'walk', start: 16 * 60 + 30 });
    expect(parseQuickAdd('call tomorrow evening at 7am', ctx())).toMatchObject({ title: 'call', start: 7 * 60 });
  });

  it('ends a range at midnight when it runs to midnight or past it', () => {
    const block = (text: string) => {
      const plan = planQuickAdd(parseQuickAdd(text, ctx()), ctx());
      return [plan.start, plan.end];
    };
    expect(block('party 10pm to 12am')).toEqual([22 * 60, 24 * 60]);
    expect(block('party 22:00-00:00')).toEqual([22 * 60, 24 * 60]);
    expect(block('party 10-12am')).toEqual([22 * 60, 24 * 60]);
    expect(block('party 11pm-1am')).toEqual([23 * 60, 24 * 60]);
    expect(block('standup 9am-8am')).toEqual([9 * 60, 9 * 60 + 30]);
  });

  it('matches a tag to an area by name, prefix or word, never an archived one', () => {
    expect(parseQuickAdd('x #deep', ctx()).areaId).toBe('deep');
    expect(parseQuickAdd('x #deepwork', ctx()).areaId).toBe('deep');
    expect(parseQuickAdd('x #project', ctx()).areaId).toBe('side');
    expect(parseQuickAdd('x #GYM', ctx()).areaId).toBe('gym');
    const old = parseQuickAdd('x #old', ctx());
    expect([old.areaId, old.tag]).toEqual([null, 'old']);
  });

  it('guesses the area from a word of the title, and says it guessed', () => {
    const p = parseQuickAdd('Gym tomorrow 7am', ctx());
    expect(p).toMatchObject({ title: 'Gym', areaId: 'gym', areaGuessed: true });
    expect(parseQuickAdd('Deep work on the talk', ctx()).areaId).toBe('deep');
  });

  it('keeps what an ignored kind would have read in the title', () => {
    const p = parseQuickAdd('Sun salutation 7am', { ...ctx(6 * 60), ignore: ['date'] });
    expect(p).toMatchObject({ title: 'Sun salutation', date: null, start: 7 * 60 });
    expect(parseQuickAdd('Read 1984 at 9pm', { ...ctx(), ignore: ['time'] }).title).toBe('Read 1984 at 9pm');
  });

  it('does not read numbers that are not times as times', () => {
    expect(parseQuickAdd('Read chapter 7', ctx())).toMatchObject({ title: 'Read chapter 7', start: null });
    expect(parseQuickAdd('Buy 2 kg rice', ctx())).toMatchObject({ title: 'Buy 2 kg rice', start: null, minutes: null });
    expect(parseQuickAdd('Do 3x5 squats', ctx()).start).toBeNull();
  });

  it('ignores an impossible time or date', () => {
    expect(parseQuickAdd('x 25:00', ctx()).start).toBeNull();
    expect(parseQuickAdd('x 13pm', ctx()).start).toBeNull();
    expect(parseQuickAdd('x 31/2', ctx()).date).toBeNull();
  });
});

describe('planQuickAdd', () => {
  it('makes a timed entry a block and an untimed one an inbox task', () => {
    const c = ctx();
    expect(planQuickAdd(parseQuickAdd('gym tomorrow 7am 1h #health', c), c)).toEqual({
      kind: 'block',
      title: 'gym',
      date: '2026-12-02',
      start: 420,
      end: 480,
      areaId: 'health',
      dueMin: null,
    });
    expect(planQuickAdd(parseQuickAdd('buy chalk', c), c)).toMatchObject({ kind: 'task', dueMin: null });
    expect(planQuickAdd(parseQuickAdd('pay rent fri', c), c)).toMatchObject({
      kind: 'task',
      date: '2026-12-04',
      dueMin: 540,
    });
  });

  it('keeps the details a task cannot store and really clears the due time with No date', () => {
    const c = ctx();
    const parsed = parseQuickAdd('Read for 30 mins #books tomorrow 7am', c);
    const plan = planQuickAdd(parsed, c, { kind: 'task', date: null });
    expect(plan).toMatchObject({ title: 'Read for 30 mins #books', dueMin: null });
    expect(quickChips(parsed, plan, c, { kind: 'task', date: null }).map((chip) => chip.label)).toEqual([
      'Task · Inbox',
      'No date',
    ]);
    expect(planQuickAdd(parseQuickAdd('Check #123 tomorrow', c), c).title).toBe('Check #123');
  });

  it('does not assign an unmatched tag to the first area', () => {
    const c = ctx();
    const p = parseQuickAdd('Visit museum 10am #weekend', c);
    expect(planQuickAdd(p, c).areaId).toBe('');
    expect(planQuickAdd(p, c, { areaId: 'gym' }).areaId).toBe('gym');
  });

  it('never offers an empty area picker or silently saves to an archived area', () => {
    const c = { ...ctx(), areas: areas.filter((a) => a.archived) };
    const p = parseQuickAdd('Read at 8pm', c);
    const plan = planQuickAdd(p, c, { areaId: 'old' });
    expect(plan.areaId).toBe('');
    expect(quickChips(p, plan, c).some((chip) => chip.kind === 'area')).toBe(false);
    const tagged = parseQuickAdd('Read at 8pm #family', c);
    expect(quickChips(tagged, planQuickAdd(tagged, c), c).some((chip) => chip.kind === 'area')).toBe(true);
  });

  it('defaults a block to the next quarter hour, 30 minutes, and the first area', () => {
    const c = ctx(10 * 60 + 7);
    expect(planQuickAdd(parseQuickAdd('write', c), c, { kind: 'block' })).toMatchObject({
      kind: 'block',
      date: '2026-12-01',
      start: 615,
      end: 645,
      areaId: 'deep',
    });
  });

  it('keeps a block inside its day', () => {
    const c = ctx(23 * 60 + 20);
    const late = planQuickAdd(parseQuickAdd('call', c), c, { kind: 'block' });
    expect([late.start, late.end]).toEqual([1410, 1440]);
    const later = ctx(23 * 60 + 50);
    const last = planQuickAdd(parseQuickAdd('call', later), later, { kind: 'block' });
    expect([last.start, last.end]).toEqual([1430, 1440]);
    const finalMinutes = ctx(23 * 60 + 57);
    const final = planQuickAdd(parseQuickAdd('call', finalMinutes), finalMinutes, { kind: 'block' });
    expect([final.start, final.end]).toEqual([1435, 1440]);
    const long = planQuickAdd(parseQuickAdd('party 11pm 3h', c), c);
    expect([long.start, long.end]).toEqual([23 * 60, 1440]);
  });

  it('lets a fix win over what was read', () => {
    const c = ctx();
    const p = parseQuickAdd('gym tomorrow 7am 1h #health', c);
    expect(planQuickAdd(p, c, { start: 8 * 60, minutes: 45, areaId: 'gym', date: '2026-12-03' })).toMatchObject({
      date: '2026-12-03',
      start: 480,
      end: 525,
      areaId: 'gym',
    });
    expect(planQuickAdd(p, c, { kind: 'task' })).toMatchObject({ kind: 'task', dueMin: 420 });
  });
});

describe('labels and chips', () => {
  it('words dates, clocks and lengths', () => {
    expect(quickDateLabel('2026-12-01', '2026-12-01')).toBe('Today');
    expect(quickDateLabel('2026-12-02', '2026-12-01')).toBe('Tomorrow');
    expect(quickDateLabel('2026-12-04', '2026-12-01')).toBe('Fri');
    expect(quickDateLabel('2026-12-25', '2026-12-01')).toBe('Fri 25 Dec');
    expect(quickClock(7 * 60 + 5)).toBe('7:05');
    expect(quickLength(90)).toBe('1h 30m');
    expect(quickLength(45)).toBe('45m');
    expect(quickLength(120)).toBe('2h');
  });

  it('marks what was read, and warns about a tag with no area', () => {
    const c = ctx();
    const p = parseQuickAdd('gym tomorrow 7am 1h #fitness', c);
    const chips = quickChips(p, planQuickAdd(p, c), c);
    expect(chips.map((x) => [x.kind, x.label, x.parsed, x.warn])).toEqual([
      ['what', 'Time block', false, false],
      ['date', 'Tomorrow', true, false],
      ['time', '7:00–8:00', true, false],
      ['duration', '1h', true, false],
      ['area', '#fitness · pick an area', true, true],
    ]);
    const task = parseQuickAdd('pay rent fri', c);
    expect(quickChips(task, planQuickAdd(task, c), c).map((x) => x.label)).toEqual(['Task · Inbox', 'Fri', 'Due 9:00']);
  });

  it('says what was added, and offers the next eight days', () => {
    const c = ctx();
    const block = parseQuickAdd('gym tomorrow 7am 1h', c);
    expect(quickSummary(planQuickAdd(block, c), c.today)).toBe('Added gym · Tomorrow 7:00');
    const task = parseQuickAdd('pay rent fri', c);
    expect(quickSummary(planQuickAdd(task, c), c.today)).toBe('Added to Inbox · due Fri 9:00');
    const loose = parseQuickAdd('buy chalk', c);
    expect(quickSummary(planQuickAdd(loose, c), c.today)).toBe('Added to Inbox');
    expect(quickDays(c.today).map((d) => d.label)).toEqual([
      'Today',
      'Tomorrow',
      'Thu',
      'Fri',
      'Sat',
      'Sun',
      'Mon',
      'Tue 8 Dec',
    ]);
  });
});

describe('task reminders during the repeated hour', () => {
  const first = Date.parse('2027-11-07T05:30:00Z');
  const second = Date.parse('2027-11-07T06:30:00Z');
  const offset = (at: number) => (at < Date.parse('2027-11-07T06:00:00Z') ? -240 : -300);
  it('uses the next 01:30 if the first already passed in New York', () => {
    expect(quickTaskDue(first, second - 900000, offset)).toBe(second);
    expect(quickTaskDue(first, first - 900000, offset)).toBe(first);
  });
  it('leaves ordinary past times alone and handles half-hour changes', () => {
    expect(quickTaskDue(first, second + 900000, offset)).toBe(first);
    expect(quickTaskDue(first, first + 60000, () => 330)).toBe(first);
    expect(quickTaskDue(first, first + 900000, (at) => (at < first + 600000 ? 660 : 630))).toBe(first + 1800000);
  });
});
