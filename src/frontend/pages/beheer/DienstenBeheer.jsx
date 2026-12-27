import DienstCard from '../../components/DienstCard.jsx';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../../hooks/useApi.js';
import { compareServicesByDateThenTime, serviceCalendarKey, todayInputValue, toDateInputValue } from '../../utils/formatDate.js';
import { scrollToForm } from '../../utils/scrollToForm.js';
import { matchesForDienstKoppeling } from '../../utils/matchDropdown.js';

export default function DienstenBeheer() {
  const formRef = useRef(null);
  const [services, setServices] = useState([]);
  const [persons, setPersons] = useState([]);
  const [form, setForm] = useState({
    type: 'BAR',
    date: todayInputValue(),
    time: '18:00 - 22:00',
    required: 2,
    note: '',
    active: true,
    draft: false,
    slot: 'EXTRA',
    assignedTeamId: '',
  });
  const [editId, setEditId] = useState(null);
  const [startTime, setStartTime] = useState('18:00');
  const [endTime, setEndTime] = useState('22:00');
  const [matchId, setMatchId] = useState('');
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [enrollPick, setEnrollPick] = useState({});
  const [personSearch, setPersonSearch] = useState({});
  const [dateFrom, setDateFrom] = useState(todayInputValue());
  const [dateTo, setDateTo] = useState('');
  const [personQuery, setPersonQuery] = useState('');
  const [searchParams, setSearchParams] = useSearchParams();
  const statusParam = searchParams.get('status');
  const [occFilter, setOccFilter] = useState(
    ['full', 'almost', 'open'].includes(statusParam) ? statusParam : '',
  );
  const [matches, setMatches] = useState([]);
  const [dutyTeams, setDutyTeams] = useState([]);
  const [teamPick, setTeamPick] = useState({});
  const [addTeamPick, setAddTeamPick] = useState({});

  const load = () =>
    Promise.all([
      api.getServices({ activeOnly: 'false', allDates: 'true', includeDraft: 'true' }),
      api.getPersons(true, { includeNameless: true }),
      api.getMatches().catch(() => []),
      api.getTeams().catch(() => []),
      api.getPlanningRound().catch(() => null),
    ])
      .then(([s, p, m, t, round]) => {
        setServices(s);
        setPersons(p.filter((x) => x.active !== false));
        setMatches(Array.isArray(m) ? m : []);
        setDutyTeams(Array.isArray(t) ? t : []);
        if (round?.fromDate) setDateFrom(toDateInputValue(round.fromDate));
        if (round?.toDate) setDateTo(toDateInputValue(round.toDate));
      })
      .catch((e) => setError(e.message));

  useEffect(() => {
    load();
  }, []);

  useEffect(() => {
    const next = ['full', 'almost', 'open'].includes(statusParam) ? statusParam : '';
    setOccFilter(next);
  }, [statusParam]);

  const filteredServices = useMemo(() => {
    return services
      .filter((s) => {
      const key = serviceCalendarKey(s.date);
      if (s.active === false) return false;
      if (dateFrom && key < dateFrom) return false;
      if (dateTo && key > dateTo) return false;
      if (personQuery.trim()) {
        const q = personQuery.trim().toLowerCase();
        const names = (s.enrollments || []).map((e) => e.person?.name || '').join(' ').toLowerCase();
        const hay = `${names} ${s.note || ''} ${s.activity?.name || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (occFilter && (s.status || '') !== occFilter) return false;
      return true;
    })
      .sort(compareServicesByDateThenTime);
  }, [services, dateFrom, dateTo, personQuery, occFilter]);

  const reset = () => {
    setEditId(null);
    setForm({
      type: 'BAR',
      date: todayInputValue(),
      time: '18:00 - 22:00',
      required: 2,
      note: '',
      active: true,
      draft: false,
      slot: 'EXTRA',
      assignedTeamId: '',
    });
    setStartTime('18:00');
    setEndTime('22:00');
    setMatchId('');
  };

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setMsg('');
    try {
      const location = form.type === 'KITCHEN' ? 'Keuken' : 'Bar';
      const payload = {
        ...form,
        time: `${startTime} - ${endTime}`,
        matchId: matchId || null,
        assignedTeamId: form.assignedTeamId || null,
        required: Number(form.required),
        location,
      };
      if (editId) await api.updateService(editId, payload);
      else await api.createService(payload);
      reset();
      setMsg('Dienst opgeslagen. Je kunt ook datums in het verleden gebruiken (historiek).');
      await load();
    } catch (err) {
      setError(err.message);
    }
  };

  const startEdit = (s) => {
    setEditId(s.id);
    setForm({
      type: s.type || 'BAR',
      date: toDateInputValue(s.date),
      time: s.time,
      required: s.required,
      note: s.note ?? '',
      active: s.active !== false,
      draft: Boolean(s.draft),
      slot: s.slot || 'EXTRA',
      assignedTeamId: String(s.assignedTeamId || s.teamDuties?.[0]?.teamId || ''),
    });
    const parts = String(s.time || '').split('-').map((part) => part.trim());
    setStartTime(parts[0] || '18:00');
    setEndTime(parts[1] || '22:00');
    setMatchId(s.matchId ? String(s.matchId) : '');
    scrollToForm(formRef);
  };

  const addPerson = async (serviceId) => {
    const personId = Number(enrollPick[serviceId]);
    if (!personId) return;
    setError('');
    setMsg('');
      try {
        await api.createEnrollment({ serviceId, personId });
        setEnrollPick({ ...enrollPick, [serviceId]: '' });
        setMsg('Persoon toegevoegd aan dienst.');
        await load();
      } catch (err) {
        if (err.details?.code === 'MATCH_BLOCK' && err.details?.canOverride) {
          if (window.confirm(err.message)) {
            try {
              await api.createEnrollment({ serviceId, personId, ignoreMatchBlock: true });
              setEnrollPick({ ...enrollPick, [serviceId]: '' });
              setMsg('Persoon toegevoegd (wedstrijdblokkade genegeerd, vastgelegd in audit).');
              await load();
              return;
            } catch (e2) {
              setError(e2.message);
              return;
            }
          }
        }
        setError(err.message);
      }
  };

  const removeEnrollment = async (enrollmentId) => {
    setError('');
    setMsg('');
    try {
      await api.deleteEnrollment(enrollmentId);
      setMsg('Inschrijving verwijderd.');
      await load();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <section className="space-y-4">
      <form
        ref={formRef}
        onSubmit={submit}
        className="vvl-card grid gap-3 sm:grid-cols-2 lg:grid-cols-3"
      >
        <h2 className="sm:col-span-2 lg:col-span-3 font-heading text-lg font-black uppercase">
          {editId ? 'Dienst bewerken' : 'Dienst toevoegen'}
        </h2>
        <p className="sm:col-span-2 lg:col-span-3 text-sm text-gray-700">
          Extra bar- of keukendiensten, handmatige wijzigingen, of <strong>historische planning</strong> (datum
          in het verleden) zodat eerdere diensten meetellen. Handmatige diensten worden niet
          overschreven door automatische regels.
        </p>
        <div>
          <label className="vvl-label">Type</label>
          <select
            className="vvl-input"
            value={form.type}
            onChange={(e) => setForm({ ...form, type: e.target.value })}
          >
            <option value="BAR">Bar</option>
            <option value="KITCHEN">Keuken</option>
          </select>
        </div>
        <div>
          <label className="vvl-label">Datum</label>
          <input
            type="date"
            className="vvl-input"
            value={form.date}
            onChange={(e) => setForm({ ...form, date: e.target.value })}
            required
          />
        </div>
        <div>
          <label className="vvl-label">Begintijd</label>
          <input className="vvl-input" value={startTime} onChange={(e) => setStartTime(e.target.value)} required />
        </div>
        <div>
          <label className="vvl-label">Eindtijd</label>
          <input className="vvl-input" value={endTime} onChange={(e) => setEndTime(e.target.value)} required />
        </div>
        <div className="sm:col-span-2 lg:col-span-3">
          <label className="vvl-label">Koppel aan wedstrijd (optioneel)</label>
          <select className="vvl-input" value={matchId} onChange={(e) => setMatchId(e.target.value)}>
            <option value="">— Geen wedstrijd —</option>
            {matchesForDienstKoppeling(matches, { formDate: form.date, selectedId: matchId }).map((match) => (
              <option key={match.id} value={match.id}>
                {new Date(match.date).toLocaleDateString('nl-NL')} {match.time || ''} {match.team?.name || ''} {match.opponent || ''}
              </option>
            ))}
          </select>
          <p className="mt-1 text-xs text-gray-600">
            Komende wedstrijden en wedstrijden op de gekozen datum. Voor een eenmalige tijd,
            bijvoorbeeld 7x7 thuis: bardienst 19:00–22:00, daarna neemt het team het over.
          </p>
        </div>
        <div>
          <label className="vvl-label">Teamdienst (optioneel)</label>
          <select
            className="vvl-input"
            value={form.assignedTeamId}
            onChange={(e) => setForm({ ...form, assignedTeamId: e.target.value })}
          >
            <option value="">— Geen team —</option>
            {dutyTeams.filter((team) => team.active !== false).map((team) => (
              <option key={team.id} value={team.id}>{team.name}</option>
            ))}
          </select>
          <p className="mt-1 text-xs text-gray-600">
            Koppel een team (bijvoorbeeld 7x7) zodat dit een teamdienst wordt.
          </p>
        </div>
        <div>
          <label className="vvl-label">Benodigde bezetting</label>
          <input
            type="number"
            min={1}
            className="vvl-input"
            value={form.required}
            onChange={(e) => setForm({ ...form, required: e.target.value })}
          />
        </div>
        <div>
          <label className="vvl-label">Opmerking</label>
          <input
            className="vvl-input"
            value={form.note}
            onChange={(e) => setForm({ ...form, note: e.target.value })}
          />
        </div>
        <label className="flex items-center gap-2 text-sm font-semibold">
          <input
            type="checkbox"
            checked={form.active}
            onChange={(e) => setForm({ ...form, active: e.target.checked })}
          />
          Dienst actief
        </label>
        <label className="flex items-center gap-2 text-sm font-semibold">
          <input
            type="checkbox"
            checked={form.draft}
            onChange={(e) => setForm({ ...form, draft: e.target.checked })}
          />
          Concept (nog niet open voor inschrijven)
        </label>
        <div className="flex gap-2 sm:col-span-2 lg:col-span-3">
          <button type="submit" className="vvl-btn-primary">
            {editId ? 'Opslaan' : 'Toevoegen'}
          </button>
          {editId ? (
            <button type="button" className="vvl-btn-outline" onClick={reset}>
              Annuleren
            </button>
          ) : null}
        </div>
      </form>

      {msg ? <p className="text-sm text-emerald-800">{msg}</p> : null}
      {error ? <p className="text-sm text-red-700">{error}</p> : null}

      <div className="vvl-card grid gap-3 sm:grid-cols-2">
        <p className="sm:col-span-2 text-sm text-gray-700">
          Standaard de actieve planning (maandag t/m zondag), gesorteerd op datum en begintijd.
        </p>
        <div>
          <label className="vvl-label">Van</label>
          <input
            type="date"
            className="vvl-input min-h-[44px]"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
          />
        </div>
        <div>
          <label className="vvl-label">Tot</label>
          <input
            type="date"
            className="vvl-input min-h-[44px]"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
          />
        </div>
        <div className="sm:col-span-2">
          <label className="vvl-label">Persoon</label>
          <input
            className="vvl-input"
            value={personQuery}
            onChange={(e) => setPersonQuery(e.target.value)}
            placeholder="Naam"
          />
        </div>
        <p className="sm:col-span-2 text-xs text-gray-600">
          Standaard vanaf vandaag. Leeg de tot-datum of zet van vroeger om oude diensten te zoeken.
        </p>
        <div className="flex flex-wrap gap-2 sm:col-span-2">
          {[
            { id: '', label: 'Alles' },
            { id: 'full', label: 'Vol' },
            { id: 'almost', label: 'Eén open' },
            { id: 'open', label: 'Open' },
          ].map((item) => (
            <button
              key={item.label}
              type="button"
              className={occFilter === item.id ? 'vvl-btn-primary text-xs' : 'vvl-btn-outline text-xs'}
              onClick={() => {
                setOccFilter(item.id);
                const next = new URLSearchParams(searchParams);
                if (item.id) next.set('status', item.id);
                else next.delete('status');
                setSearchParams(next, { replace: true });
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        {filteredServices.map((s) => {
          const enrolledIds = new Set((s.enrollments || []).map((e) => e.personId));
          const search = (personSearch[s.id] || '').trim().toLowerCase();
          const personOptions = persons
            .filter((p) => !enrolledIds.has(p.id))
            .filter((p) => !search || p.name.toLowerCase().includes(search));
          return (
            <div key={s.id} className="space-y-2">
              <DienstCard
                dienst={s}
                adminMode
                allowNoShow
                onAdminRemoveEnrollment={removeEnrollment}
                onNoShow={async (id) => {
                  try {
                    await api.markNoShow(id);
                    await load();
                  } catch (err) {
                    setError(err.message);
                  }
                }}
                onClearNoShow={async (id) => {
                  try {
                    await api.clearNoShow(id);
                    await load();
                  } catch (err) {
                    setError(err.message);
                  }
                }}
                headerActions={
                  <button
                    type="button"
                    className="vvl-btn-outline min-h-[44px] text-xs"
                    onClick={() => startEdit(s)}
                  >
                    Bewerk
                  </button>
                }
              />
              {!s.draft && s.active !== false ? (
                <div className="vvl-card flex flex-wrap items-end gap-2 py-3">
                  <div className="min-w-[180px] flex-1 space-y-2">
                    <label className="vvl-label">Persoon toevoegen</label>
                    <input
                      className="vvl-input min-h-[44px]"
                      placeholder="Zoek op naam…"
                      value={personSearch[s.id] || ''}
                      onChange={(e) =>
                        setPersonSearch({ ...personSearch, [s.id]: e.target.value })
                      }
                    />
                    <select
                      className="vvl-input min-h-[44px]"
                      value={enrollPick[s.id] || ''}
                      onChange={(e) =>
                        setEnrollPick({ ...enrollPick, [s.id]: e.target.value })
                      }
                    >
                      <option value="">— Kies —</option>
                      {personOptions.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.guardianName ? `${p.name} (kind van ${p.guardianName})` : p.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <button
                    type="button"
                    className="vvl-btn-primary min-h-[44px] text-xs"
                    onClick={() => addPerson(s.id)}
                  >
                    Toevoegen
                  </button>
                </div>
              ) : null}
              <div className="vvl-card space-y-2 py-3 text-sm">
                  <p className="font-bold">Teamplekken</p>
                  <p className="text-xs text-gray-600">
                    Teamplekken vult de bardienstcoördinator via Team. Als barcommissie kun je hier een teamdienst
                    toevoegen, het team wijzigen of bewust iemand op die plek zetten. Een wijziging of een weggehaalde
                    teamplek blijft staan: een sync of herstart zet die niet terug.
                  </p>
                  {(s.teamDuties || []).map((duty) => (
                    <div key={duty.id} className="flex flex-wrap items-end gap-2">
                      <select
                        className="vvl-input min-h-11"
                        value={teamPick[duty.id] ?? duty.teamId}
                        onChange={(e) => setTeamPick({ ...teamPick, [duty.id]: e.target.value })}
                        aria-label="Ander team"
                      >
                        {dutyTeams.map((team) => (
                          <option key={team.id} value={team.id}>{team.name}</option>
                        ))}
                      </select>
                      <button
                        type="button"
                        className="vvl-btn-outline text-xs"
                        onClick={async () => {
                          try {
                            await api.updateTeamDuty(s.id, duty.id, { teamId: Number(teamPick[duty.id] ?? duty.teamId) });
                            setMsg('Team van de teamplek gewijzigd.');
                            await load();
                          } catch (err) {
                            setError(err.message);
                          }
                        }}
                      >
                        Ander team
                      </button>
                      <button
                        type="button"
                        className="vvl-btn-outline text-xs"
                        onClick={async () => {
                          try {
                            await api.deleteTeamDuty(s.id, duty.id);
                            setMsg('Teamplek weggehaald. Je kunt nu een gewone persoon toevoegen.');
                            await load();
                          } catch (err) {
                            setError(err.message);
                          }
                        }}
                      >
                        Teamplek weg
                      </button>
                      <button
                        type="button"
                        className="vvl-btn-outline text-xs"
                        onClick={async () => {
                          const personId = Number(enrollPick[s.id]);
                          if (!personId) {
                            setError('Kies eerst een persoon bij Persoon toevoegen.');
                            return;
                          }
                          try {
                            await api.createEnrollment({
                              serviceId: s.id,
                              personId,
                              forTeamId: duty.teamId,
                              assignTeamSpot: true,
                            });
                            setMsg('Persoon op de teamplek gezet.');
                            await load();
                          } catch (err) {
                            setError(err.message);
                          }
                        }}
                      >
                        Persoon op teamplek
                      </button>
                    </div>
                  ))}
                  <div className="flex flex-wrap items-end gap-2">
                    <select
                      className="vvl-input min-h-11"
                      value={addTeamPick[s.id] || ''}
                      onChange={(e) => setAddTeamPick({ ...addTeamPick, [s.id]: e.target.value })}
                      aria-label="Team voor nieuwe teamplek"
                    >
                      <option value="">— Team kiezen —</option>
                      {dutyTeams
                        .filter((team) => team.active !== false)
                        .filter((team) => !(s.teamDuties || []).some((d) => Number(d.teamId) === Number(team.id)))
                        .map((team) => (
                          <option key={team.id} value={team.id}>{team.name}</option>
                        ))}
                    </select>
                    <button
                      type="button"
                      className="vvl-btn-primary text-xs"
                      onClick={async () => {
                        const teamId = Number(addTeamPick[s.id]);
                        if (!teamId) {
                          setError('Kies een team voor de teamplek.');
                          return;
                        }
                        try {
                          await api.createTeamDuty(s.id, { teamId, reserved: Math.max(1, Number(s.required) || 2) });
                          setAddTeamPick({ ...addTeamPick, [s.id]: '' });
                          setMsg('Teamdienst toegevoegd.');
                          await load();
                        } catch (err) {
                          setError(err.message);
                        }
                      }}
                    >
                      Teamdienst toevoegen
                    </button>
                  </div>
                </div>
            </div>
          );
        })}
        {filteredServices.length === 0 ? (
          <p className="vvl-card text-sm text-gray-600 md:col-span-2">
            Geen diensten in dit datumbereik.
          </p>
        ) : null}
      </div>
    </section>
  );
}

