import { useEffect, useState } from 'react';
import { toDateInputValue } from '../../utils/formatDate.js';
import { IconButton } from './PersonRowActions.jsx';
import { api } from '../../hooks/useApi.js';

export default function PersonAbsencesEditor({ personId, personName }) {
  const [absences, setAbsences] = useState([]);
  const [form, setForm] = useState({ fromDate: '', toDate: '', note: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = () => {
    api
      .getPersonAbsences(personId)
      .then(setAbsences)
      .catch((e) => setError(e.message));
  };

  useEffect(() => {
    setAbsences([]);
    setError('');
    if (personId) load();
  }, [personId]);

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (!form.fromDate || !form.toDate) {
      setError('Vul begin- en einddatum in.');
      return;
    }
    setBusy(true);
    try {
      await api.createPersonAbsence(personId, form);
      setForm({ fromDate: '', toDate: '', note: '' });
      load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (absenceId) => {
    if (!window.confirm('Deze afwezigheidsperiode verwijderen?')) return;
    try {
      await api.deletePersonAbsence(personId, absenceId);
      load();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <section className="space-y-3 border-t border-vvl-border pt-3">
      <h3 className="font-heading text-base font-black uppercase">Afwezigheid</h3>
      <form onSubmit={submit} className="grid gap-2 sm:grid-cols-2">
        <div>
          <label className="vvl-label">Van</label>
          <input
            type="date"
            className="vvl-input min-h-[44px]"
            value={form.fromDate}
            onChange={(e) => setForm({ ...form, fromDate: e.target.value })}
            required
          />
        </div>
        <div>
          <label className="vvl-label">Tot en met</label>
          <input
            type="date"
            className="vvl-input min-h-[44px]"
            value={form.toDate}
            onChange={(e) => setForm({ ...form, toDate: e.target.value })}
            required
          />
        </div>
        <div className="sm:col-span-2">
          <label className="vvl-label">Notitie</label>
          <input
            className="vvl-input min-h-[44px]"
            value={form.note}
            onChange={(e) => setForm({ ...form, note: e.target.value })}
            placeholder="bijv. vakantie"
          />
        </div>
        <button type="submit" className="vvl-btn-outline min-h-[44px] w-fit" disabled={busy}>
          {busy ? 'Bezig…' : 'Afwezigheid toevoegen'}
        </button>
      </form>
      {error ? <p className="text-sm text-red-700">{error}</p> : null}
      {absences.length === 0 ? (
        <p className="text-sm text-gray-600">Geen afwezigheid voor {personName || 'deze persoon'}.</p>
      ) : (
        <ul className="space-y-2">
          {absences.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span>
                {toDateInputValue(a.fromDate)} t/m {toDateInputValue(a.toDate)}
                {a.note ? ` — ${a.note}` : ''}
              </span>
              <IconButton title="Verwijderen" tone="danger" size="sm" onClick={() => remove(a.id)}>
                🗑
              </IconButton>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
