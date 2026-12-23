import { addDays, isDay, monthEnd, monthStart, type Day } from './days.js';

/**
 * Notes that the person and Claude keep for the coaching: who the person is, what a day, a month or
 * a diet was like, and what is coming (a trip next week). Each note is placed on the calendar by its
 * kind, so "what should the coach know on this day" is a question of overlap. Pure functions, tested.
 */

export const NOTE_KINDS = ['about', 'day', 'month', 'period', 'diet'] as const;
export type NoteKind = (typeof NOTE_KINDS)[number];

/** Topics of the "about me" notes. */
export const NOTE_TOPICS = ['character', 'habits', 'food', 'health', 'motivation', 'coaching', 'other'] as const;
export type NoteTopic = (typeof NOTE_TOPICS)[number];

export type NoteAuthor = 'me' | 'claude';

export interface Note {
  id: number;
  kind: NoteKind;
  topic: NoteTopic | null;
  /** day: that day; month: its first and last day; period: the range; about and diet: null */
  starts_on: Day | null;
  ends_on: Day | null;
  diet_id: number | null;
  title: string | null;
  body: string;
  author: NoteAuthor;
  created_at: string;
  updated_at: string;
}

/** Where the note goes, as asked for. Which fields count depends on the kind. */
export interface Placement {
  kind: NoteKind;
  topic?: NoteTopic | null;
  /** kind day */
  day?: Day;
  /** kind month: 'YYYY-MM' */
  month?: string;
  /** kind period */
  starts_on?: Day;
  ends_on?: Day;
  /** kind diet; missing = the running diet */
  diet_id?: number | null;
}

export type Placed = Pick<Note, 'kind' | 'topic' | 'starts_on' | 'ends_on' | 'diet_id'>;

/** A note longer than a year is no longer a "period": it belongs to "about me". */
export const MAX_PERIOD_DAYS = 366;
/** How far back and ahead notes may be written, in days from today. */
export const PAST_DAYS = 1500;
export const FUTURE_DAYS = 730;

export class NotePlacementError extends Error {}

const fail = (msg: string): never => {
  throw new NotePlacementError(msg);
};

const isMonth = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}$/.test(s) && isDay(`${s}-01`);

/**
 * Turns the request into the stored fields, or throws NotePlacementError with a Greek message.
 * activeDietId is the running diet, the default for kind 'diet'; dietExists checks a given id.
 */
export function placeNote(p: Placement, today: Day, activeDietId: number | null, ownDiet: (id: number) => boolean): Placed {
  const inRange = (d: Day) => {
    if (d < addDays(today, -PAST_DAYS)) fail('Η ημερομηνία είναι πολύ παλιά');
    if (d > addDays(today, FUTURE_DAYS)) fail('Η ημερομηνία είναι πάνω από δύο χρόνια μπροστά');
  };
  const base: Placed = { kind: p.kind, topic: null, starts_on: null, ends_on: null, diet_id: null };

  switch (p.kind) {
    case 'about':
      return { ...base, topic: p.topic ?? 'other' };
    case 'day': {
      const d = p.day ?? fail('Λείπει η μέρα της σημείωσης');
      if (!isDay(d)) fail('Μη έγκυρη ημερομηνία');
      inRange(d);
      return { ...base, starts_on: d, ends_on: d };
    }
    case 'month': {
      const m = p.month ?? fail('Λείπει ο μήνας της σημείωσης');
      if (!isMonth(m)) fail('Ο μήνας γράφεται ΕΕΕΕ-ΜΜ');
      const first = monthStart(`${m}-01`);
      inRange(first);
      return { ...base, starts_on: first, ends_on: monthEnd(first) };
    }
    case 'period': {
      const from = p.starts_on ?? fail('Λείπει η αρχή της περιόδου');
      const to = p.ends_on ?? from;
      if (!isDay(from) || !isDay(to)) fail('Μη έγκυρη ημερομηνία');
      if (to < from) fail('Το τέλος της περιόδου είναι πριν από την αρχή');
      inRange(from);
      inRange(to);
      if (addDays(from, MAX_PERIOD_DAYS) <= to) fail('Η περίοδος είναι πάνω από έναν χρόνο· γράψ’ το καλύτερα στο «Για μένα»');
      return { ...base, starts_on: from, ends_on: to };
    }
    case 'diet': {
      const id = p.diet_id ?? activeDietId ?? fail('Δεν τρέχει δίαιτα· διάλεξε για ποια δίαιτα είναι η σημείωση');
      if (!ownDiet(id)) fail('Η δίαιτα δεν βρέθηκε');
      return { ...base, diet_id: id };
    }
  }
}

/** Does the note cover any day from..to (inclusive)? Notes without dates never do. */
export const overlaps = (n: Pick<Note, 'starts_on' | 'ends_on'>, from: Day, to: Day): boolean =>
  n.starts_on !== null && n.ends_on !== null && n.starts_on <= to && n.ends_on >= from;

/** How many days ahead "coming up" looks, and how many days back the recent day notes go. */
export const AHEAD_DAYS = 30;
export const RECENT_DAYS = 7;

export interface CoachContext {
  day: Day;
  /** who the person is: every "about me" note */
  about: Note[];
  /** notes of the diet that runs on that day */
  diet: Note[];
  /** notes of that month */
  month: Note[];
  /** notes of that day */
  today: Note[];
  /** periods that include the day (e.g. "on holiday until Sunday") */
  now: Note[];
  /** periods and day notes that start in the next AHEAD_DAYS days, soonest first */
  coming: Note[];
  /** day notes of the RECENT_DAYS days before, newest first */
  recent: Note[];
}

/**
 * What a coach should know on a day: the notes sorted into what describes the person, what is
 * true now and what is coming. dietId is the diet that runs on that day, if any.
 */
export function coachContext(notes: Note[], day: Day, dietId: number | null): CoachContext {
  const byStart = (a: Note, b: Note) => (a.starts_on ?? '').localeCompare(b.starts_on ?? '') || a.id - b.id;
  const newest = (a: Note, b: Note) => (b.starts_on ?? '').localeCompare(a.starts_on ?? '') || b.id - a.id;
  const of = (kind: NoteKind) => notes.filter((n) => n.kind === kind);
  const ahead = addDays(day, AHEAD_DAYS);

  return {
    day,
    about: of('about').sort((a, b) => NOTE_TOPICS.indexOf(a.topic ?? 'other') - NOTE_TOPICS.indexOf(b.topic ?? 'other') || a.id - b.id),
    diet: dietId === null ? [] : of('diet').filter((n) => n.diet_id === dietId).sort((a, b) => a.id - b.id),
    month: of('month').filter((n) => overlaps(n, day, day)),
    today: of('day').filter((n) => n.starts_on === day).sort((a, b) => a.id - b.id),
    now: of('period').filter((n) => overlaps(n, day, day)).sort(byStart),
    coming: notes
      .filter((n) => (n.kind === 'period' || n.kind === 'day') && n.starts_on !== null && n.starts_on > day && n.starts_on <= ahead)
      .sort(byStart),
    recent: of('day').filter((n) => overlaps(n, addDays(day, -RECENT_DAYS), addDays(day, -1))).sort(newest),
  };
}
