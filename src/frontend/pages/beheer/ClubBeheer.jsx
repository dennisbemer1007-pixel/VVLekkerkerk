import { useEffect, useState } from 'react';
import { api } from '../../hooks/useApi.js';

export default function ClubBeheer() {
  const [club, setClub] = useState(null);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const load = () =>
    api
      .getClubSettings()
      .then(setClub)
      .catch((e) => setError(e.message));

  useEffect(() => {
    load();
  }, []);

  const run = async (fn, ok) => {
    setBusy(true);
    setError('');
    setMsg('');
    try {
      const res = await fn();
      setMsg(ok(res));
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="space-y-4">
      <div className="vvl-card space-y-3">
        <h2 className="font-heading text-lg font-black uppercase">Seizoen</h2>
        <p className="text-sm text-gray-700">
          Huidig seizoen: <strong>{club?.seasonLabel || '—'}</strong> (1 augustus t/m 31 juli).
          Rollover archiveert teamkoppelingen en start {club?.nextSeasonLabel || 'het volgende seizoen'}.
          Diensten en inhaaldiensten blijven staan.
        </p>
        <button
          type="button"
          className="vvl-btn-primary w-fit"
          disabled={busy}
          onClick={() => {
            if (
              !window.confirm(
                `Nieuw seizoen ${club?.nextSeasonLabel} starten? Teamkoppelingen van ${club?.seasonLabel} worden gearchiveerd.`,
              )
            ) {
              return;
            }
            run(
              () => api.rolloverSeason({ seasonLabel: club?.nextSeasonLabel }),
              (r) => `Seizoen ${r.oldLabel} → ${r.seasonLabel}.`,
            );
          }}
        >
          Nieuw seizoen starten
        </button>
      </div>
      <div className="vvl-card space-y-3">
        <h2 className="font-heading text-lg font-black uppercase">AVG</h2>
        <p className="text-sm text-gray-700">
          Auditlogs ouder dan {club?.auditRetainMonths || 24} maanden worden gewist. Contactgegevens
          van gedeactiveerde accounts na {club?.inactiveRetainMonths || 24} maanden. Roosterhistorie
          blijft.
        </p>
        <button
          type="button"
          className="vvl-btn-outline w-fit"
          disabled={busy}
          onClick={() =>
            run(
              () => api.privacyCleanup(),
              (r) => `${r.auditDeleted} auditregels, ${r.contactsCleared} contact(en) gewist.`,
            )
          }
        >
          Nu opschonen
        </button>
      </div>
      <div className="vvl-card space-y-2 text-sm text-gray-700">
        <h2 className="font-heading text-lg font-black uppercase">Hosting</h2>
        <p>
          Productie: Render Starter (of gelijkwaardig) met persistente schijf via <code>DATA_DIR</code>.
          Render Free is alleen demo — data verdwijnt bij slaapstand. Push en VoetbalAssist blijven
          geparkeerd.
        </p>
      </div>
      {msg ? <p className="text-sm text-emerald-800">{msg}</p> : null}
      {error ? <p className="text-sm text-red-700">{error}</p> : null}
    </section>
  );
}

