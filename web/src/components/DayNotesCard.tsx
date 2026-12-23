import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, errorMessage } from '../api';
import { addDays } from '../format';
import type { CoachContext, Day, Note } from '../types';
import { ErrorBox } from './ui';
import { NoteForm, NoteItem } from './NoteParts';

/** On the Today page: the notes of the day shown, the periods it falls in, what comes soon, and a quick day note. */
export function DayNotesCard({ day, today }: { day: Day; today: Day }) {
  const [context, setContext] = useState<CoachContext | null>(null);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setContext(await api<CoachContext>(`/notes/context?day=${day}`));
  }, [day]);

  useEffect(() => {
    setContext(null);
    setAdding(false);
    load().catch((err) => setError(errorMessage(err)));
  }, [load]);

  if (!context) return <ErrorBox error={error} />;

  const isToday = day === today;
  const soon = isToday ? context.coming.filter((n) => n.starts_on! <= addDays(day, 7)) : [];
  const shown: Note[] = [...context.now, ...context.today];

  return (
    <section className="card stack">
      <div className="row between">
        <h2>Σημειώσεις</h2>
        <Link to="/notes" className="small">
          Όλες
        </Link>
      </div>
      <ErrorBox error={error} />
      {shown.length > 0 && <ul className="list plain">{shown.map((n) => <NoteItem key={n.id} note={n} when={n.kind === 'period'} />)}</ul>}
      {soon.length > 0 && (
        <div className="stack tight">
          <span className="muted small">Τις επόμενες 7 μέρες</span>
          <ul className="list plain">{soon.map((n) => <NoteItem key={n.id} note={n} />)}</ul>
        </div>
      )}
      {shown.length === 0 && soon.length === 0 && !adding && <p className="muted small">Τίποτα σημειωμένο για αυτή τη μέρα.</p>}
      {adding ? (
        <NoteForm
          kind="day"
          today={today}
          defaultDay={day}
          compact
          onSaved={async () => {
            setAdding(false);
            await load();
          }}
          onCancel={() => setAdding(false)}
        />
      ) : (
        <div>
          <button type="button" className="btn btn-small" onClick={() => setAdding(true)}>
            + Σημείωση για τη μέρα
          </button>
        </div>
      )}
    </section>
  );
}

