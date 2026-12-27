import { REFEREE_LEVELS } from '../../scheids/categories.js';
import { ACCOUNT_FILTERS, ROLES } from './constants.js';

export default function PersonFilters({
  teams,
  scheidsOn,
  filterName,
  setFilterName,
  filterRole,
  setFilterRole,
  filterTeam,
  setFilterTeam,
  filterAccount,
  setFilterAccount,
  filterActive,
  setFilterActive,
  filterReferee,
  setFilterReferee,
  showNameless,
  onToggleShowNameless,
}) {
  return (
        <div className="vvl-card grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label className="vvl-label">Naam</label>
            <input className="vvl-input" value={filterName} onChange={(e) => setFilterName(e.target.value)} placeholder="Zoek op naam…" />
          </div>
          <div>
            <label className="vvl-label">Rol</label>
            <select className="vvl-input" value={filterRole} onChange={(e) => setFilterRole(e.target.value)}>
              <option value="">Alle</option>
              {ROLES.map((r) => (
                <option key={r} value={r}>{r}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="vvl-label">Team</label>
            <select className="vvl-input" value={filterTeam} onChange={(e) => setFilterTeam(e.target.value)}>
              <option value="">Alle</option>
              <option value="__none__">— geen team —</option>
              {teams.map((t) => (
                <option key={t.id} value={t.id}>{t.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="vvl-label">Account</label>
            <select className="vvl-input" value={filterAccount} onChange={(e) => setFilterAccount(e.target.value)}>
              {ACCOUNT_FILTERS.map((f) => (
                <option key={f.value} value={f.value}>{f.label}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="vvl-label">Status</label>
            <select className="vvl-input" value={filterActive} onChange={(e) => setFilterActive(e.target.value)}>
              <option value="">Alle</option>
              <option value="yes">Actief</option>
              <option value="no">Inactief</option>
            </select>
          </div>
          <label className="flex items-center gap-2 text-sm font-semibold sm:col-span-2">
            <input
              type="checkbox"
              checked={showNameless}
              onChange={(e) => {
                onToggleShowNameless(e.target.checked);
              }}
            />
            Toon ook namen zonder account
          </label>
          {scheidsOn ? (
            <div>
              <label className="vvl-label">Scheidsrechter</label>
              <select
                className="vvl-input"
                value={filterReferee}
                onChange={(e) => setFilterReferee(e.target.value)}
                aria-label="Scheidsrechter"
              >
                <option value="">Alle</option>
                {REFEREE_LEVELS.map((level) => (
                  <option key={level.id} value={level.id}>{level.label}</option>
                ))}
                <option value="__none__">Niet beschikbaar</option>
              </select>
            </div>
          ) : null}
        </div>
  );
}
