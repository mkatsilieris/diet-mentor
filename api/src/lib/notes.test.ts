import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NotePlacementError, coachContext, overlaps, placeNote, type Note, type Placement } from './notes.js';

const TODAY = '2026-12-21';
const place = (p: Placement, active: number | null = 3, diets = [3, 5]) => placeNote(p, TODAY, active, (id) => diets.includes(id));
const refused = (p: Placement, re: RegExp, active: number | null = 3) =>
  assert.throws(() => place(p, active), (e: unknown) => e instanceof NotePlacementError && re.test(e.message));

test('each kind is placed on the calendar by its own fields', () => {
  assert.deepEqual(place({ kind: 'about', topic: 'character' }), { kind: 'about', topic: 'character', starts_on: null, ends_on: null, diet_id: null });
  assert.equal(place({ kind: 'about' }).topic, 'other');
  assert.deepEqual(place({ kind: 'day', day: '2026-12-24' }), { kind: 'day', topic: null, starts_on: '2026-12-24', ends_on: '2026-12-24', diet_id: null });
  const feb = place({ kind: 'month', month: '2028-02' });
  assert.deepEqual([feb.starts_on, feb.ends_on], ['2028-02-01', '2028-02-29']);
  const trip = place({ kind: 'period', starts_on: '2026-12-28', ends_on: '2027-01-03' });
  assert.deepEqual([trip.starts_on, trip.ends_on], ['2026-12-28', '2027-01-03']);
  assert.equal(place({ kind: 'period', starts_on: '2026-12-25' }).ends_on, '2026-12-25');
});

test('a topic or a date sent for another kind is ignored', () => {
  const p = place({ kind: 'day', day: '2026-12-20', topic: 'health', diet_id: 5, month: '2026-01' });
  assert.deepEqual([p.topic, p.diet_id, p.starts_on], [null, null, '2026-12-20']);
});

test('a diet note goes to the running diet unless another of the person is named', () => {
  assert.equal(place({ kind: 'diet' }).diet_id, 3);
  assert.equal(place({ kind: 'diet', diet_id: 5 }).diet_id, 5);
  refused({ kind: 'diet', diet_id: 99 }, /δεν βρέθηκε/);
  refused({ kind: 'diet' }, /Δεν τρέχει δίαιτα/, null);
});

test('missing, wrong or far away dates are refused with a Greek message', () => {
  refused({ kind: 'day' }, /Λείπει η μέρα/);
  refused({ kind: 'day', day: '2026-02-30' }, /Μη έγκυρη/);
  refused({ kind: 'month', month: '2026-13' }, /ΕΕΕΕ-ΜΜ/);
  refused({ kind: 'period', starts_on: '2026-12-28', ends_on: '2026-12-27' }, /πριν από την αρχή/);
  refused({ kind: 'period', starts_on: '2026-01-01', ends_on: '2027-01-02' }, /πάνω από έναν χρόνο/);
  refused({ kind: 'day', day: '2029-01-01' }, /δύο χρόνια/);
  refused({ kind: 'day', day: '2020-01-01' }, /πολύ παλιά/);
});

let nextId = 1;
const note = (n: Partial<Note>): Note => ({
  id: nextId++,
  kind: 'day',
  topic: null,
  starts_on: null,
  ends_on: null,
  diet_id: null,
  title: null,
  body: 'x',
  author: 'me',
  created_at: '',
  updated_at: '',
  ...n,
});

test('overlaps: inclusive at both ends; notes without dates never overlap', () => {
  const trip = { starts_on: '2026-12-28', ends_on: '2027-01-03' };
  assert.ok(overlaps(trip, '2027-01-03', '2027-01-10'));
  assert.ok(overlaps(trip, '2026-12-01', '2026-12-28'));
  assert.ok(!overlaps(trip, '2027-01-04', '2027-01-10'));
  assert.ok(!overlaps({ starts_on: null, ends_on: null }, '2000-01-01', '2100-01-01'));
});

test('the coach context sorts the notes into who, now, coming and recent', () => {
  const character = note({ kind: 'about', topic: 'character', body: 'Τρώει όταν αγχώνεται' });
  const coaching = note({ kind: 'about', topic: 'coaching', body: 'Θέλει ευθέως' });
  const food = note({ kind: 'about', topic: 'food', body: 'Δεν τρώει ψάρι' });
  const thisDiet = note({ kind: 'diet', diet_id: 3 });
  const oldDiet = note({ kind: 'diet', diet_id: 1 });
  const december = note({ kind: 'month', starts_on: '2026-12-01', ends_on: '2026-12-31' });
  const november = note({ kind: 'month', starts_on: '2026-11-01', ends_on: '2026-11-30' });
  const todayNote = note({ kind: 'day', starts_on: '2026-12-21', ends_on: '2026-12-21' });
  const yesterday = note({ kind: 'day', starts_on: '2026-12-20', ends_on: '2026-12-20' });
  const weekAgo = note({ kind: 'day', starts_on: '2026-12-14', ends_on: '2026-12-14' });
  const tooOld = note({ kind: 'day', starts_on: '2026-12-13', ends_on: '2026-12-13' });
  const busyWeek = note({ kind: 'period', starts_on: '2026-12-18', ends_on: '2026-12-23' });
  const trip = note({ kind: 'period', starts_on: '2026-12-28', ends_on: '2027-01-03' });
  const party = note({ kind: 'day', starts_on: '2026-12-24', ends_on: '2026-12-24' });
  const farAway = note({ kind: 'period', starts_on: '2027-03-01', ends_on: '2027-03-05' });

  const c = coachContext(
    [trip, party, farAway, busyWeek, tooOld, weekAgo, yesterday, todayNote, november, december, oldDiet, thisDiet, food, coaching, character],
    TODAY,
    3,
  );
  const ids = (list: Note[]) => list.map((n) => n.id);
  assert.deepEqual(ids(c.about), ids([character, food, coaching]));
  assert.deepEqual(ids(c.diet), ids([thisDiet]));
  assert.deepEqual(ids(c.month), ids([december]));
  assert.deepEqual(ids(c.today), ids([todayNote]));
  assert.deepEqual(ids(c.now), ids([busyWeek]));
  assert.deepEqual(ids(c.coming), ids([party, trip]));
  assert.deepEqual(ids(c.recent), ids([yesterday, weekAgo]));

  assert.deepEqual(coachContext([thisDiet], TODAY, null).diet, []);
});
