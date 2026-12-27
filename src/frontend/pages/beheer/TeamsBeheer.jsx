import Avatar from '../../components/Avatar.jsx';
import { useEffect, useState } from 'react';
import { useAuth } from '../../context/AuthContext.jsx';
import { api } from '../../hooks/useApi.js';
import { SERVICE_TYPE_LABEL } from '../../utils/formatDate.js';

function coordinatorChoices(persons, selectedId) {
  return persons.filter(
    (person) => person.role === 'Teamcoördinator' || String(person.id) === String(selectedId || ''),
  );
}

export default function TeamsBeheer() {
  const { user } = useAuth();
  const [teams, setTeams] = useState([]);
  const [persons, setPersons] = useState([]);
  const [services, setServices] = useState([]);
  const [teamOverview, setTeamOverview] = useState([]);
  const [splitPreview, setSplitPreview] = useState(null);
  const [teamForm, setTeamForm] = useState({
    name: '',
    coordinatorId: '',
    matchDurationMinutes: 90,
    availabilityUse: true,
    teamDutyUse: false,
    morningBarOrKitchenOnly: false,
    teamDutySlots: [],
  });
  const [assign, setAssign] = useState({ serviceId: '', personId: '' });
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [editDuration, setEditDuration] = useState({});
  const [editing, setEditing] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = () =>
    Promise.all([
      api.getTeams(),
      api.getPersons(),
      api.getServices({ filter: 'open' }),
      api.getTeamDashboard().catch(() => ({ teams: [] })),
      api.previewSeniorWeekendSplit().catch(() => ({ count: 0, teams: [] })),
    ])
      .then(([t, p, s, dash, split]) => {
        setTeams(t);
        setPersons(p);
        setServices(s);
        setTeamOverview(dash?.teams || []);
        setSplitPreview(split);
        const dur = {};
        for (const team of t) dur[team.id] = team.matchDurationMinutes ?? 90;
        setEditDuration(dur);
      })
      .catch((e) => setError(e.message));

  useEffect(() => {
    load();
  }, []);

  const runSeniorSplit = async () => {
    if (!splitPreview?.count) return;
    const names = (splitPreview.teams || []).map((t) => t.name).join(', ');
    if (
      !window.confirm(
        `${splitPreview.count} gecombineerd seniorenteam(s) splitsen in zaterdag/zondag?\n\n${names}\n\nEr wordt eerst een database-backup gemaakt.`,
      )
    ) {
      return;
    }
    setBusy(true);
    setError('');
    setMsg('');
    try {
      const res = await api.splitSeniorWeekendTeams();
      setMsg(res.message || 'Teams gesplitst.');
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const addTeam = async (e) => {
    e.preventDefault();
    try {
      await api.createTeam({
        name: teamForm.name,
        coordinatorId: teamForm.coordinatorId || null,
        matchDurationMinutes: Number(teamForm.matchDurationMinutes) || 90,
        availabilityUse: teamForm.availabilityUse,
        teamDutyUse: teamForm.teamDutyUse,
        morningBarOrKitchenOnly: teamForm.morningBarOrKitchenOnly,
        teamDutySlots: teamForm.teamDutySlots,
      });
      setTeamForm({
        name: '',
        coordinatorId: '',
        matchDurationMinutes: 90,
        availabilityUse: true,
        teamDutyUse: false,
        morningBarOrKitchenOnly: false,
        teamDutySlots: [],
      });
      await load();
    } catch (err) {
      setError(err.message);
    }
  };

  const saveDuration = async (teamId) => {
    setError('');
    setMsg('');
    try {
      await api.updateTeam(teamId, {
        matchDurationMinutes: Number(editDuration[teamId]) || 90,
      });
      setMsg('Wedstrijdduur opgeslagen.');
      await load();
    } catch (err) {
      setError(err.message);
    }
  };

  const saveTeam = async (e) => {
    e.preventDefault();
    if (!editing?.id) return;
    setError('');
    setMsg('');
    try {
      await api.updateTeam(editing.id, {
        name: editing.name,
        coordinatorId: editing.coordinatorId || null,
      });
      setMsg('Team bijgewerkt. Ouders en de coördinator blijven aan dit team gekoppeld.');
      setEditing(null);
      await load();
    } catch (err) {
      setError(err.message);
    }
  };

  const removeTeam = async (team) => {
    setError('');
    setMsg('');
    const ok = window.confirm(
      `${team.name} verwijderen?\n\nOuders met een account blijven in de personenlijst, maar zijn niet meer aan dit team gekoppeld.\nOuders zonder account en zonder dienst verdwijnen.\nOuders zonder account die al een dienst hebben gedraaid blijven in de historie, maar niet meer op het team.`,
    );
    if (!ok) return;
    try {
      const res = await api.deleteTeam(team.id);
      setMsg(
        `${team.name} verwijderd. ${res.removedParents || 0} ouder(s) zonder dienst weg, ${res.keptAccounts || 0} account(s) bewaard${res.keptHistory ? `, ${res.keptHistory} in de historie` : ''}.`,
      );
      setEditing(null);
      await load();
    } catch (err) {
      setError(err.message);
    }
  };

  const assignMember = async (e) => {
    e.preventDefault();
    setMsg('');
    try {
      await api.createEnrollment({
        serviceId: Number(assign.serviceId),
        personId: Number(assign.personId),
      });
      setMsg('Lid ingeschreven voor dienst.');
      await load();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <section className="space-y-6">
      <div className="vvl-card space-y-3" data-testid="team-plekken-overzicht">
        <h2 className="font-heading text-lg font-black uppercase">Teamdiensten (plekken)</h2>
        <p className="text-sm text-gray-700">
          Aantal teamplekken dit seizoen. O9 met 2 plekken telt als 2; middag +
          avond op één dag telt op. Bij Beheer → Teams moet <strong>Teamdienst</strong> aan
          staan voor elk jeugdteam dat meedraait (O8–O12 ochtend, O13–O17 middag+avond),
          inclusief O15-2 en O16.
        </p>
        {teamOverview.length === 0 ? (
          <p className="text-sm text-gray-600">Geen teams met teamdienst dit seizoen.</p>
        ) : (
          <ul className="divide-y divide-vvl-border rounded-sm border border-vvl-border">
            {[...teamOverview]
              .sort((a, b) => (b.teamShiftSpots || 0) - (a.teamShiftSpots || 0) || a.name.localeCompare(b.name))
              .map((t) => (
                <li key={t.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                  <span className="font-semibold">{t.name}</span>
                  <span className="font-black tabular-nums">{t.teamShiftSpots ?? 0}</span>
                </li>
              ))}
          </ul>
        )}
      </div>

      {splitPreview?.count ? (
        <div className="vvl-card space-y-3" data-testid="senior-weekend-split">
          <h2 className="font-heading text-lg font-black uppercase">Lekkerkerk za/zo splitsen</h2>
          <p className="text-sm text-gray-700">
            {splitPreview.count} seniorenteam(s) hebben wedstrijden op zaterdag én zondag onder
            dezelfde naam. Splits ze in “(za)” en “(zo)” (met backup).
          </p>
          <ul className="text-sm text-gray-700">
            {(splitPreview.teams || []).map((t) => (
              <li key={t.id}>
                {t.name} → {(t.into || []).join(' + ')} ({t.matches} wedstrijden)
              </li>
            ))}
          </ul>
          <button
            type="button"
            className="vvl-btn-primary w-fit"
            disabled={busy}
            onClick={runSeniorSplit}
          >
            {busy ? 'Bezig…' : 'Nu splitsen'}
          </button>
        </div>
      ) : null}

      <form onSubmit={addTeam} className="vvl-card grid gap-3 sm:grid-cols-2">
        <h2 className="sm:col-span-2 font-heading text-lg font-black uppercase">Team toevoegen</h2>
        <div>
          <label className="vvl-label">Teamnaam</label>
          <input
            className="vvl-input"
            value={teamForm.name}
            onChange={(e) => setTeamForm({ ...teamForm, name: e.target.value })}
            placeholder="JO15-1"
            required
          />
        </div>
        <div>
          <label className="vvl-label">Teamcoördinator</label>
          <select
            className="vvl-input"
            value={teamForm.coordinatorId}
            onChange={(e) => setTeamForm({ ...teamForm, coordinatorId: e.target.value })}
          >
            <option value="">— Optioneel —</option>
            {coordinatorChoices(persons, teamForm.coordinatorId).map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="vvl-label">Wedstrijdduur (minuten)</label>
          <input
            type="number"
            min={1}
            className="vvl-input"
            value={teamForm.matchDurationMinutes}
            onChange={(e) =>
              setTeamForm({ ...teamForm, matchDurationMinutes: e.target.value })
            }
          />
        </div>
        <label className="flex items-center gap-2 text-sm font-semibold">
          <input
            type="checkbox"
            checked={teamForm.availabilityUse}
            onChange={(e) => setTeamForm({ ...teamForm, availabilityUse: e.target.checked })}
          />
          Persoonlijke beschikbaarheid: wedstrijd van dit team blokkeert inschrijven
        </label>
        <label className="flex items-center gap-2 text-sm font-semibold">
          <input
            type="checkbox"
            checked={teamForm.teamDutyUse}
            onChange={(e) => setTeamForm({ ...teamForm, teamDutyUse: e.target.checked })}
          />
          Teamdienst bij thuiswedstrijd (jeugd: ouders vullen de bardienstcoördinator in)
        </label>
        <label
          className="flex items-center gap-2 text-sm font-semibold sm:col-span-2"
          data-testid="team-ochtend-keuken"
        >
          <input
            type="checkbox"
            checked={teamForm.morningBarOrKitchenOnly}
            onChange={(e) =>
              setTeamForm({ ...teamForm, morningBarOrKitchenOnly: e.target.checked })
            }
          />
          Alleen ochtendbardienst of keuken (geen middag-/avondbar, bijv. O19).
          Wedstrijden blijven gewoon blokkeren: alleen inplannen als er geen
          wedstrijdconflict is.
        </label>
        {teamForm.teamDutyUse ? (
          <div className="sm:col-span-2 flex flex-wrap gap-3">
            {['MORNING', 'SECOND', 'LAST'].map((slot) => (
              <label key={slot} className="flex items-center gap-1 text-sm font-semibold">
                <input
                  type="checkbox"
                  checked={teamForm.teamDutySlots.includes(slot)}
                  onChange={() => {
                    const has = teamForm.teamDutySlots.includes(slot);
                    setTeamForm({
                      ...teamForm,
                      teamDutySlots: has
                        ? teamForm.teamDutySlots.filter((x) => x !== slot)
                        : [...teamForm.teamDutySlots, slot],
                    });
                  }}
                />
                {slot === 'MORNING'
                  ? 'Ochtend 07:30–12:00'
                  : slot === 'SECOND'
                    ? 'Middag 12:00–16:30'
                    : 'Avond 16:30–19:30'}
              </label>
            ))}
          </div>
        ) : null}
        <button type="submit" className="vvl-btn-primary sm:col-span-2 sm:w-fit">
          Team opslaan
        </button>
      </form>

      <div className="grid gap-3">
        {teams.map((t) => (
          <div key={t.id} className="vvl-card space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <h3 className="font-heading text-lg font-black uppercase">{t.name}</h3>
              <div className="flex gap-2">
                <button
                  type="button"
                  className="vvl-btn-outline text-xs"
                  onClick={() =>
                    setEditing({
                      id: t.id,
                      name: t.name,
                      coordinatorId: t.coordinator?.id ? String(t.coordinator.id) : '',
                    })
                  }
                >
                  Wijzigen
                </button>
                <button type="button" className="vvl-btn-outline text-xs" onClick={() => removeTeam(t)}>
                  Verwijderen
                </button>
              </div>
            </div>
            {editing?.id === t.id ? (
              <form onSubmit={saveTeam} className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="vvl-label">Teamnaam</label>
                  <input
                    className="vvl-input"
                    value={editing.name}
                    onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                    required
                  />
                </div>
                <div>
                  <label className="vvl-label">Bardienstcoördinator</label>
                  <select
                    className="vvl-input"
                    value={editing.coordinatorId}
                    onChange={(e) => setEditing({ ...editing, coordinatorId: e.target.value })}
                  >
                    <option value="">— Geen —</option>
                    {coordinatorChoices(persons, editing.coordinatorId).map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
                <p className="sm:col-span-2 text-xs text-gray-600">
                  Hernoemen (bijvoorbeeld O12 naar O13) houdt dezelfde ouders en coördinator.
                  Alleen mensen met de rol teamcoördinator staan in de lijst.
                </p>
                <div className="flex gap-2">
                  <button type="submit" className="vvl-btn-primary text-xs">
                    Opslaan
                  </button>
                  <button type="button" className="vvl-btn-outline text-xs" onClick={() => setEditing(null)}>
                    Annuleren
                  </button>
                </div>
              </form>
            ) : null}
            <p className="text-sm text-gray-700">
              Coördinator: {t.coordinator?.name ?? '—'} · {t.members?.length ?? 0} leden
              {t.active === false ? ' · inactief' : ''}
            </p>
            <p className="text-xs text-gray-600">
              {t.availabilityUse !== false ? 'Beschikbaarheid' : 'Geen blokkade'}
              {t.teamDutyUse
                ? ` · teamdienst (${(t.teamDutySlots || []).join(', ') || 'geen shift'})`
                : ' · geen teamdienst'}
            </p>
            <div className="flex flex-wrap items-end gap-2">
              <div>
                <label className="vvl-label">Wedstrijdduur (min)</label>
                <input
                  type="number"
                  min={1}
                  className="vvl-input w-28"
                  value={editDuration[t.id] ?? 90}
                  onChange={(e) =>
                    setEditDuration({ ...editDuration, [t.id]: e.target.value })
                  }
                />
              </div>
              <button
                type="button"
                className="vvl-btn-outline text-xs"
                onClick={() => saveDuration(t.id)}
              >
                Duur opslaan
              </button>
              <p className="text-xs text-gray-600 self-center">
                Blokkade: thuis 1 uur voor/na, uit 2 uur voor/na (FO).
              </p>
            </div>
            <div className="flex flex-wrap gap-3 text-sm font-semibold">
              <label className="flex items-center gap-1">
                <input
                  type="checkbox"
                  checked={t.availabilityUse !== false}
                  onChange={(e) =>
                    api.updateTeam(t.id, { availabilityUse: e.target.checked }).then(load)
                  }
                />
                Beschikbaarheid
              </label>
              <label className="flex items-center gap-1">
                <input
                  type="checkbox"
                  checked={Boolean(t.teamDutyUse)}
                  onChange={(e) =>
                    api.updateTeam(t.id, { teamDutyUse: e.target.checked }).then(load)
                  }
                />
                Teamdienst
              </label>
              <label className="flex items-center gap-1">
                <input
                  type="checkbox"
                  checked={Boolean(t.morningBarOrKitchenOnly)}
                  onChange={(e) =>
                    api
                      .updateTeam(t.id, { morningBarOrKitchenOnly: e.target.checked })
                      .then(load)
                  }
                />
                Alleen ochtend/keuken
              </label>
            </div>
            {t.members?.length ? (
              <ul className="mt-3 space-y-2">
                {t.members.map((m) => (
                  <li key={m.id} className="flex items-center gap-3 text-sm">
                    <Avatar person={m} size="sm" />
                    <span className="font-semibold">{m.name}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-sm text-gray-500">Koppel ouders via Personen → team kiezen.</p>
            )}
          </div>
        ))}
      </div>

      {user?.role === 'Teamcoördinator' ? (
      <form onSubmit={assignMember} className="vvl-card grid gap-3 sm:grid-cols-2">
        <h2 className="sm:col-span-2 font-heading text-lg font-black uppercase">
          Coördinator: lid inschrijven
        </h2>
        <div>
          <label className="vvl-label">Open dienst</label>
          <select
            className="vvl-input"
            value={assign.serviceId}
            onChange={(e) => setAssign({ ...assign, serviceId: e.target.value })}
            required
          >
            <option value="">— Kies dienst —</option>
            {services.map((s) => (
              <option key={s.id} value={s.id}>
                {SERVICE_TYPE_LABEL[s.type]} {new Date(s.date).toLocaleDateString('nl-NL')} {s.time}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="vvl-label">Persoon (ouder)</label>
          <select
            className="vvl-input"
            value={assign.personId}
            onChange={(e) => setAssign({ ...assign, personId: e.target.value })}
            required
          >
            <option value="">— Kies persoon —</option>
            {persons.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
                {p.team ? ` (${p.team.name})` : ''}
              </option>
            ))}
          </select>
        </div>
        <button type="submit" className="vvl-btn-primary sm:col-span-2 sm:w-fit">
          Inschrijven voor lid
        </button>
      </form>
      ) : null}

      {msg ? <p className="text-sm text-emerald-800">{msg}</p> : null}
      {error ? <p className="text-sm text-red-700">{error}</p> : null}
    </section>
  );
}

