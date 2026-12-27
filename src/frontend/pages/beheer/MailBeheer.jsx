import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../../context/AuthContext.jsx';
import { api } from '../../hooks/useApi.js';

const MAIL_PRESETS = [
  {
    id: 'gmail',
    label: 'Gmail',
    host: 'smtp.gmail.com',
    port: 587,
    secure: false,
    tip: 'Gebruik een Google “app-wachtwoord” (niet je normale wachtwoord).',
  },
];

export default function MailBeheer() {
  const { user } = useAuth();
  const [form, setForm] = useState({
    enabled: false,
    host: '',
    port: 587,
    secure: false,
    user: '',
    password: '',
    fromEmail: '',
    fromName: 'V.V. Lekkerkerk',
    templates: {
      invite: { subject: '', body: '' },
      scheduled: { subject: '', body: '' },
      reminder: { subject: '', body: '' },
      planningReady: { subject: '', body: '' },
    },
  });
  const [passwordSet, setPasswordSet] = useState(false);
  const [testTo, setTestTo] = useState('');
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [ownDraft, setOwnDraft] = useState({ id: '', name: '', subject: '', body: '' });
  const [teams, setTeams] = useState([]);
  const [shifts, setShifts] = useState([]);
  const [sendForm, setSendForm] = useState({
    templateId: '',
    audience: 'volunteers',
    teamId: '',
    serviceId: '',
  });
  const [preview, setPreview] = useState(null);
  const [layoutPreview, setLayoutPreview] = useState(null);
  const [templateBusy, setTemplateBusy] = useState('');
  const statusRef = useRef(null);

  const showStatus = (nextMsg = '', nextError = '') => {
    setMsg(nextMsg);
    setError(nextError);
    requestAnimationFrame(() => {
      statusRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  };

  useEffect(() => {
    api
      .getMailSettings()
      .then((s) => {
        setForm({
          enabled: s.enabled,
          host: s.host || '',
          port: s.port || 587,
          secure: s.secure,
          user: s.user || '',
          password: '',
          fromEmail: s.fromEmail || '',
          fromName: s.fromName || 'V.V. Lekkerkerk',
          templates: s.templates || form.templates,
        });
        setPasswordSet(s.passwordSet);
        setTestTo(s.fromEmail || user?.email || '');
      })
      .catch((e) => showStatus('', e.message));
    api.getTeams().then(setTeams).catch(() => {});
    api.getServices().then((list) => setShifts((list || []).slice(0, 40))).catch(() => {});
  }, []);

  const loadLayoutPreview = async (payload) => {
    setTemplateBusy(payload.key || payload.templateId || 'preview');
    try {
      const result = await api.previewMailTemplate(payload);
      setLayoutPreview(result);
      showStatus('Voorbeeld geladen (nog niets verstuurd).');
    } catch (err) {
      showStatus('', err.message || 'Voorbeeld laden mislukt.');
    } finally {
      setTemplateBusy('');
    }
  };

  const sendTemplateTest = async (payload) => {
    const to = (testTo || user?.email || '').trim();
    if (!to) {
      showStatus('', 'Vul hierboven een testadres in (bijv. je eigen e-mail).');
      return;
    }
    setTemplateBusy(payload.key || payload.templateId || 'test');
    showStatus('Testmail wordt verstuurd…');
    try {
      const result = await api.testMailTemplate({ ...payload, to });
      showStatus(result.message || `Testmail verstuurd naar ${to}.`);
    } catch (err) {
      showStatus('', err.message || 'Testmail mislukt.');
    } finally {
      setTemplateBusy('');
    }
  };

  const applyPreset = (preset) => {
    setForm((f) => ({
      ...f,
      host: preset.host || f.host,
      port: preset.port,
      secure: preset.secure,
    }));
    showStatus(preset.tip);
  };

  const save = async (e) => {
    e.preventDefault();
    setLoading(true);
    try {
      const saved = await api.saveMailSettings(form);
      setPasswordSet(saved.passwordSet);
      setForm((f) => ({ ...f, password: '' }));
      showStatus(
        saved.isReady
          ? 'Opgeslagen. Uitnodigingen worden nu automatisch gemaild.'
          : 'Opgeslagen. Zet “E-mail versturen” aan en vul host + afzender in om te activeren.',
      );
    } catch (err) {
      showStatus('', err.message);
    } finally {
      setLoading(false);
    }
  };

  const test = async () => {
    setLoading(true);
    showStatus('Bezig met testen…');
    try {
      const res = await api.testMail(testTo);
      showStatus(res.message || 'Verbinding ok. Testmail verstuurd.');
    } catch (err) {
      showStatus('', err.message || 'Mailtest mislukt.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <section className="space-y-4">
      <div className="vvl-card space-y-2">
        <h2 className="font-heading text-lg font-black uppercase">Mailserver aansluiten</h2>
        <p className="text-sm text-gray-700">
          Vul hier je SMTP-gegevens in. Daarna stuurt de app uitnodigingen, een bevestiging bij
          inplannen, een herinnering twee dagen van tevoren en “planning klaar” bij officieel maken.
          Zonder mailserver kun je de deeplink nog steeds kopiëren. Push en WhatsApp zitten er niet in.
        </p>
        <div className="flex flex-wrap gap-2 pt-2">
          {MAIL_PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              className="vvl-btn-outline text-xs"
              onClick={() => applyPreset(p)}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      <form onSubmit={save} className="vvl-card grid gap-3 sm:grid-cols-2">
        <label className="flex items-start gap-2 text-sm font-semibold sm:col-span-2 rounded-sm border border-amber-300 bg-amber-50 p-3">
          <input
            type="checkbox"
            className="mt-1"
            checked={form.enabled}
            onChange={(e) => setForm({ ...form, enabled: e.target.checked })}
          />
          <span>
            E-mail versturen inschakelen
            <span className="block text-xs font-normal text-amber-950/80">
              Zet dit uit terwijl je met echte data oefent: dan gaan er geen uitnodigingen,
              herinneringen of ruilmails weg (wel een logregel). Wachtwoord-reset blijft werken.
              Klik daarna Opslaan.
            </span>
          </span>
        </label>

        <div>
          <label className="vvl-label">SMTP-host *</label>
          <input
            className="vvl-input"
            value={form.host}
            onChange={(e) => setForm({ ...form, host: e.target.value })}
            placeholder="smtp.gmail.com"
          />
        </div>
        <div>
          <label className="vvl-label">Poort *</label>
          <input
            type="number"
            className="vvl-input"
            value={form.port}
            onChange={(e) => setForm({ ...form, port: Number(e.target.value) })}
          />
        </div>
        <div>
          <label className="vvl-label">Gebruikersnaam (je Gmail) *</label>
          <input
            className="vvl-input"
            value={form.user}
            onChange={(e) => setForm({ ...form, user: e.target.value })}
            placeholder="naam@gmail.com"
            autoComplete="off"
          />
        </div>
        <div>
          <label className="vvl-label">
            App-wachtwoord * {passwordSet ? '(ingevuld — leeg laten = behouden)' : ''}
          </label>
          <input
            type="password"
            className="vvl-input"
            value={form.password}
            onChange={(e) => setForm({ ...form, password: e.target.value })}
            placeholder={passwordSet ? '••••••••' : '16 letters van Google'}
            autoComplete="new-password"
          />
        </div>
        <div>
          <label className="vvl-label">Afzender e-mail * (zelfde als Gmail)</label>
          <input
            type="email"
            className="vvl-input"
            value={form.fromEmail}
            onChange={(e) => setForm({ ...form, fromEmail: e.target.value })}
            placeholder="naam@gmail.com"
          />
        </div>
        <div>
          <label className="vvl-label">Afzendernaam</label>
          <input
            className="vvl-input"
            value={form.fromName}
            onChange={(e) => setForm({ ...form, fromName: e.target.value })}
          />
        </div>
        <label className="flex items-center gap-2 text-sm font-semibold sm:col-span-2">
          <input
            type="checkbox"
            checked={form.secure}
            onChange={(e) => setForm({ ...form, secure: e.target.checked })}
          />
          Beveiligde verbinding — alleen bij poort 465 (bij Gmail/587 uit laten)
        </label>
        <div className="sm:col-span-2 flex flex-wrap items-center gap-2">
          <button type="submit" className="vvl-btn-primary" disabled={loading}>
            {loading ? 'Bezig…' : 'Opslaan'}
          </button>
          <p className="text-xs text-gray-600">Eerst opslaan, daarna hieronder testen.</p>
        </div>
        <div className="sm:col-span-2 grid gap-3 rounded-sm border border-vvl-border bg-vvl-muted/40 p-3 sm:grid-cols-2">
          <h3 className="font-heading text-base font-black uppercase sm:col-span-2">Testmail</h3>
          <p className="text-sm text-gray-700 sm:col-span-2">
            Stuur naar jezelf. Komt hij niet in Inbox/Spam? Open Gmail → map <strong>Verzonden</strong>.
            Staat “Testmail VVL Planning App” daar niet, dan is hij niet echt verstuurd.
          </p>
          <div>
            <label className="vvl-label">Stuur test naar</label>
            <input
              type="email"
              className="vvl-input"
              value={testTo}
              onChange={(e) => setTestTo(e.target.value)}
              placeholder="jouw@email.nl"
            />
          </div>
          <div className="flex items-end">
            <button type="button" className="vvl-btn-outline" onClick={test} disabled={loading}>
              {loading ? 'Bezig met testen…' : 'Verbinding testen'}
            </button>
          </div>
          <div ref={statusRef} className="space-y-2 sm:col-span-2">
            {msg ? (
              <p className="rounded-sm border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-900">
                {msg}
              </p>
            ) : null}
            {error ? (
              <p className="rounded-sm border border-red-300 bg-red-50 p-3 text-sm text-red-800">
                {error}
              </p>
            ) : null}
          </div>
        </div>
        <div className="sm:col-span-2 space-y-4 border-t border-vvl-border pt-4">
          <h3 className="font-heading text-base font-black uppercase">E-mailteksten</h3>
          <p className="text-xs text-gray-600">
            Placeholders: {'{naam}'}, {'{datum}'}, {'{tijd}'}, {'{dienst}'}, {'{link}'}. De layout
            (logo, knop, footer) komt er automatisch omheen. Leeg opslaan valt terug op de standaard.
            Testmails gaan naar het adres hierboven bij Testmail.
          </p>
          {[
            ['invite', 'Uitnodiging'],
            ['scheduled', 'Bevestiging bij inplannen'],
            ['reminder', 'Herinnering, twee dagen van tevoren'],
            ['planningReady', 'Planning klaar'],
          ].map(([key, label]) => (
            <div key={key} className="space-y-2 rounded-sm border border-vvl-border p-3" data-testid={`mail-template-${key}`}>
              <p className="text-sm font-bold">{label}</p>
              <input
                className="vvl-input"
                value={form.templates?.[key]?.subject || ''}
                onChange={(e) =>
                  setForm({
                    ...form,
                    templates: {
                      ...form.templates,
                      [key]: { ...form.templates?.[key], subject: e.target.value },
                    },
                  })
                }
                placeholder="Onderwerp"
              />
              <textarea
                className="vvl-input min-h-[120px] font-mono text-xs"
                value={form.templates?.[key]?.body || ''}
                onChange={(e) =>
                  setForm({
                    ...form,
                    templates: {
                      ...form.templates,
                      [key]: { ...form.templates?.[key], body: e.target.value },
                    },
                  })
                }
              />
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="vvl-btn-outline text-xs"
                  data-testid={`mail-preview-${key}`}
                  disabled={Boolean(templateBusy)}
                  onClick={() =>
                    loadLayoutPreview({
                      key,
                      subject: form.templates?.[key]?.subject,
                      body: form.templates?.[key]?.body,
                    })
                  }
                >
                  {templateBusy === key ? 'Laden…' : 'Voorbeeld'}
                </button>
                <button
                  type="button"
                  className="vvl-btn-outline text-xs"
                  data-testid={`mail-test-${key}`}
                  disabled={Boolean(templateBusy)}
                  onClick={() =>
                    sendTemplateTest({
                      key,
                      subject: form.templates?.[key]?.subject,
                      body: form.templates?.[key]?.body,
                    })
                  }
                >
                  {templateBusy === key ? 'Bezig…' : 'Testmail versturen'}
                </button>
              </div>
            </div>
          ))}

          {layoutPreview?.html ? (
            <div className="space-y-2 rounded-sm border border-vvl-border bg-vvl-muted/40 p-3" data-testid="mail-layout-preview">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-bold">Voorbeeld: {layoutPreview.subject}</p>
                <button type="button" className="vvl-btn-outline text-xs" onClick={() => setLayoutPreview(null)}>
                  Sluiten
                </button>
              </div>
              <p className="text-xs text-gray-600">Desktop- en telefoonbreedte. Logo en knop zoals in de echte mail.</p>
              <div className="grid gap-3 lg:grid-cols-2">
                <iframe
                  title="Voorbeeld desktop"
                  className="h-[420px] w-full rounded-sm border border-vvl-border bg-white"
                  srcDoc={layoutPreview.html}
                  sandbox=""
                />
                <iframe
                  title="Voorbeeld telefoon"
                  className="mx-auto h-[420px] w-full max-w-[360px] rounded-sm border border-vvl-border bg-white"
                  srcDoc={layoutPreview.html}
                  sandbox=""
                />
              </div>
            </div>
          ) : null}

          <div className="space-y-3 border-t border-vvl-border pt-4">
            <h3 className="font-heading text-base font-black uppercase">Eigen e-mailtekst</h3>
            <p className="text-xs text-gray-600">
              De vier teksten hierboven blijven van het systeem. Hier maak je een extra tekst, bijvoorbeeld een oproep voor een drukke week. Sla op voordat je verstuurt.
            </p>
            {(form.templates?.custom || []).map((item) => (
              <div key={item.id} className="space-y-2 rounded-sm border border-vvl-border p-2" data-testid={`mail-custom-${item.id}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-semibold">{item.name}</p>
                  <span className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      className="vvl-btn-outline text-xs"
                      onClick={() => setOwnDraft(item)}
                    >
                      Bewerk
                    </button>
                    <button
                      type="button"
                      className="vvl-btn-outline text-xs"
                      data-testid={`mail-preview-custom-${item.id}`}
                      disabled={Boolean(templateBusy)}
                      onClick={() =>
                        loadLayoutPreview({
                          templateId: item.id,
                          subject: item.subject,
                          body: item.body,
                        })
                      }
                    >
                      Voorbeeld
                    </button>
                    <button
                      type="button"
                      className="vvl-btn-outline text-xs"
                      data-testid={`mail-test-custom-${item.id}`}
                      disabled={Boolean(templateBusy)}
                      onClick={() =>
                        sendTemplateTest({
                          templateId: item.id,
                          subject: item.subject,
                          body: item.body,
                        })
                      }
                    >
                      Testmail versturen
                    </button>
                    <button
                      type="button"
                      className="vvl-btn-outline text-xs"
                      onClick={() =>
                        setForm({
                          ...form,
                          templates: {
                            ...form.templates,
                            custom: (form.templates?.custom || []).filter((row) => row.id !== item.id),
                          },
                        })
                      }
                    >
                      Weg
                    </button>
                  </span>
                </div>
              </div>
            ))}
            <input
              className="vvl-input"
              value={ownDraft.name}
              onChange={(e) => setOwnDraft({ ...ownDraft, name: e.target.value })}
              placeholder="Naam, bijvoorbeeld Oproep zaterdag"
            />
            <input
              className="vvl-input"
              value={ownDraft.subject}
              onChange={(e) => setOwnDraft({ ...ownDraft, subject: e.target.value })}
              placeholder="Onderwerp"
            />
            <textarea
              className="vvl-input min-h-[100px] font-mono text-xs"
              value={ownDraft.body}
              onChange={(e) => setOwnDraft({ ...ownDraft, body: e.target.value })}
              placeholder="Hoi {naam}, …"
            />
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="vvl-btn-outline text-xs"
                onClick={() => {
                  const name = ownDraft.name.trim();
                  const subject = ownDraft.subject.trim();
                  const body = ownDraft.body.trim();
                  if (!name || !subject || !body) {
                    showStatus('', 'Vul naam, onderwerp en tekst in.');
                    return;
                  }
                  const id = ownDraft.id || `eigen-${Date.now()}`;
                  const next = { id, name, subject, body };
                  const current = form.templates?.custom || [];
                  const custom = current.some((row) => row.id === id)
                    ? current.map((row) => (row.id === id ? next : row))
                    : [...current, next];
                  setForm({ ...form, templates: { ...form.templates, custom } });
                  setOwnDraft({ id: '', name: '', subject: '', body: '' });
                  showStatus('Eigen tekst toegevoegd. Klik Opslaan om hem te bewaren.');
                }}
              >
                {ownDraft.id ? 'Tekst bijwerken' : 'Eigen tekst toevoegen'}
              </button>
              {ownDraft.subject.trim() && ownDraft.body.trim() ? (
                <>
                  <button
                    type="button"
                    className="vvl-btn-outline text-xs"
                    disabled={Boolean(templateBusy)}
                    onClick={() =>
                      loadLayoutPreview({
                        subject: ownDraft.subject,
                        body: ownDraft.body,
                        key: 'custom',
                      })
                    }
                  >
                    Voorbeeld concept
                  </button>
                  <button
                    type="button"
                    className="vvl-btn-outline text-xs"
                    disabled={Boolean(templateBusy)}
                    onClick={() =>
                      sendTemplateTest({
                        key: 'custom',
                        subject: ownDraft.subject,
                        body: ownDraft.body,
                      })
                    }
                  >
                    Testmail concept
                  </button>
                </>
              ) : null}
            </div>
          </div>
        </div>
        <div className="sm:col-span-2">
          <button type="submit" className="vvl-btn-primary" disabled={loading}>
            {loading ? 'Bezig…' : 'Teksten opslaan'}
          </button>
        </div>
      </form>

      <div className="vvl-card space-y-3">
        <h3 className="font-heading text-base font-black uppercase">Eigen tekst versturen</h3>
        <p className="text-sm text-gray-700">
          Kies een opgeslagen eigen tekst en een groep: iedereen op een dienst, een team, of alle vrijwilligers. Eerst een voorbeeld, daarna pas versturen.
        </p>
        <label className="block">
          <span className="vvl-label">Tekst</span>
          <select
            className="vvl-input"
            value={sendForm.templateId}
            onChange={(e) => setSendForm({ ...sendForm, templateId: e.target.value })}
          >
            <option value="">— Kies een eigen tekst —</option>
            {(form.templates?.custom || []).map((item) => (
              <option key={item.id} value={item.id}>{item.name}</option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="vvl-label">Groep</span>
          <select
            className="vvl-input"
            value={sendForm.audience}
            onChange={(e) => setSendForm({ ...sendForm, audience: e.target.value })}
          >
            <option value="volunteers">Alle vrijwilligers</option>
            <option value="team">Een team</option>
            <option value="shift">Iedereen op een dienst</option>
          </select>
        </label>
        {sendForm.audience === 'team' ? (
          <label className="block">
            <span className="vvl-label">Team</span>
            <select
              className="vvl-input"
              value={sendForm.teamId}
              onChange={(e) => setSendForm({ ...sendForm, teamId: e.target.value })}
            >
              <option value="">— Kies team —</option>
              {teams.map((team) => (
                <option key={team.id} value={team.id}>{team.name}</option>
              ))}
            </select>
          </label>
        ) : null}
        {sendForm.audience === 'shift' ? (
          <label className="block">
            <span className="vvl-label">Dienst</span>
            <select
              className="vvl-input"
              value={sendForm.serviceId}
              onChange={(e) => setSendForm({ ...sendForm, serviceId: e.target.value })}
            >
              <option value="">— Kies dienst —</option>
              {shifts.map((shift) => (
                <option key={shift.id} value={shift.id}>
                  {new Date(shift.date).toLocaleDateString('nl-NL')} {shift.time} {shift.type === 'KITCHEN' ? 'Keuken' : 'Bar'}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="vvl-btn-outline text-xs"
            disabled={loading || !sendForm.templateId}
            onClick={async () => {
              setPreview(null);
              setLoading(true);
              try {
                const saved = await api.saveMailSettings(form);
                setPasswordSet(saved.passwordSet);
                setForm((current) => ({
                  ...current,
                  password: '',
                  templates: saved.templates || current.templates,
                }));
                const result = await api.sendOwnMail({
                  templateId: sendForm.templateId,
                  audience: sendForm.audience,
                  teamId: sendForm.teamId || undefined,
                  serviceId: sendForm.serviceId || undefined,
                });
                setPreview(result);
                showStatus(`Voorbeeld voor ${result.count} personen. Nog niets verstuurd.`);
              } catch (err) {
                showStatus('', err.message);
              } finally {
                setLoading(false);
              }
            }}
          >
            Voorbeeld
          </button>
          {preview ? (
            <button
              type="button"
              className="vvl-btn-primary text-xs"
              disabled={loading || !preview.count}
              onClick={async () => {
                setLoading(true);
                try {
                  const result = await api.sendOwnMail({
                    templateId: sendForm.templateId,
                    audience: sendForm.audience,
                    teamId: sendForm.teamId || undefined,
                    serviceId: sendForm.serviceId || undefined,
                    confirm: true,
                  });
                  setPreview(null);
                  showStatus(`Verstuurd naar ${result.sent} van ${result.count}.`);
                } catch (err) {
                  showStatus('', err.message);
                } finally {
                  setLoading(false);
                }
              }}
            >
              Bevestig en verstuur
            </button>
          ) : null}
        </div>
        {preview?.preview ? (
          <div className="rounded-sm border border-vvl-border bg-vvl-muted p-3 text-sm">
            <p className="font-bold">{preview.preview.subject}</p>
            <p className="mt-2 whitespace-pre-wrap">{preview.preview.text}</p>
            <p className="mt-2 text-xs text-gray-600">
              Ontvangers ({preview.count}): {(preview.names || []).slice(0, 12).join(', ')}
              {(preview.names || []).length > 12 ? '…' : ''}
            </p>
          </div>
        ) : null}
      </div>
    </section>
  );
}

