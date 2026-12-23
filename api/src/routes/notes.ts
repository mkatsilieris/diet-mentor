import { Router, type Request } from 'express';
import { z } from 'zod';
import { pool } from '../db.js';
import { requireAuth } from '../auth.js';
import { HttpError, badRequest, notFound } from '../errors.js';
import { isDay } from '../lib/days.js';
import {
  NOTE_KINDS,
  NOTE_TOPICS,
  NotePlacementError,
  coachContext,
  overlaps,
  placeNote,
  type Note,
  type NoteAuthor,
  type Placement,
} from '../lib/notes.js';
import { today } from '../tracker.js';

/**
 * Notes for the coaching (see lib/notes.ts). The person writes them in the app; Claude writes them
 * through a personal access token, and they are marked as its own.
 */
export const notesRouter = Router();
notesRouter.use(requireAuth);

const MAX_NOTES = 2000;
const COLUMNS = 'id, kind, topic, starts_on, ends_on, diet_id, title, body, author, created_at, updated_at';

const day = z.string().refine(isDay, 'Μη έγκυρη ημερομηνία');
const id = z.coerce.number().int().positive();
const title = z.string().trim().max(120).nullable();
const body = z.string().trim().min(1, 'Γράψε τη σημείωση').max(4000, 'Η σημείωση είναι πάνω από 4.000 χαρακτήρες');
const placement = {
  topic: z.enum(NOTE_TOPICS).nullable().optional(),
  day: day.optional(),
  month: z.string().optional(),
  starts_on: day.optional(),
  ends_on: day.optional(),
  diet_id: z.number().int().positive().nullable().optional(),
};

/** Notes written through a token are Claude's; the app's login session writes the person's own. */
const authorOf = (req: Request): NoteAuthor => (req.apiToken ? 'claude' : 'me');

interface DietRow {
  id: number;
  name: string;
  started_on: string;
  ended_on: string | null;
}

async function loadDiets(userId: number): Promise<DietRow[]> {
  const { rows } = await pool.query<DietRow>('SELECT id, name, started_on, ended_on FROM diets WHERE user_id = $1 ORDER BY started_on', [userId]);
  return rows;
}

function place(p: Placement, diets: DietRow[]) {
  try {
    const active = diets.find((d) => d.ended_on === null)?.id ?? null;
    return placeNote(p, today(), active, (dietId) => diets.some((d) => d.id === dietId));
  } catch (err) {
    if (err instanceof NotePlacementError) throw badRequest(err.message);
    throw err;
  }
}

async function ownNote(userId: number, noteId: number): Promise<Note> {
  const { rows } = await pool.query<Note>(`SELECT ${COLUMNS} FROM notes WHERE id = $1 AND user_id = $2`, [noteId, userId]);
  if (!rows[0]) throw notFound('Η σημείωση δεν βρέθηκε');
  return rows[0];
}

/** Every note, or the ones of a kind / a diet / covering days from..to. Newest dates first, then "about me". */
notesRouter.get('/', async (req, res) => {
  const f = z
    .object({ kind: z.enum(NOTE_KINDS).optional(), diet_id: id.optional(), from: day.optional(), to: day.optional() })
    .parse(req.query);
  const { rows } = await pool.query<Note>(
    `SELECT ${COLUMNS} FROM notes
      WHERE user_id = $1 AND ($2::text IS NULL OR kind = $2) AND ($3::int IS NULL OR diet_id = $3)
      ORDER BY starts_on DESC NULLS LAST, id DESC`,
    [req.user.id, f.kind ?? null, f.diet_id ?? null],
  );
  const from = f.from ?? f.to;
  const to = f.to ?? f.from;
  const notes = from && to ? rows.filter((n) => overlaps(n, from, to)) : rows;
  res.json({ notes });
});

/**
 * What the coach should know on a day (default today): who the person is, the notes of the diet
 * running then, of the month, of the day, the periods it falls in, what is coming and the last days.
 */
notesRouter.get('/context', async (req, res) => {
  const d = day.parse(req.query.day ?? today());
  const [diets, notes] = await Promise.all([
    loadDiets(req.user.id),
    pool.query<Note>(`SELECT ${COLUMNS} FROM notes WHERE user_id = $1`, [req.user.id]),
  ]);
  const diet = diets.find((x) => x.started_on <= d && (x.ended_on === null || x.ended_on >= d)) ?? null;
  res.json({
    ...coachContext(notes.rows, d, diet?.id ?? null),
    running_diet: diet && { id: diet.id, name: diet.name, started_on: diet.started_on, ended_on: diet.ended_on },
  });
});

notesRouter.post('/', async (req, res) => {
  const b = z.object({ kind: z.enum(NOTE_KINDS), title: title.optional(), body, ...placement }).parse(req.body);
  const placed = place(b, await loadDiets(req.user.id));

  const count = await pool.query<{ n: number }>('SELECT COUNT(*)::int AS n FROM notes WHERE user_id = $1', [req.user.id]);
  if (count.rows[0].n >= MAX_NOTES) throw new HttpError(409, `Έφτασες τις ${MAX_NOTES} σημειώσεις. Σβήσε κάποιες παλιές.`);

  const author = authorOf(req);
  const { rows } = await pool.query<Note>(
    `INSERT INTO notes (user_id, kind, topic, starts_on, ends_on, diet_id, title, body, author)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING ${COLUMNS}`,
    [req.user.id, placed.kind, placed.topic, placed.starts_on, placed.ends_on, placed.diet_id, b.title || null, b.body, author],
  );
  req.log.info({ user: req.user.id, note: rows[0].id, kind: placed.kind, author }, 'note added');
  res.status(201).json({ note: rows[0] });
});

/** Changes the text and/or where the note sits. The kind stays; send only what changes. */
notesRouter.patch('/:id', async (req, res) => {
  const b = z.object({ title: title.optional(), body: body.optional(), ...placement }).parse(req.body ?? {});
  const note = await ownNote(req.user.id, id.parse(req.params.id));

  // what was there, with the change on top, placed again so that the same checks apply
  const was: Placement = {
    kind: note.kind,
    topic: note.topic,
    day: note.kind === 'day' ? (note.starts_on ?? undefined) : undefined,
    month: note.kind === 'month' ? note.starts_on?.slice(0, 7) : undefined,
    starts_on: note.starts_on ?? undefined,
    ends_on: note.ends_on ?? undefined,
    diet_id: note.diet_id,
  };
  const change = Object.fromEntries(Object.entries(b).filter(([k, v]) => v !== undefined && k !== 'title' && k !== 'body'));
  const placed = place({ ...was, ...change }, await loadDiets(req.user.id));

  const { rows } = await pool.query<Note>(
    `UPDATE notes SET topic = $2, starts_on = $3, ends_on = $4, diet_id = $5, title = $6, body = $7, updated_at = now()
      WHERE id = $1 RETURNING ${COLUMNS}`,
    [note.id, placed.topic, placed.starts_on, placed.ends_on, placed.diet_id, b.title !== undefined ? b.title || null : note.title, b.body ?? note.body],
  );
  res.json({ note: rows[0] });
});

notesRouter.delete('/:id', async (req, res) => {
  const note = await ownNote(req.user.id, id.parse(req.params.id));
  await pool.query('DELETE FROM notes WHERE id = $1', [note.id]);
  req.log.info({ user: req.user.id, note: note.id }, 'note deleted');
  res.status(204).end();
});
