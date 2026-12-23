import { useCallback, useEffect, useState } from 'react';
import { api, errorMessage } from '../api';
import type { CoachContext, DietStats, Note, NoteKind } from '../types';
import { Empty, ErrorBox, InfoBox, Spinner } from '../components/ui';
import { NoteForm, NoteItem, TOPICS, TOPIC_LABEL, type DietOption } from '../components/NoteParts';

type Tab = 'now' | NoteKind;

const TABS: { id: Tab; label: string }[] = [
  { id: 'now', label: 'Τώρα' },
  { id: 'about', label: 'Για μένα' },
  { id: 'period', label: 'Περίοδοι' },
  { id: 'day', label: 'Μέρες' },
  { id: 'month', label: 'Μήνες' },
  { id: 'diet', label: 'Δίαιτες' },
];

const INTRO: Record<NoteKind, string> = {
  about: 'Ποιος είσαι: χαρακτήρας, συνήθειες, τι τρως και τι όχι, υγεία, τι σε κινητοποιεί και πώς θες να σου μιλάνε.',
  period: 'Κάτι που κρατά μερικές μέρες, πριν ή μετά: εκδρομή, γιορτές, εβδομάδα με πολλή δουλειά, αρρώστια.',
  day: 'Τι έγινε μια συγκεκριμένη μέρα ή τι έρχεται (γάμος, τραπέζι, αγώνας).',
  month: 'Πώς πάει ή πώς θα είναι ένας μήνας συνολικά.',
  diet: 'Τι ισχύει σε μια δίαιτα: κανόνες που έβαλες, τι δουλεύει, τι όχι.',
};

/** Notes for the coaching, kept by the person and by Claude; Claude reads them before advising. */
export default function Notes() {
  const [tab, setTab] = useState<Tab>('now');
  const [notes, setNotes] = useState<Note[] | null>(null);
  const [context, setContext] = useState<CoachContext | null>(null);
  const [diets, setDiets] = useState<DietOption[]>([]);
  const [editing, setEditing] = useState<Note | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [n, c, d] = await Promise.all([
      api<{ notes: Note[] }>('/notes'),
      api<CoachContext>('/notes/context'),
      api<{ diets: DietStats[] }>('/diets'),
    ]);
    setNotes(n.notes);
    setContext(c);
    setDiets(d.diets.map((s) => ({ id: s.diet.id, name: s.diet.name, active: s.active })));
  }, []);

  useEffect(() => {
    load().catch((err) => setError(errorMessage(err)));
  }, [load]);

  const dietName = (id: number) => diets.find((d) => d.id === id)?.name;

  async function remove(n: Note) {
    if (!window.confirm('Να σβηστεί η σημείωση;')) return;
    try {
      await api(`/notes/${n.id}`, { method: 'DELETE' });
      if (editing?.id === n.id) setEditing(null);
      await load();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function saved() {
    setEditing(null);
    await load();
  }

  if (!notes || !context) {
    return (
      <div className="page">
        <ErrorBox error={error} />
        {!error && <Spinner full />}
      </div>
    );
  }

  const item = (n: Note, when = true) => (
    <NoteItem key={n.id} note={n} when={when} dietName={dietName} onEdit={(x) => (setEditing(x), setTab(x.kind))} onDelete={remove} />
  );
  const section = (title: string, list: Note[], when = true) =>
    list.length > 0 && (
      <section className="card stack" key={title}>
        <h2>{title}</h2>
        <ul className="list plain">{list.map((n) => item(n, when))}</ul>
      </section>
    );

  const kind = tab === 'now' ? null : tab;
  const ofKind = kind ? notes.filter((n) => n.kind === kind) : [];

  return (
    <div className="page">
      <h1>Σημειώσεις</h1>
      <p className="muted small">
        Ό,τι γράφεις εδώ το διαβάζει το Claude πριν σε συμβουλέψει. Το ίδιο γράφει εδώ ό,τι μαθαίνει για σένα· οι δικές του σημειώσεις έχουν την ένδειξη «Claude».
      </p>
      <ErrorBox error={error} />

      <div className="tabs" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            className={`tab${tab === t.id ? ' active' : ''}`}
            onClick={() => {
              setTab(t.id);
              setEditing(null);
            }}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'now' ? (
        <NowView context={context} section={section} empty={notes.length === 0} />
      ) : (
        <>
          <section className="card stack">
            <h2>{editing ? 'Διόρθωση σημείωσης' : 'Νέα σημείωση'}</h2>
            <p className="muted small">{INTRO[kind!]}</p>
            {kind === 'diet' && diets.length === 0 ? (
              <InfoBox>Δεν υπάρχει δίαιτα ακόμη. Ξεκίνα μία από τις Δίαιτες και γράψε μετά τις σημειώσεις της.</InfoBox>
            ) : (
              <NoteForm
                key={`${kind}-${editing?.id ?? 'new'}`}
                kind={kind!}
                today={context.day}
                diets={diets}
                editing={editing}
                onSaved={saved}
                onCancel={editing ? () => setEditing(null) : undefined}
              />
            )}
          </section>
          {ofKind.length === 0 ? (
            <div className="card">
              <Empty title="Καμία σημείωση ακόμη" />
            </div>
          ) : kind === 'about' ? (
            TOPICS.map((t) => section(TOPIC_LABEL[t], ofKind.filter((n) => n.topic === t), false))
          ) : kind === 'diet' ? (
            diets.map((d) => section(d.active ? `${d.name} (τρέχει)` : d.name, ofKind.filter((n) => n.diet_id === d.id), false))
          ) : (
            section('Όλες', ofKind)
          )}
        </>
      )}
    </div>
  );
}

/** What Claude reads first: what holds now, what is coming, the last days, and who the person is. */
function NowView({
  context: c,
  section,
  empty,
}: {
  context: CoachContext;
  section: (title: string, list: Note[], when?: boolean) => JSX.Element | false;
  empty: boolean;
}) {
  if (empty) {
    return (
      <div className="card">
        <Empty title="Καμία σημείωση ακόμη">
          <p className="small">
            Ξεκίνα από το «Για μένα»: λίγα λόγια για το πώς τρως και τι σε δυσκολεύει. Αν έρχεται κάτι (εκδρομή, γιορτές), γράψ’ το στις «Περιόδους».
          </p>
        </Empty>
      </div>
    );
  }
  return (
    <>
      {section('Ισχύει τώρα', [...c.now, ...c.today])}
      {section('Έρχεται (30 μέρες)', c.coming)}
      {section('Αυτός ο μήνας', c.month, false)}
      {c.running_diet && section(c.running_diet.name, c.diet, false)}
      {section('Τελευταίες μέρες', c.recent)}
      {section('Για μένα', c.about)}
    </>
  );
}
