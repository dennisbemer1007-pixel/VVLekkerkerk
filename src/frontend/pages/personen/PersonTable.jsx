import { RefereeBadges } from '../../scheids/RefereeLevelField.jsx';
import { formatLastLogin } from '../../utils/formatDate.js';
import PersonRowActions from './PersonRowActions.jsx';

export default function PersonTable({
  filteredPersons,
  selectablePersons,
  allSelected,
  selectedIds,
  toggleSelectAll,
  toggleSelect,
  isAdminViewer,
  scheidsOn,
  levelsById,
  openEdit,
  setActive,
  resend,
  deletePerson,
}) {
  return (
      <div className="w-full min-w-0 overflow-x-auto">
        <table className="w-full table-fixed text-sm">
          <thead className="bg-black text-left text-white">
            <tr>
              <th className="w-9 p-2">
                <input
                  type="checkbox"
                  className="h-5 w-5"
                  checked={allSelected}
                  disabled={!selectablePersons.length}
                  onChange={toggleSelectAll}
                  aria-label="Selecteer alles"
                />
              </th>
              <th className="w-24 p-2 font-bold sm:w-36">Naam</th>
              <th className="hidden w-40 p-2 font-bold sm:table-cell">E-mail</th>
              <th className="hidden w-28 p-2 font-bold md:table-cell">Telefoon</th>
              <th className="hidden w-24 p-2 font-bold sm:table-cell">Rol</th>
              <th className="hidden w-24 p-2 font-bold lg:table-cell">Team</th>
              <th className="hidden w-20 p-2 font-bold md:table-cell">Vrijgest.</th>
              <th className="w-14 p-2 font-bold sm:w-16">Acc.</th>
              {isAdminViewer ? (
                <th className="hidden w-28 p-2 font-bold lg:table-cell">Laatst ingelogd</th>
              ) : null}
              <th className="w-36 p-2 font-bold"> </th>
            </tr>
          </thead>
          <tbody>
            {filteredPersons.map((p) => (
              <tr key={p.id} className="border-t border-vvl-border">
                <td className="p-2">
                  <input
                    type="checkbox"
                    className="h-5 w-5"
                    checked={selectedIds.includes(p.id)}
                    disabled={!p.email || p.hasAccount}
                    onChange={() => toggleSelect(p.id)}
                    aria-label={`Selecteer ${p.name}`}
                  />
                </td>
                <td className="max-w-[9rem] truncate p-2 font-semibold">
                  {p.name}
                  {!p.active ? ' (inactief)' : ''}
                  {scheidsOn ? <RefereeBadges levels={levelsById[p.id]} /> : null}
                  <span className="mt-0.5 block truncate text-xs font-normal text-gray-600 sm:hidden">
                    {p.email || 'geen e-mail'}
                    {p.phone ? ` · ${p.phone}` : ''}
                    {p.exempted ? ' · vrijgesteld' : ''}
                  </span>
                  {isAdminViewer ? (
                    <span className="mt-0.5 block truncate text-xs font-normal text-gray-600 lg:hidden">
                      Laatst: {formatLastLogin(p.lastLoginAt)}
                    </span>
                  ) : null}
                </td>
                <td className="hidden truncate p-2 sm:table-cell">{p.email || '—'}</td>
                <td className="hidden truncate p-2 md:table-cell">{p.phone || '—'}</td>
                <td className="hidden truncate p-2 sm:table-cell">{p.role}</td>
                <td className="hidden truncate p-2 lg:table-cell">{p.team?.name || '—'}</td>
                <td className="hidden truncate p-2 md:table-cell">{p.exempted ? 'Ja' : 'Nee'}</td>
                <td className="truncate p-2 text-xs sm:text-sm">
                  {p.hasAccount ? 'Wel' : p.invitePending ? 'Open' : 'Geen'}
                </td>
                {isAdminViewer ? (
                  <td className="hidden truncate p-2 text-xs lg:table-cell">{formatLastLogin(p.lastLoginAt)}</td>
                ) : null}
                <td className="p-1 sm:p-2">
                  <PersonRowActions
                    person={p}
                    onEdit={openEdit}
                    onToggleActive={setActive}
                    onInvite={resend}
                    onDelete={deletePerson}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {filteredPersons.length === 0 ? (
          <p className="p-4 text-sm text-gray-600">Geen personen met deze filters.</p>
        ) : null}
      </div>
  );
}
