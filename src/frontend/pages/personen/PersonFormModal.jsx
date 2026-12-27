import NlDateInput from '../../components/NlDateInput.jsx';
import RefereeLevelField from '../../scheids/RefereeLevelField.jsx';
import { OBLIGATIONS, ROLES } from './constants.js';
import PersonAbsencesEditor from './PersonAbsencesEditor.jsx';

export default function PersonFormModal({
  editId,
  form,
  setForm,
  teams,
  persons,
  seasonCounts,
  scheidsOn,
  refereeLevels,
  setRefereeLevels,
  inviteResult,
  copied,
  copiedPersonId,
  error,
  submit,
  closeForm,
  inviteUrlFor,
  mailtoFor,
  copyLink,
  ensureInviteLink,
}) {
  return (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-3 sm:items-center"
          role="dialog"
          aria-modal="true"
          aria-label={editId ? 'Persoon bewerken' : 'Persoon toevoegen'}
          onClick={(e) => {
            if (e.target === e.currentTarget) closeForm();
          }}
        >
          <div className="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-sm bg-white p-4 shadow-lg">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="font-heading text-lg font-black uppercase">
                {editId
                  ? 'Persoon bewerken'
                  : inviteResult
                    ? 'Uitnodiging klaar'
                    : 'Persoon toevoegen'}
              </h2>
              <button type="button" className="vvl-btn-outline text-xs" onClick={closeForm}>
                Sluiten
              </button>
            </div>
            {inviteResult && !editId ? (
              <div className="mb-3 space-y-2" data-testid="invite-link-after-create">
                <p className="text-sm text-gray-800">
                  {inviteResult.person?.name || 'Persoon'} is toegevoegd
                  {inviteResult.emailSent
                    ? `. Mail is verstuurd naar ${inviteResult.person?.email}.`
                    : '.'}{' '}
                  Deel de link hieronder (WhatsApp, mail of zelf tijdelijk inloggen).
                </p>
                {!inviteResult.emailSent ? (
                  <p className="text-sm text-red-800" data-testid="invite-mail-failed-create">
                    E-mail is <strong>niet</strong> verstuurd
                    {inviteResult.emailError ? `: ${inviteResult.emailError}` : '.'}
                  </p>
                ) : null}
                <p className="break-all rounded-sm bg-vvl-muted p-3 text-xs font-mono">
                  {inviteUrlFor(inviteResult)}
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="vvl-btn-primary text-xs min-h-[44px]"
                    onClick={() => copyLink(inviteUrlFor(inviteResult))}
                  >
                    {copied ? 'Gekopieerd!' : 'Kopieer link'}
                  </button>
                  {mailtoFor(inviteResult.person, inviteUrlFor(inviteResult)) ? (
                    <a
                      href={mailtoFor(inviteResult.person, inviteUrlFor(inviteResult))}
                      className="vvl-btn-outline text-xs inline-flex items-center min-h-[44px]"
                    >
                      Open e-mailprogramma
                    </a>
                  ) : null}
                </div>
              </div>
            ) : null}
            <form
              onSubmit={(e) => submit(e, 'save')}
              className={`grid gap-3 sm:grid-cols-2 ${inviteResult && !editId ? 'hidden' : ''}`}
            >
              <div className="sm:col-span-2">
                <label className="vvl-label">Naam *</label>
                <input
                  className="vvl-input"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  required
                  data-testid="person-form-name"
                />
              </div>
              <label className="flex items-center gap-2 text-sm font-semibold sm:col-span-2">
                <input
                  type="checkbox"
                  checked={form.exempted}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      exempted: e.target.checked,
                      exemptedUntil: e.target.checked ? form.exemptedUntil : '',
                    })
                  }
                />
                Vrijgesteld
              </label>
              {form.exempted ? (
                <div className="sm:col-span-2">
                  <label className="vvl-label">Vrijgesteld tot</label>
                  <NlDateInput
                    value={form.exemptedUntil}
                    onChange={(next) => setForm({ ...form, exemptedUntil: next })}
                    ariaLabel="Vrijgesteld tot"
                  />
                </div>
              ) : null}
              <div>
                <label className="vvl-label">E-mail *</label>
                <input
                  type="text"
                  inputMode="email"
                  autoComplete="off"
                  className="vvl-input"
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  required={!editId}
                  data-testid="person-form-email"
                />
                {String(form.email || '').includes('***') ? (
                  <p className="mt-1 text-xs text-gray-600">Sterretjes laten het bestaande adres ongewijzigd.</p>
                ) : null}
              </div>
              <div>
                <label className="vvl-label">Telefoon</label>
                <input
                  className="vvl-input"
                  value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                />
                {/\d{2}\s\*{4}\s\d{2}/.test(String(form.phone || '')) ? (
                  <p className="mt-1 text-xs text-gray-600">Sterretjes laten het bestaande nummer ongewijzigd.</p>
                ) : null}
              </div>
              <div>
                <label className="vvl-label">Rol</label>
                <select className="vvl-input" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
                  {ROLES.map((r) => (
                    <option key={r} value={r}>{r}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="vvl-label">Team</label>
                <select
                  className="vvl-input"
                  value={form.teamId}
                  onChange={(e) => setForm({ ...form, teamId: e.target.value })}
                  data-testid="person-form-team"
                >
                  <option value="">— Geen team —</option>
                  {teams.map((t) => (
                    <option key={t.id} value={t.id}>{t.name}</option>
                  ))}
                </select>
                {teams.length === 0 ? (
                  <p className="mt-1 text-xs text-gray-600" data-testid="person-form-no-teams">
                    Nog geen teams. Je kunt de persoon nu zonder team opslaan; teams voeg je later toe
                    via Beheer → Teams of een import.
                  </p>
                ) : null}
              </div>
              {scheidsOn ? (
                <RefereeLevelField value={refereeLevels} onChange={setRefereeLevels} />
              ) : null}
              <div className="sm:col-span-2">
                <label className="vvl-label">Verplichting</label>
                <select
                  className="vvl-input"
                  value={form.obligation}
                  onChange={(e) => setForm({ ...form, obligation: e.target.value })}
                >
                  {OBLIGATIONS.map((o) => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </select>
              </div>
              {editId ? (
                <label className="flex items-center gap-2 text-sm font-semibold sm:col-span-2">
                  <input
                    type="checkbox"
                    checked={form.active !== false}
                    onChange={(e) => setForm({ ...form, active: e.target.checked })}
                  />
                  Actief
                </label>
              ) : null}
              {editId ? (
                <p className="text-xs text-gray-600 sm:col-span-2">
                  Dit seizoen: {seasonCounts[editId] ?? 0}×
                </p>
              ) : null}
              <div className="flex flex-wrap gap-2 sm:col-span-2">
                {editId ? (
                  <button type="submit" className="vvl-btn-primary min-h-[44px]">
                    Opslaan
                  </button>
                ) : (
                  <>
                    <button type="submit" className="vvl-btn-primary min-h-[44px]">
                      Opslaan
                    </button>
                    <button
                      type="button"
                      className="vvl-btn-outline min-h-[44px]"
                      disabled={!form.email.trim()}
                      onClick={(e) => submit(e, 'invite')}
                    >
                      Opslaan en uitnodigen
                    </button>
                  </>
                )}
                <button type="button" className="vvl-btn-outline min-h-[44px]" onClick={closeForm}>
                  Annuleren
                </button>
              </div>
            </form>
            {editId ? (
              <PersonAbsencesEditor
                personId={editId}
                personName={persons.find((p) => p.id === editId)?.name || ''}
              />
            ) : null}
            {(() => {
              // Na toevoegen staat de link al bovenaan; hier alleen in het bewerkscherm.
              if (inviteResult && !editId) return null;
              const editing = editId ? persons.find((p) => p.id === editId) : null;
              const link =
                inviteUrlFor(inviteResult) ||
                (editing && !editing.hasAccount ? inviteUrlFor(editing) : '');
              const personForMail = inviteResult?.person || editing;
              if (!link && !(editing && editing.email && !editing.hasAccount)) return null;
              return (
                <div className="mt-4 space-y-2 border-t border-vvl-border pt-3" data-testid="invite-link-panel">
                  <h3 className="font-heading text-base font-black uppercase">Uitnodigingslink</h3>
                  {inviteResult?.emailSent ? (
                    <p className="text-sm text-emerald-800">
                      E-mail is verstuurd naar <strong>{inviteResult.person?.email}</strong>. De link blijft beschikbaar.
                    </p>
                  ) : inviteResult && inviteResult.emailSent === false ? (
                    <p className="text-sm text-red-800">
                      E-mail is <strong>niet</strong> verstuurd
                      {inviteResult.emailError ? `: ${inviteResult.emailError}` : '.'} Deel deze link via WhatsApp of
                      je eigen e-mailprogramma.
                    </p>
                  ) : (
                    <p className="text-sm text-gray-700">
                      Deel deze link via WhatsApp of e-mail. Geldig tot het account is aangemaakt.
                    </p>
                  )}
                  {link ? (
                    <>
                      <p className="break-all rounded-sm bg-vvl-muted p-3 text-xs font-mono">{link}</p>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          className="vvl-btn-primary text-xs min-h-[44px]"
                          onClick={() => copyLink(link, editing?.id || null)}
                        >
                          {copied || copiedPersonId === editing?.id ? 'Gekopieerd!' : 'Kopieer link'}
                        </button>
                        {mailtoFor(personForMail, link) ? (
                          <a
                            href={mailtoFor(personForMail, link)}
                            className="vvl-btn-outline text-xs inline-flex items-center min-h-[44px]"
                          >
                            Open e-mailprogramma
                          </a>
                        ) : null}
                        {editing?.email && !editing.hasAccount ? (
                          <button
                            type="button"
                            className="vvl-btn-outline text-xs min-h-[44px]"
                            onClick={() => ensureInviteLink(editing)}
                          >
                            Opnieuw versturen
                          </button>
                        ) : null}
                      </div>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="vvl-btn-primary text-xs min-h-[44px]"
                      onClick={() => ensureInviteLink(editing)}
                    >
                      Uitnodigingslink maken
                    </button>
                  )}
                </div>
              );
            })()}
            {error ? <p className="mt-2 text-sm text-red-700">{error}</p> : null}
          </div>
        </div>
  );
}
