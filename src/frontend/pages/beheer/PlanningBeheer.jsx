import DienstCard from '../../components/DienstCard.jsx';
import { useEffect, useState } from 'react';
import { api } from '../../hooks/useApi.js';
import { defaultPlanningEndInput, defaultPlanningStartInput, todayInputValue, toDateInputValue } from '../../utils/formatDate.js';
import { splitPlanningWizardServices, summarizeMandatoryFillServices } from '../planningLabels.js';

function PlanningStep({ number, title, children, done = false }) {
  return (
    <div
      className={`vvl-card space-y-3 border-l-4 ${
        done ? 'border-l-emerald-600' : 'border-l-vvl-primary'
      }`}
    >
      <div className="flex flex-wrap items-center gap-3">
        <span
          className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-black ${
            done
              ? 'bg-emerald-600 text-white'
              : 'bg-vvl-primary text-white'
          }`}
          aria-hidden="true"
        >
          {number}
        </span>
        <h3 className="font-heading text-lg font-black uppercase">{title}</h3>
        {done ? (
          <span className="text-xs font-bold uppercase text-emerald-800">Klaar</span>
        ) : null}
      </div>
      {children}
    </div>
  );
}

function planningRoundDatesLabel(r) {
  if (!r?.fromDate && !r?.toDate) return '';
  const from = r.fromDate ? toDateInputValue(r.fromDate) : '—';
  const to = r.toDate ? toDateInputValue(r.toDate) : '—';
  return ` (${from} t/m ${to})`;
}

export default function PlanningBeheer() {
  const [round, setRound] = useState(null);
  const [rounds, setRounds] = useState([]);
  const [newRound, setNewRound] = useState({
    label: '',
    from: defaultPlanningStartInput(),
    to: defaultPlanningEndInput(),
  });
  const [drafts, setDrafts] = useState([]);
  const [jaarplanningServices, setJaarplanningServices] = useState([]);
  const [periodServiceCount, setPeriodServiceCount] = useState(0);
  const [publishedOpen, setPublishedOpen] = useState(0);
  const [skippedNotOpen, setSkippedNotOpen] = useState(0);
  const [teamOnlyOpen, setTeamOnlyOpen] = useState(0);
  const [deadline, setDeadline] = useState('');
  const [fromDate, setFromDate] = useState(todayInputValue());
  const [toDate, setToDate] = useState(() => defaultPlanningEndInput());
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  /** Stap 4: standaard aan — mail “planning is klaar” meesturen. */
  const [sendPlanningReadyMail, setSendPlanningReadyMail] = useState(true);

  const periodPayload = () => ({ from: fromDate, to: toDate });

  const load = () =>
    Promise.all([
      api.getPlanningRound(),
      api.getPlanningRounds(),
      api.getPlanning({ includeDraft: 'true' }),
      api.getPlanning({}),
    ])
      .then(([r, allRounds, withDrafts, published]) => {
        setRound(r);
        setRounds(allRounds);
        const allPeriod = withDrafts.services || [];
        const split = splitPlanningWizardServices(allPeriod);
        setDrafts(split.drafts);
        setJaarplanningServices(split.jaarplanning);
        setPeriodServiceCount(allPeriod.length);
        const fillSummary = summarizeMandatoryFillServices(published.services || []);
        setPublishedOpen(fillSummary.open);
        setSkippedNotOpen(fillSummary.skippedNotOpen);
        setTeamOnlyOpen(fillSummary.teamOnly);
        if (r?.volunteerDeadline) {
          setDeadline(toDateInputValue(r.volunteerDeadline));
        }
        if (r?.fromDate) setFromDate(toDateInputValue(r.fromDate));
        if (r?.toDate) setToDate(toDateInputValue(r.toDate));
      })
      .catch((e) => setError(e.message));

  const activateRound = async (id) => {
    if (!id || String(round?.id) === String(id)) return;
    setBusy(true);
    setError('');
    setMsg('');
    try {
      await api.activatePlanningRound(id);
      await load();
      setMsg('Actieve planningperiode gewijzigd.');
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const createRound = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    setMsg('');
    try {
      await api.createPlanningRound({
        label: newRound.label.trim() || 'Planning',
        from: newRound.from,
        to: newRound.to,
      });
      setNewRound({ label: '', from: defaultPlanningStartInput(), to: defaultPlanningEndInput() });
      await load();
      setMsg('Nieuwe planningperiode aangemaakt.');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const run = async (fn, okMsg) => {
    setBusy(true);
    setError('');
    setMsg('');
    try {
      const res = await fn();
      setMsg(okMsg(res));
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const statusLabel = {
    DRAFT: 'Concept — nog niet gepubliceerd',
    VOLUNTEER_OPEN: 'Vrijwilligers kunnen inschrijven',
    MANDATORY_OPEN: 'Verplichte fase — automatisch vullen',
    CLOSED: 'Verplicht gevuld — maak nog officieel (stap 4)',
  };

  const isOfficial = Boolean(round?.official) || round?.status === 'OFFICIAL';
  const isPublished =
    isOfficial ||
    round?.status === 'VOLUNTEER_OPEN' ||
    round?.status === 'MANDATORY_OPEN' ||
    round?.status === 'CLOSED';
  // Stap 1 is klaar zodra er diensten in de periode staan (concept of gepubliceerd).
  const hasServices = periodServiceCount > 0 || drafts.length > 0 || isPublished || isOfficial;
  const step3Done =
    isOfficial || round?.status === 'CLOSED' || (isPublished && publishedOpen === 0);

  const activeRoundId = round?.id ? String(round.id) : '';

  return (
    <section className="space-y-4">
      <div className="vvl-card space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-full bg-vvl-secondary px-3 py-1 text-xs font-bold uppercase">
            Actieve planning: {round?.label || '—'}
          </span>
        </div>
        <div className="grid gap-3 lg:grid-cols-2">
          <div>
            <label className="vvl-label">Planningperiode</label>
            <select
              className="vvl-input"
              value={activeRoundId}
              disabled={busy || !rounds.length}
              onChange={(e) => activateRound(e.target.value)}
              aria-label="Actieve planningperiode kiezen"
            >
              {rounds.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.label || 'Planning'}
                  {planningRoundDatesLabel(r)}
                </option>
              ))}
            </select>
          </div>
        </div>
        <form onSubmit={createRound} className="grid gap-3 border-t border-vvl-border pt-3 sm:grid-cols-2 lg:grid-cols-4">
          <p className="text-sm font-semibold text-gray-800 sm:col-span-2 lg:col-span-4">
            Nieuwe periode aanmaken (wordt alleen automatisch actief als dit de eerste is).
          </p>
          <p className="text-sm text-gray-700 sm:col-span-2 lg:col-span-4">
            Alleen hele weken: maandag t/m zondag. Een andere dag ronden we af
            (een maandag als tot-en-met wordt de zondag ervoor).
          </p>
          <div>
            <label className="vvl-label">Label</label>
            <input
              className="vvl-input"
              value={newRound.label}
              onChange={(e) => setNewRound({ ...newRound, label: e.target.value })}
              placeholder="bijv. Okt–dec"
            />
          </div>
          <div>
            <label className="vvl-label">Van</label>
            <input
              type="date"
              className="vvl-input"
              value={newRound.from}
              onChange={(e) => setNewRound({ ...newRound, from: e.target.value })}
              required
            />
          </div>
          <div>
            <label className="vvl-label">Tot en met</label>
            <input
              type="date"
              className="vvl-input"
              value={newRound.to}
              onChange={(e) => setNewRound({ ...newRound, to: e.target.value })}
              required
            />
          </div>
          <div className="flex items-end">
            <button type="submit" className="vvl-btn-outline w-full sm:w-auto" disabled={busy}>
              Periode aanmaken
            </button>
          </div>
        </form>
      </div>

      <div className="vvl-card space-y-3 bg-vvl-secondary/40">
        <h2 className="font-heading text-lg font-black uppercase">
          Zo maak je de barplanning
        </h2>
        <p className="text-sm text-gray-800">
          Volg de stappen van boven naar beneden. Je kiest zelf de periode (bijvoorbeeld oktober tot
          december). De app deelt per bardienst de teamplekken in bij <strong>één</strong> jeugdteam
          dat <strong>thuis</strong> speelt (wie het minst heeft gestaan), laat vrijwilligers de
          open plekken vullen, en plant daarna verplichte mensen in.
        </p>
        <ol className="list-decimal space-y-1 pl-5 text-sm text-gray-800">
          <li>Kies de periode en maak diensten aan (inclusief jeugd-teamdiensten)</li>
          <li>Publiceren zodat mensen zich mogen inschrijven</li>
          <li>Open (niet-team) plekken vullen met verplichte leden; coördinator vult ouders</li>
          <li>Rooster officieel vastzetten</li>
        </ol>
        <p className="text-sm">
          Status nu:{' '}
          <strong>{statusLabel[round?.status] || round?.status || 'Nog geen ronde'}</strong>
          {round?.volunteerDeadline
            ? ` · deadline vrijwilligers: ${new Date(round.volunteerDeadline).toLocaleDateString('nl-NL')}`
            : ''}
        </p>
      </div>

      <PlanningStep number={1} title="Diensten aanmaken" done={hasServices}>
        <p className="text-sm text-gray-700">
          Kies de periode waarvoor je wilt plannen (bijvoorbeeld 1 oktober t/m 31 december).
          De app gebruikt de <strong>standaard dienstregels</strong> van de club, plus
          thuiswedstrijden en activiteiten. Per dienstregel staat het aantal plekken vast. Speelt
          er jeugd thuis, dan krijgt <strong>één team</strong> de teamplekken — het team dat dit
          seizoen het minst heeft gestaan. Standaard:
        </p>
        <ul className="list-disc pl-5 text-sm text-gray-700">
          <li>O8 t/m O12, 07:30–12:00: 3 plekken, waarvan 2 voor één thuisspelend team</li>
          <li>O13 t/m O17, 12:00–16:30: 3 plekken, waarvan 2 voor één thuisspelend team</li>
          <li>O13 t/m O17, 16:30–19:30: 2 plekken, waarvan 1 voor één thuisspelend team</li>
        </ul>
        <p className="text-xs text-gray-600">
          Leeftijdsgroep en aantal teamplekken pas je aan via Beheer → Dienstregels. Tip: importeer
          eerst wedstrijden via Wedstrijden. Ontbrekende jeugdteams worden bij import automatisch
          aangemaakt.
        </p>
        <div className="grid gap-3 sm:grid-cols-2 max-w-xl">
          <p className="sm:col-span-2 text-sm text-gray-700">
            Van maandag t/m zondag. Diensten in deze periode (inclusief donderdagavond) horen bij
            deze planning. Een maandag als tot-en-met wordt de zondag ervoor (bijv. 18/1 → 17/1).
          </p>
          <div>
            <label className="vvl-label">Van</label>
            <input
              type="date"
              className="vvl-input"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              required
            />
          </div>
          <div>
            <label className="vvl-label">Tot en met</label>
            <input
              type="date"
              className="vvl-input"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              required
            />
          </div>
        </div>
        <button
          type="button"
          className="vvl-btn-primary"
          disabled={busy}
          onClick={() =>
            run(
              () => api.syncPlanningFromMatches(periodPayload()),
              (r) => {
                const parts = [];
                if (r.created) parts.push(`${r.created} dienst(en) aangemaakt`);
                if (r.updated) parts.push(`${r.updated} bijgewerkt`);
                if (r.teamDuties) parts.push(`${r.teamDuties} met jeugd-teamdienst`);
                if (r.removed) {
                  parts.push(
                    `${r.removed} dienst(en) verwijderd die niet meer bij de regels passen`,
                  );
                }
                return parts.length
                  ? `Stap 1 klaar: ${parts.join(', ')}. Ga door naar publiceren.`
                  : 'Stap 1: planning is al actueel volgens de dienstregels.';
              },
            )
          }
        >
          1. Diensten aanmaken / bijwerken
        </button>
      </PlanningStep>

      <PlanningStep number={2} title="Publiceren voor vrijwilligers" done={isPublished}>
        <p className="text-sm text-gray-700">
          Concept-diensten worden zichtbaar en vrijwilligers mogen zich inschrijven tot
          de deadline. Daarna vult de app (stap 3) de rest.
        </p>
        <div>
          <label className="vvl-label">Inschrijven tot (vrijwilligers)</label>
          <input
            type="date"
            className="vvl-input max-w-xs"
            value={deadline}
            onChange={(e) => setDeadline(e.target.value)}
          />
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="vvl-btn-primary"
            disabled={busy}
            onClick={() => {
              if (deadline) {
                const parsed = new Date(`${deadline}T12:00:00`);
                if (Number.isNaN(parsed.getTime())) {
                  setError('Kies een geldige deadline-datum (of laat het veld leeg).');
                  return;
                }
              }
              run(
                () => api.publishPlanning({ volunteerDeadline: deadline || undefined, ...periodPayload() }),
                (r) =>
                  `Stap 2 klaar: ${r.published} concept-dienst(en) gepubliceerd. Vrijwilligers kunnen nu inschrijven.`,
              );
            }}
          >
            2. Concept publiceren
          </button>
          <button
            type="button"
            className="vvl-btn-outline"
            disabled={busy}
            onClick={() =>
              run(
                () => api.notifyVolunteers(),
                (r) => {
                  if (r.mail?.reason === 'not_configured' || String(r.mail?.reason || '').includes('niet volledig')) {
                    return 'Mail niet ingesteld — stel SMTP in bij E-mail.';
                  }
                  const failed = r.mail?.failed ?? 0;
                  return failed
                    ? `Bericht vrijwilligers: ${r.mail?.sent ?? 0} verstuurd, ${failed} mislukt.`
                    : `Bericht vrijwilligers: ${r.mail?.sent ?? 0} verstuurd.`;
                },
              )
            }
          >
            Optioneel: mail vrijwilligers
          </button>
        </div>
      </PlanningStep>

      <PlanningStep
        number={3}
        title="Verplichte mensen automatisch inschrijven"
        done={step3Done}
      >
        <p className="text-sm text-gray-700">
          Klik hieronder om open <strong>vrijwilligersplekken</strong> te vullen met leden
          die verplicht zijn (minstens 1× in <strong>deze planningsperiode</strong>), VR18+
          (1× per 2 planningen; in de eerste planning nog niet, daarna wie in de vorige
          niet stond én in deze nog niet) of een inhaaldienst hebben. Teamplekken
          (O8–O17 thuis) blijven staan voor de bardienstcoördinator, die de namen van ouders invult.
        </p>
        <p className="text-xs text-gray-600">
          Teamdiensten vult de bardienstcoördinator via <strong>Mijn team</strong>.
          {isPublished && (publishedOpen > 0 || skippedNotOpen > 0 || teamOnlyOpen > 0)
            ? [
                ` Er zijn nu ${publishedOpen} open dienst(en) met nog een vrijwilligersplek.`,
                skippedNotOpen
                  ? ` ${skippedNotOpen} jaarplanning-dienst(en) worden overgeslagen omdat ze niet open staan voor inschrijving.`
                  : '',
                teamOnlyOpen
                  ? ` ${teamOnlyOpen} dienst(en) wachten alleen nog op teamplekken (vult de bardienstcoördinator).`
                  : '',
              ].join('')
            : null}
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="vvl-btn-primary"
            disabled={busy || !isPublished}
            title={!isPublished ? 'Publiceer eerst de planning (stap 2)' : undefined}
            onClick={() =>
              run(
                () => api.fillMandatory(periodPayload()),
                (r) => {
                  const open = r.unfilled?.length ?? 0;
                  const skipped = r.skippedNotOpen ?? 0;
                  const skipNote = skipped
                    ? ` ${skipped} jaarplanning-dienst(en) overgeslagen (niet open voor inschrijving).`
                    : '';
                  const reasons = (r.unfilled || [])
                    .slice(0, 5)
                    .map((row) => `${row.name}: ${row.reason || 'geen plek'}`)
                    .join(' · ');
                  return open
                    ? `Stap 3: ${r.filled} persoonlijke plek(ken) automatisch ingeschreven. ${open} nog open.${skipNote}${reasons ? ` ${reasons}` : ''}`
                    : `Stap 3: ${r.filled} persoonlijke plek(ken) automatisch ingeschreven.${skipNote}`;
                },
              )
            }
          >
            3. Vul open plekken (verplicht)
          </button>
          <button
            type="button"
            className="vvl-btn-outline"
            disabled={busy || !isPublished}
            onClick={() =>
              run(
                () => api.notifyMandatory(),
                (r) => {
                  if (r.mail?.reason === 'not_configured' || String(r.mail?.reason || '').includes('niet volledig')) {
                    return 'Mail niet ingesteld — stel SMTP in bij E-mail.';
                  }
                  const failed = r.mail?.failed ?? 0;
                  return failed
                    ? `Bericht verplichte: ${r.mail?.sent ?? 0} verstuurd, ${failed} mislukt.`
                    : `Bericht verplichte: ${r.mail?.sent ?? 0} verstuurd.`;
                },
              )
            }
          >
            Optioneel: mail verplichte
          </button>
        </div>
        {!isPublished ? (
          <p className="text-xs font-semibold text-amber-800">
            Eerst stap 2 afronden — anders is er nog niets om te vullen.
          </p>
        ) : step3Done ? (
          <p className="text-xs font-semibold text-emerald-800">
            Open persoonlijke plekken zijn (zo ver mogelijk) gevuld. Ga door naar stap 4 als
            teamdiensten ook klaar zijn.
          </p>
        ) : null}
      </PlanningStep>

      <PlanningStep number={4} title="Officieel vastzetten" done={isOfficial}>
        <p className="text-sm text-gray-700">
          Dit zet het rooster vast, zodat de lijst in de kantine hetzelfde blijft als in de app.
          Vrijwilligers kunnen zich daarna nog inschrijven op een open plek, maar niet meer uitschrijven. Onderling ruilen
          blijft mogelijk als beide personen akkoord zijn. De barcommissie kan nog wijzigen. De
          bardienstcoördinator kan een teamdienst nog op naam zetten. Accounts krijgen de mail “de
          planning is klaar” alleen als de mailserver aanstaat én het vinkje hieronder aan staat.
          Officieel maken kun je later weer terugdraaien.
        </p>
        <label
          className="mt-2 flex items-start gap-2 text-sm text-gray-800"
          data-testid="planning-klaar-mail-vinkje"
        >
          <input
            type="checkbox"
            className="mt-0.5"
            checked={sendPlanningReadyMail}
            disabled={busy || isOfficial}
            onChange={(e) => setSendPlanningReadyMail(e.target.checked)}
          />
          <span>
            Mail versturen naar vrijwilligers (“De planning is klaar”). Standaard aan. Zet uit als je
            alleen officieel wilt maken zonder mail.
          </span>
        </label>
        <div className="mt-2 flex flex-wrap gap-2">
          <button
            type="button"
            className="vvl-btn-primary"
            disabled={busy || !isPublished || isOfficial}
            onClick={() => {
              const mailNote = sendPlanningReadyMail
                ? ' Met het vinkje aan gaat (als SMTP aanstaat) de mail “planning is klaar” mee.'
                : ' Het vinkje staat uit: er gaat geen mail mee.';
              if (
                !window.confirm(
                  `Officieel maken zet deze periode vast. Vrijwilligers kunnen daarna nog inschrijven op een open plek, maar niet meer zelf uitschrijven. Onderling ruilen blijft mogelijk als beide akkoord zijn. De barcommissie en de bardienstcoördinator (voor teamdiensten) kunnen nog wijzigen.${mailNote} Doorgaan?`,
                )
              ) {
                return;
              }
              run(
                () =>
                  api.markPlanningOfficial({
                    ...periodPayload(),
                    sendMail: sendPlanningReadyMail,
                  }),
                (r) => {
                  const mailBit =
                    r.mail?.reason === 'send_mail_off'
                      ? ' Geen mail verstuurd (vinkje uit).'
                      : r.mail?.skipped
                        ? ''
                        : r.mail?.sent != null
                          ? ` Mail: ${r.mail.sent} verstuurd.`
                          : '';
                  return `Stap 4 klaar: officieel — ${r.locked} dienst(en) vergrendeld.${mailBit}`;
                },
              );
            }}
          >
            4. Maak officieel
          </button>
          {isOfficial ? (
            <button
              type="button"
              className="vvl-btn-outline"
              disabled={busy}
              onClick={() => {
                if (
                  !window.confirm(
                    'Officieel terugdraaien ontgrendelt de diensten weer. Vrijwilligers mogen dan opnieuw in- en uitschrijven. Doorgaan?',
                  )
                ) {
                  return;
                }
                run(
                  () => api.unmarkPlanningOfficial(periodPayload()),
                  (r) =>
                    `Officieel teruggedraaid — ${r.unlocked} dienst(en) ontgrendeld. Vrijwilligersfase is weer open.`,
                );
              }}
            >
              Officieel terugdraaien
            </button>
          ) : null}
          <button
            type="button"
            className="vvl-btn-outline"
            disabled={busy}
            data-testid="herinneringen-2-dagen"
            onClick={() =>
              run(
                () => api.sendDutyReminders(),
                (r) => {
                  if (r.reason === 'not_configured' || String(r.reason || '').includes('niet volledig')) {
                    return 'Mail niet ingesteld — stel SMTP in bij E-mail.';
                  }
                  const failed = r.failed ?? 0;
                  const personal = r.personal?.sent ?? 0;
                  const teamco = r.coordinators?.sent ?? 0;
                  return failed
                    ? `Herinneringen: ${r.sent ?? 0} verstuurd (${personal} persoonlijk, ${teamco} teamco), ${failed} mislukt.`
                    : `Herinneringen: ${r.sent ?? 0} verstuurd (${personal} persoonlijk, ${teamco} teamco).`;
                },
              )
            }
          >
            Herinneringen over 2 dagen
          </button>
        </div>
        <p className="text-xs text-gray-600" data-testid="herinneringen-uitleg">
          “Herinneringen over 2 dagen” stuurt nu (als SMTP aanstaat) mails voor diensten over
          precies twee dagen: aan iedereen die persoonlijk staat ingeschreven, én aan
          bardienstcoördinatoren van teams met een teamdienst die dag. Dit is niet hetzelfde als
          “Maak officieel” (dat vergrendelt het rooster). Normaal lopen herinneringen automatisch;
          deze knop forceert dezelfde run meteen.
        </p>
        {isOfficial ? (
          <p className="text-sm font-semibold text-emerald-900">
            Dit rooster is officieel. Met “Officieel terugdraaien” zet je de vergrendeling weer uit.
          </p>
        ) : null}
        <p className="text-xs text-gray-600" data-testid="planning-klaar-mail-uitleg">
          Met het vinkje aan gaat (als SMTP aanstaat) de mail “De planning is klaar” naar iedereen
          met een account. Die mail zit in de inbox van de ontvangers — die kun je niet terugtrekken
          of in de app wissen. Er staat geen aparte melding of aankondiging in de app.
        </p>
      </PlanningStep>

      {msg ? (
        <p className="rounded-sm border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">
          {msg}
        </p>
      ) : null}
      {error ? (
        <p className="rounded-sm border border-red-300 bg-red-50 p-3 text-sm text-red-800">
          {error}
        </p>
      ) : null}

      <div>
        <h3 className="mb-2 font-heading font-black uppercase">
          Concept-diensten ({drafts.length})
        </h3>
        {drafts.length === 0 ? (
          <p className="text-sm text-gray-600">
            Nog geen concept-diensten. Klik op <strong>1. Diensten aanmaken / bijwerken</strong>{' '}
            hierboven. (Na publiceren verdwijnen concepten hier — je ziet ze dan op Planning.)
          </p>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {drafts.map((s) => (
              <DienstCard key={s.id} dienst={s} />
            ))}
          </div>
        )}
      </div>

      <div>
        <h3 className="mb-2 font-heading font-black uppercase">
          Jaarplanning in deze periode ({jaarplanningServices.length})
        </h3>
        {jaarplanningServices.length === 0 ? (
          <p className="text-sm text-gray-600">
            Geen jaarplanning-diensten in deze periode. Items uit de Jaarplanning met
            bardiensten verschijnen hier, inclusief wie al is ingepland. Na publiceren
            zie je ze ook op Planning.
          </p>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {jaarplanningServices.map((s) => (
              <DienstCard key={s.id} dienst={s} />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

