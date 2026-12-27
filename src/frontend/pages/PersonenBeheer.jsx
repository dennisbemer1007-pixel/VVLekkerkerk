import { useEffect, useState } from 'react';
import DesktopOnly from '../components/DesktopOnly.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { api } from '../hooks/useApi.js';
import { canonicalRole } from '../navConfig.js';
import { useRefereeFeature } from '../scheids/feature.jsx';
import { emptyForm } from './personen/constants.js';
import PersonFilters from './personen/PersonFilters.jsx';
import PersonFormModal from './personen/PersonFormModal.jsx';
import PersonImport from './personen/PersonImport.jsx';
import PersonTable from './personen/PersonTable.jsx';

export default function PersonenBeheer() {
  const { user } = useAuth();
  const isAdminViewer = canonicalRole(user?.role) === 'Admin';
  const { enabled: scheidsOn } = useRefereeFeature();
  const [persons, setPersons] = useState([]);
  const [levelsById, setLevelsById] = useState({});
  const [refereeLevels, setRefereeLevels] = useState([]);
  const [filterReferee, setFilterReferee] = useState('');
  const [teams, setTeams] = useState([]);
  const [form, setForm] = useState(emptyForm);
  const [editId, setEditId] = useState(null);
  const [formOpen, setFormOpen] = useState(false);
  const [error, setError] = useState('');
  const [inviteResult, setInviteResult] = useState(null);
  const [copied, setCopied] = useState(false);
  const [copiedPersonId, setCopiedPersonId] = useState(null);
  const [showNameless, setShowNameless] = useState(true);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [filterName, setFilterName] = useState('');
  const [filterRole, setFilterRole] = useState('');
  const [filterTeam, setFilterTeam] = useState('');
  const [filterAccount, setFilterAccount] = useState('');
  const [filterActive, setFilterActive] = useState('');
  const [selectedIds, setSelectedIds] = useState([]);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkMsg, setBulkMsg] = useState('');
  const [seasonCounts, setSeasonCounts] = useState({});

  const load = async (includeNameless = showNameless) => {
    setError('');
    try {
      setPersons(await api.getPersons(true, { includeNameless }));
      setTeams(await api.getTeams());
      if (scheidsOn) {
        const rows = await api.getRefereePeople().catch(() => []);
        const map = {};
        for (const row of rows || []) map[row.id] = row.levels || [];
        setLevelsById(map);
      } else {
        setLevelsById({});
      }
      const stats = await api.getStats().catch(() => null);
      const map = {};
      for (const row of stats?.dutyStats || []) map[row.id] = row.barThisSeason ?? row.barThisYear ?? 0;
      setSeasonCounts(map);
    } catch (e) {
      setError(e.message);
    }
  };

  useEffect(() => {
    load();
  }, [scheidsOn]);

  const closeForm = () => {
    setFormOpen(false);
    setEditId(null);
    setForm(emptyForm);
    setRefereeLevels([]);
    // Houd inviteResult staan zodat de link op de pagina blijft tot je hem sluit.
  };

  const openAdd = () => {
    setEditId(null);
    setForm(emptyForm);
    setRefereeLevels([]);
    setInviteResult(null);
    setCopied(false);
    setCopiedPersonId(null);
    setFormOpen(true);
  };

  const openEdit = (p) => {
    setEditId(p.id);
    setInviteResult(null);
    setForm({
      name: p.name,
      email: p.email ?? '',
      phone: p.phone ?? '',
      role: p.role,
      obligation: p.obligation || (p.mandatoryBar ? 'FULL' : 'NONE'),
      teamId: p.teamId ? String(p.teamId) : '',
      exempted: Boolean(p.exempted),
      exemptedUntil: p.exemptedUntil || '',
      guardianId: p.guardianId ? String(p.guardianId) : '',
      active: p.active !== false,
    });
    setRefereeLevels(levelsById[p.id] || []);
    setFormOpen(true);
  };

  const submit = async (e, mode = 'save') => {
    e.preventDefault();
    setError('');
    setInviteResult(null);
    setCopied(false);
    const email = form.email.trim();
    if (!editId && !email) {
      setError('Vul een e-mailadres in.');
      return;
    }
    if (!editId && mode === 'invite' && !email) {
      setError('Vul een e-mailadres in om uit te nodigen.');
      return;
    }
    try {
      const data = {
        ...form,
        teamId: form.teamId || null,
      };
      if (editId) delete data.guardianId;
      else data.guardianId = null;
      let savedId = editId;
      if (editId) {
        await api.updatePerson(editId, data);
      } else if (mode === 'invite') {
        const res = await api.invitePerson(data);
        savedId = res.person?.id || null;
        setInviteResult(res);
        setCopied(false);
        setCopiedPersonId(null);
        setForm(emptyForm);
        setRefereeLevels([]);
        setEditId(null);
        setFormOpen(true);
      } else {
        const created = await api.createPerson(data);
        savedId = created?.id || null;
      }
      if (scheidsOn && savedId) await api.setRefereeLevels(savedId, refereeLevels);
      if (mode !== 'invite') closeForm();
      await load();
    } catch (err) {
      setError(err.message);
    }
  };

  const deletePerson = async (p) => {
    if (!window.confirm(`${p.name} verwijderen?`)) return;
    setError('');
    try {
      await api.deletePerson(p.id);
      setSelectedIds((ids) => ids.filter((id) => id !== p.id));
      if (editId === p.id) closeForm();
      await load();
    } catch (err) {
      if (/deactiveer|rooster-historie|historie/i.test(err.message || '')) {
        if (window.confirm(`${p.name} kan niet weg omdat er geschiedenis is. Nu deactiveren?`)) {
          try {
            await api.updatePerson(p.id, { active: false });
            setSelectedIds((ids) => ids.filter((id) => id !== p.id));
            if (editId === p.id) closeForm();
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

  const setActive = async (p, active) => {
    const verb = active ? 'activeren' : 'deactiveren';
    if (!window.confirm(`${p.name} ${verb}?`)) return;
    setError('');
    try {
      await api.updatePerson(p.id, { active });
      await load();
    } catch (err) {
      setError(err.message);
    }
  };

  const resend = async (p) => {
    setError('');
    setBulkMsg('');
    setInviteResult(null);
    try {
      const res = await api.resendInvite(p.id);
      setInviteResult(res);
      setCopied(false);
      setBulkMsg(
        res.emailSent
          ? `Uitnodiging verstuurd naar ${p.email}.`
          : `Geen e-mail verstuurd naar ${p.email}. ${res.emailError || 'Stuur de link handmatig of kopieer hieronder.'}`,
      );
      if (!res.emailSent) {
        setError(
          res.emailError ||
            'E-mail is niet verstuurd. Controleer Beheer → E-mail (SMTP) of deel de link handmatig.',
        );
      }
    } catch (err) {
      setError(`Uitnodiging opnieuw sturen mislukt: ${err.message}`);
    }
  };

  const filteredPersons = persons.filter((p) => {
    if (filterName.trim() && !p.name.toLowerCase().includes(filterName.trim().toLowerCase())) return false;
    if (filterRole && p.role !== filterRole) return false;
    if (filterTeam) {
      if (filterTeam === '__none__') {
        if (p.teamId) return false;
      } else if (String(p.teamId) !== filterTeam) return false;
    }
    if (filterAccount === 'yes' && !p.hasAccount) return false;
    if (filterAccount === 'no' && p.hasAccount) return false;
    if (filterActive === 'yes' && p.active === false) return false;
    if (filterActive === 'no' && p.active !== false) return false;
    if (scheidsOn && filterReferee) {
      const levels = levelsById[p.id] || [];
      if (filterReferee === '__none__') {
        if (levels.length) return false;
      } else if (!levels.includes(filterReferee)) return false;
    }
    return true;
  });

  const selectablePersons = filteredPersons.filter((p) => p.email && !p.hasAccount);
  const allSelected =
    selectablePersons.length > 0 && selectablePersons.every((p) => selectedIds.includes(p.id));

  const toggleSelectAll = (e) => {
    e?.stopPropagation?.();
    if (allSelected) setSelectedIds([]);
    else setSelectedIds(selectablePersons.map((p) => p.id));
  };

  const toggleSelect = (id) => {
    setSelectedIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));
  };

  const sendBulkInvites = async () => {
    if (!selectedIds.length) return;
    setBulkBusy(true);
    setBulkMsg('');
    setError('');
    try {
      const res = await api.bulkInvitePersons(selectedIds);
      const parts = [];
      if (res.sent?.length) parts.push(`Verstuurd naar: ${res.sent.join(', ')}.`);
      if (res.skippedNoEmail?.length) parts.push(`Geen e-mail: ${res.skippedNoEmail.join(', ')}.`);
      if (res.failed?.length) {
        parts.push(`Mislukt: ${res.failed.map((f) => `${f.name} (${f.reason})`).join(', ')}.`);
      }
      setBulkMsg(parts.join(' ') || 'Niets te versturen.');
      setSelectedIds([]);
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBulkBusy(false);
    }
  };

  const inviteUrlFor = (personOrResult) => {
    if (!personOrResult) return '';
    if (personOrResult.inviteLink) return personOrResult.inviteLink;
    if (personOrResult.inviteToken) {
      return `${window.location.origin}/uitnodiging/${personOrResult.inviteToken}`;
    }
    return '';
  };

  const mailtoFor = (person, link) => {
    if (!person?.email || !link) return '';
    if (String(person.email).includes('***')) return '';
    return `mailto:${encodeURIComponent(person.email)}?subject=${encodeURIComponent(
      'Uitnodiging VVL Planning App',
    )}&body=${encodeURIComponent(
      `Hoi ${person.name},\n\nJe bent uitgenodigd voor de VVL Planning App van V.V. Lekkerkerk.\n\nMaak je account aan via deze link:\n${link}\n\nDe link is 14 dagen geldig.\n\nGroet,\nV.V. Lekkerkerk`,
    )}`;
  };

  const copyLink = async (link, personId = null) => {
    if (!link) return;
    await navigator.clipboard.writeText(link);
    if (personId != null) {
      setCopiedPersonId(personId);
      setCopied(false);
    } else {
      setCopied(true);
      setCopiedPersonId(null);
    }
  };

  const ensureInviteLink = async (p) => {
    setError('');
    try {
      const res = await api.resendInvite(p.id);
      setInviteResult(res);
      await load();
      return res;
    } catch (err) {
      setError(err.message);
      return null;
    }
  };

  return (
    <section className="space-y-4">
      <div
        className="sticky top-14 z-20 -mx-4 border-b border-vvl-border bg-vvl-muted/95 px-4 py-3 backdrop-blur md:static md:mx-0 md:border-0 md:bg-transparent md:px-0 md:py-0 md:backdrop-blur-none"
        data-testid="person-add-bar"
      >
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <button
            type="button"
            className="vvl-btn-primary inline-flex min-h-11 w-full items-center justify-center gap-2 sm:w-auto"
            onClick={openAdd}
            data-testid="person-add"
            aria-label="Persoon toevoegen"
          >
            <span aria-hidden="true" className="text-lg font-black leading-none">
              +
            </span>
            <span>Persoon toevoegen</span>
          </button>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="vvl-btn-outline min-h-11"
              onClick={() => setFiltersOpen((v) => !v)}
            >
              {filtersOpen ? 'Filters sluiten' : 'Filters'}
            </button>
            <button
              type="button"
              className="vvl-btn-outline min-h-11 text-xs"
              onClick={toggleSelectAll}
              disabled={!selectablePersons.length}
            >
              {allSelected ? 'Selecteer niets' : 'Alles selecteren'}
            </button>
            <button
              type="button"
              className="vvl-btn-outline min-h-11 text-xs"
              disabled={bulkBusy || !selectedIds.length}
              onClick={sendBulkInvites}
            >
              {bulkBusy ? 'Versturen…' : `Uitnodigen (${selectedIds.length})`}
            </button>
          </div>
        </div>
      </div>


      {filtersOpen ? (
        <PersonFilters
          teams={teams}
          scheidsOn={scheidsOn}
          filterName={filterName}
          setFilterName={setFilterName}
          filterRole={filterRole}
          setFilterRole={setFilterRole}
          filterTeam={filterTeam}
          setFilterTeam={setFilterTeam}
          filterAccount={filterAccount}
          setFilterAccount={setFilterAccount}
          filterActive={filterActive}
          setFilterActive={setFilterActive}
          filterReferee={filterReferee}
          setFilterReferee={setFilterReferee}
          showNameless={showNameless}
          onToggleShowNameless={(checked) => {
            setShowNameless(checked);
            load(checked);
          }}
        />
      ) : null}

      {error ? <p className="text-sm text-red-700">{error}</p> : null}
      {bulkMsg ? <p className="text-sm text-emerald-800">{bulkMsg}</p> : null}
      {inviteResult && inviteUrlFor(inviteResult) && !formOpen ? (
        <div className="vvl-card space-y-2" data-testid="invite-link-banner">
          {inviteResult.emailSent ? (
            <p className="text-sm text-emerald-800">
              E-mail is verstuurd naar <strong>{inviteResult.person?.email}</strong>. De link blijft hieronder beschikbaar.
            </p>
          ) : (
            <p className="text-sm text-red-800" data-testid="invite-mail-failed">
              E-mail is <strong>niet</strong> verstuurd
              {inviteResult.emailError ? `: ${inviteResult.emailError}` : '.'} Kopieer de link of stuur via WhatsApp /
              je eigen e-mailprogramma.
            </p>
          )}
          <p className="break-all rounded-sm bg-vvl-muted p-3 text-xs font-mono">{inviteUrlFor(inviteResult)}</p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="vvl-btn-primary text-xs min-h-[44px]"
              onClick={() => copyLink(inviteUrlFor(inviteResult))}
            >
              {copied ? 'Gekopieerd!' : 'Kopieer link'}
            </button>
            {inviteResult.mailto || mailtoFor(inviteResult.person, inviteUrlFor(inviteResult)) ? (
              <a
                href={inviteResult.mailto || mailtoFor(inviteResult.person, inviteUrlFor(inviteResult))}
                className="vvl-btn-outline text-xs inline-flex items-center min-h-[44px]"
              >
                Open e-mailprogramma
              </a>
            ) : null}
            <button type="button" className="vvl-btn-outline text-xs min-h-[44px]" onClick={() => setInviteResult(null)}>
              Sluiten
            </button>
          </div>
        </div>
      ) : null}


      <PersonTable
        filteredPersons={filteredPersons}
        selectablePersons={selectablePersons}
        allSelected={allSelected}
        selectedIds={selectedIds}
        toggleSelectAll={toggleSelectAll}
        toggleSelect={toggleSelect}
        isAdminViewer={isAdminViewer}
        scheidsOn={scheidsOn}
        levelsById={levelsById}
        openEdit={openEdit}
        setActive={setActive}
        resend={resend}
        deletePerson={deletePerson}
      />

      <DesktopOnly>
        <PersonImport onDone={() => load(showNameless)} />
      </DesktopOnly>

      {formOpen ? (
        <PersonFormModal
          editId={editId}
          form={form}
          setForm={setForm}
          teams={teams}
          persons={persons}
          seasonCounts={seasonCounts}
          scheidsOn={scheidsOn}
          refereeLevels={refereeLevels}
          setRefereeLevels={setRefereeLevels}
          inviteResult={inviteResult}
          copied={copied}
          copiedPersonId={copiedPersonId}
          error={error}
          submit={submit}
          closeForm={closeForm}
          inviteUrlFor={inviteUrlFor}
          mailtoFor={mailtoFor}
          copyLink={copyLink}
          ensureInviteLink={ensureInviteLink}
        />
      ) : null}
    </section>
  );
}
