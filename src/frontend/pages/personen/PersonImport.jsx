import { useRef, useState } from 'react';
import { api } from '../../hooks/useApi.js';

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export default function PersonImport({ onDone }) {
  const [csv, setCsv] = useState('');
  const [sendInvites, setSendInvites] = useState(false);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  const [rowErrors, setRowErrors] = useState([]);
  const [canCreateTeams, setCanCreateTeams] = useState(false);
  const [pending, setPending] = useState(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef(null);

  const clearResult = () => {
    setMsg('');
    setError('');
    setRowErrors([]);
    setCanCreateTeams(false);
  };

  const showImportError = (err, nextPending) => {
    const details = err.details || {};
    const rows = Array.isArray(details.invalidRows) ? details.invalidRows : [];
    setRowErrors(rows);
    setCanCreateTeams(Boolean(details.canCreateTeams));
    setPending(details.canCreateTeams ? nextPending : null);
    const teams = (details.unknownTeams || []).join(', ');
    setError([err.message, teams ? `Onbekende teams: ${teams}.` : ''].filter(Boolean).join(' '));
  };

  const finishImport = async (result) => {
    setPending(null);
    setCanCreateTeams(false);
    setRowErrors([]);
    setMsg(`${result.created} nieuw, ${result.updated} bijgewerkt${result.linked ? `, ${result.linked} gekoppeld` : ''}.`);
    await onDone?.();
  };

  const importXlsxFile = async (file, createMissingTeams = false) => {
    if (!file && !pending?.xlsxBase64) return;
    setBusy(true);
    clearResult();
    let base64 = pending?.xlsxBase64 || '';
    try {
      if (file) {
        const dataUrl = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = () => reject(new Error('Bestand lezen mislukt'));
          reader.readAsDataURL(file);
        });
        base64 = String(dataUrl).split(',')[1] || '';
      }
      await finishImport(await api.importPersonsXlsx({ xlsxBase64: base64, sendInvites, createMissingTeams }));
    } catch (err) {
      showImportError(err, { kind: 'xlsx', xlsxBase64: base64 });
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const importCsv = async (createMissingTeams = false) => {
    setBusy(true);
    clearResult();
    try {
      const result = await api.importPersons({ csv, sendInvites, createMissingTeams });
      setCsv('');
      await finishImport(result);
    } catch (err) {
      showImportError(err, { kind: 'csv' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="vvl-card space-y-4">
      <h2 className="font-heading text-lg font-black uppercase">Import en export</h2>
      <ul className="space-y-3 text-sm text-gray-800">
        <li>
          <button
            type="button"
            className="vvl-btn-outline mb-1 text-xs min-h-[44px]"
            onClick={async () => {
              clearResult();
              try {
                downloadBlob(await api.downloadPersonTemplateXlsx(), 'vvl-personen-sjabloon.xlsx');
              } catch (err) {
                setError(err.message);
              }
            }}
          >
            Sjabloon downloaden
          </button>
          <p>
            Excel met mockdata én de teamnamen die al in de app staan (app is leidend). Staat in Excel
            “Lekkerkerk JO15-1” en in de app “JO15-1”? Dat mag; de import koppelt ze automatisch.
          </p>
        </li>
        <li>
          <button
            type="button"
            className="vvl-btn-outline mb-1 text-xs min-h-[44px]"
            onClick={async () => {
              clearResult();
              try {
                downloadBlob(await api.downloadPersonCsvExample(), 'voorbeeld-personen.csv');
              } catch (err) {
                setError(err.message);
              }
            }}
          >
            Voorbeeld-CSV downloaden
          </button>
          <p>
            Zelfde mockdata als platte CSV (puntkomma). Teamnamen JO15-1 / JO13-2 / JO11-1 moeten
            bestaan, of kies “ontbrekende teams aanmaken” als de app dat aanbiedt.
          </p>
        </li>
        <li>
          <button
            type="button"
            className="vvl-btn-outline mb-1 text-xs min-h-[44px]"
            onClick={async () => {
              clearResult();
              try {
                downloadBlob(await api.downloadPersonsExportXlsx(), 'vvl-personen-export.xlsx');
              } catch (err) {
                setError(err.message);
              }
            }}
          >
            Personen exporteren
          </button>
          <p>Alle huidige personen in hetzelfde Excel-bestand. Aanpassen en opnieuw importeren mag.</p>
        </li>
        <li>
          <label className="vvl-label">Ingevuld Excel-bestand importeren</label>
          <input
            ref={fileRef}
            type="file"
            accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            className="vvl-input"
            onChange={(e) => importXlsxFile(e.target.files?.[0])}
          />
        </li>
      </ul>
      <form
        className="space-y-2 border-t border-vvl-border pt-3"
        onSubmit={(e) => {
          e.preventDefault();
          importCsv(false);
        }}
      >
        <label className="vvl-label">Of plak een CSV</label>
        <textarea
          className="vvl-input min-h-[80px] font-mono text-xs"
          value={csv}
          onChange={(e) => setCsv(e.target.value)}
          placeholder="naam;email;telefoon;team;rol;verplichting"
          required
        />
        <label className="flex items-center gap-2 text-sm font-semibold">
          <input type="checkbox" checked={sendInvites} onChange={(e) => setSendInvites(e.target.checked)} />
          Stuur meteen een uitnodigingsmail, als de mailserver aanstaat
        </label>
        <button type="submit" className="vvl-btn-outline w-fit min-h-[44px]" disabled={busy}>
          {busy ? 'Importeren…' : 'CSV importeren'}
        </button>
      </form>
      {canCreateTeams ? (
        <button
          type="button"
          className="vvl-btn-primary min-h-[44px] text-xs"
          disabled={busy}
          onClick={() => (pending?.kind === 'xlsx' ? importXlsxFile(null, true) : importCsv(true))}
        >
          Ontbrekende teams aanmaken en importeren
        </button>
      ) : null}
      {rowErrors.length ? (
        <ul className="space-y-1 text-sm text-red-800">
          {rowErrors.map((row) => (
            <li key={`${row.row}-${row.name}-${row.team}`}>
              Rij {row.row || '?'}: {row.name || 'zonder naam'}
              {row.team ? ` · team ${row.team}` : ''} — {row.error}
            </li>
          ))}
        </ul>
      ) : null}
      {msg ? <p className="text-sm text-emerald-800">{msg}</p> : null}
      {error ? <p className="text-sm text-red-700">{error}</p> : null}
    </div>
  );
}
