import { useState, type FormEvent } from 'react';
import { api, errorMessage } from '../api';
import { dayFull, dayShort, monthLabel } from '../format';
import type { Day, Note, NoteKind, NoteTopic } from '../types';
import { ErrorBox, Field } from './ui';

export const TOPIC_LABEL: Record<NoteTopic, string> = {
  character: 'Χαρακτήρας',
  habits: 'Συνήθειες',
  food: 'Φαγητά που μου αρέσουν ή όχι',
  health: 'Υγεία',
  motivation: 'Κίνητρα και στόχοι',
  coaching: 'Πώς να με καθοδηγείς',
  other: 'Άλλο',
};
export const TOPICS = Object.keys(TOPIC_LABEL) as NoteTopic[];

/** Where the note sits, in words: 'Χαρακτήρας', '24/12', 'Δεκ 2026', '28/12 – 3/1/2027'. */
export function noteWhen(n: Note, dietName?: (id: number) => string | undefined): string {
  switch (n.kind) {
    case 'about':
      return TOPIC_LABEL[n.topic ?? 'other'];
    case 'day':
      return dayFull(n.starts_on!);
    case 'month':
      return monthLabel(n.starts_on!);
    case 'period':
      return n.starts_on === n.ends_on ? dayFull(n.starts_on!) : `${dayShort(n.starts_on!)} – ${dayFull(n.ends_on!)}`;
    case 'diet':
      return dietName?.(n.diet_id!) ?? 'Δίαιτα';
  }
}

/** One note: where it sits, its text, who wrote it, and the edit / delete buttons. */
export function NoteItem({
  note,
  when = true,
  dietName,
  onEdit,
  onDelete,
}: {
  note: Note;
  when?: boolean;
  dietName?: (id: number) => string | undefined;
  onEdit?: (n: Note) => void;
  onDelete?: (n: Note) => void;
}) {
  return (
    <li className="list-item static note-item">
      <div className="list-main">
        <div className="note-head">
          {when && <span className="muted small">{noteWhen(note, dietName)}</span>}
          {note.author === 'claude' && <span className="chip small note-claude">Claude</span>}
        </div>
        {note.title && <div className="list-title">{note.title}</div>}
        <p className="note-body">{note.body}</p>
      </div>
      {onEdit && (
        <button type="button" className="btn-icon" onClick={() => onEdit(note)} aria-label="Διόρθωση σημείωσης">
          ✎
        </button>
      )}
      {onDelete && (
        <button type="button" className="btn-icon" onClick={() => onDelete(note)} aria-label="Διαγραφή σημείωσης">
          ✕
        </button>
      )}
    </li>
  );
}

export interface DietOption {
  id: number;
  name: string;
  active: boolean;
}

/** New note of a kind, or the change of one. Calls onSaved after the API took it. */
export function NoteForm({
  kind,
  today,
  diets = [],
  editing,
  defaultDay,
  compact = false,
  onSaved,
  onCancel,
}: {
  kind: NoteKind;
  today: Day;
  diets?: DietOption[];
  editing?: Note | null;
  defaultDay?: Day;
  compact?: boolean;
  onSaved: () => Promise<void> | void;
  onCancel?: () => void;
}) {
  const start = editing?.starts_on ?? defaultDay ?? today;
  const [topic, setTopic] = useState<NoteTopic>(editing?.topic ?? 'character');
  const [day, setDay] = useState<Day>(start);
  const [month, setMonth] = useState(start.slice(0, 7));
  const [from, setFrom] = useState<Day>(start);
  const [to, setTo] = useState<Day>(editing?.ends_on ?? start);
  const [dietId, setDietId] = useState<number | ''>(editing?.diet_id ?? diets.find((d) => d.active)?.id ?? diets[0]?.id ?? '');
  const [title, setTitle] = useState(editing?.title ?? '');
  const [body, setBody] = useState(editing?.body ?? '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (kind === 'diet' && dietId === '') return setError('Δεν υπάρχει δίαιτα για να γράψεις σημείωση');
    const where =
      kind === 'about'
        ? { topic }
        : kind === 'day'
          ? { day }
          : kind === 'month'
            ? { month }
            : kind === 'period'
              ? { starts_on: from, ends_on: to < from ? from : to }
              : { diet_id: dietId };
    setBusy(true);
    setError(null);
    try {
      const text = { title: title.trim() || null, body };
      if (editing) await api(`/notes/${editing.id}`, { method: 'PATCH', body: { ...text, ...where } });
      else await api('/notes', { method: 'POST', body: { kind, ...text, ...where } });
      if (!editing) {
        setTitle('');
        setBody('');
      }
      await onSaved();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="stack">
      <ErrorBox error={error} />
      {kind === 'about' && (
        <Field label="Θέμα">
          <select value={topic} onChange={(e) => setTopic(e.target.value as NoteTopic)}>
            {TOPICS.map((t) => (
              <option key={t} value={t}>
                {TOPIC_LABEL[t]}
              </option>
            ))}
          </select>
        </Field>
      )}
      {kind === 'day' && !compact && (
        <Field label="Μέρα">
          <input type="date" required value={day} onChange={(e) => setDay(e.target.value)} />
        </Field>
      )}
      {kind === 'month' && (
        <Field label="Μήνας">
          <input type="month" required value={month} onChange={(e) => setMonth(e.target.value)} />
        </Field>
      )}
      {kind === 'period' && (
        <div className="grid-2">
          <Field label="Από">
            <input type="date" required value={from} onChange={(e) => setFrom(e.target.value)} />
          </Field>
          <Field label="Έως">
            <input type="date" required min={from} value={to} onChange={(e) => setTo(e.target.value)} />
          </Field>
        </div>
      )}
      {kind === 'diet' && diets.length > 1 && (
        <Field label="Δίαιτα">
          <select value={dietId} onChange={(e) => setDietId(Number(e.target.value))}>
            {diets.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
                {d.active ? ' (τρέχει)' : ''}
              </option>
            ))}
          </select>
        </Field>
      )}
      {!compact && (
        <Field label="Τίτλος" hint="προαιρετικό">
          <input maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} />
        </Field>
      )}
      <Field label="Σημείωση">
        <textarea required rows={compact ? 2 : 4} maxLength={4000} placeholder={PLACEHOLDER[kind]} value={body} onChange={(e) => setBody(e.target.value)} />
      </Field>
      <div className="row gap">
        <button className="btn btn-primary" disabled={busy}>
          {busy ? 'Αποθήκευση…' : editing ? 'Αποθήκευση' : 'Προσθήκη'}
        </button>
        {onCancel && (
          <button type="button" className="btn" onClick={onCancel}>
            Άκυρο
          </button>
        )}
      </div>
    </form>
  );
}

const PLACEHOLDER: Record<NoteKind, string> = {
  about: 'π.χ. Όταν αγχώνομαι τρώω γλυκά το βράδυ',
  day: 'π.χ. Γάμος φίλου, έφαγα πολύ αλλά χωρίς τύψεις',
  month: 'π.χ. Πολλή δουλειά αυτόν τον μήνα, λίγος ύπνος',
  period: 'π.χ. Εκδρομή στα Ζαγόρια, θα τρώω έξω κάθε μέρα',
  diet: 'π.χ. Σε αυτή τη δίαιτα κόβω το ψωμί το βράδυ',
};
