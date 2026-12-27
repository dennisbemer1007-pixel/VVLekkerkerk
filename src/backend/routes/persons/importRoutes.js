import { Router } from 'express';
import prisma from '../../lib/prisma.js';
import { requireRole } from '../../lib/auth.js';
import { ADMIN_ROLES } from '../../lib/roles.js';
import { resolvePublicAppUrl } from '../../lib/appUrl.js';
import { writeAudit } from '../../lib/audit.js';
import { parsePersonCsv, validatePersonRows, normalizeImportedTeamName, personRowsFromObjects } from '../../lib/csvPersons.js';
import { xlsxToObjects } from '../../lib/xlsxWorkbook.js';
import { importPersonRows } from '../../lib/personImport.js';

const router = Router();

async function runPersonImport(req, res, next, rows) {
  const teams = await prisma.team.findMany({ select: { id: true, name: true } });
  let validated = validatePersonRows(rows, { teams });
  if (!validated.ok) {
    const onlyUnknownTeams =
      validated.unknownTeams.length > 0 &&
      validated.invalidRows.every((row) => /onbekend team/i.test(row.error || ''));
    if (onlyUnknownTeams && req.body?.createMissingTeams) {
      for (const name of validated.unknownTeams) {
        const appName = normalizeImportedTeamName(name);
        const exists = await prisma.team.findFirst({
          where: {
            OR: [{ name }, { name: appName }],
          },
        });
        if (!exists) await prisma.team.create({ data: { name: appName } });
      }
      const teamsNow = await prisma.team.findMany({ select: { id: true, name: true } });
      validated = validatePersonRows(rows, { teams: teamsNow });
    }
  }
  if (!validated.ok) {
    const rowErrors = validated.invalidRows.map((row) => ({
      row: row.__row || null,
      name: row.name || '',
      team: row.team || '',
      error: row.error,
    }));
    return res.status(400).json({
      error: validated.unknownTeams.length
        ? 'Niet alle rijen zijn geldig. Teamnamen uit de app zijn leidend (bijv. JO15-1). “Lekkerkerk …” in Excel wordt daaraan gekoppeld als het team bestaat.'
        : 'Niet alle rijen zijn geldig.',
      invalidRows: rowErrors,
      unknownTeams: validated.unknownTeams,
      canCreateTeams: validated.unknownTeams.length > 0 && validated.invalidRows.every((row) => /onbekend team/i.test(row.error || '')),
    });
  }

  const sendInvites = Boolean(req.body.sendInvites);
  let appUrl = '';
  if (sendInvites) {
    try {
      appUrl = resolvePublicAppUrl();
    } catch (err) {
      return next(err);
    }
  }

  const result = await importPersonRows({
    rows: validated.rows,
    sendInvites,
    actorId: req.person.id,
    appUrl,
  });
  await writeAudit({
    actorId: req.person.id,
    action: 'person.import',
    entity: 'Person',
    detail: `${result.created} nieuw, ${result.updated} bijgewerkt, ${result.linked} gekoppeld (${result.seasonLabel})`,
  });
  res.json({
    created: result.created,
    updated: result.updated,
    linked: result.linked,
    unlinked: result.unlinked,
    invites: result.invites,
    seasonLabel: result.seasonLabel,
  });
}


router.post(
  '/import.xlsx',
  requireRole(...ADMIN_ROLES)(async (req, res, next) => {
    try {
      if (!req.body?.xlsxBase64) {
        return res.status(400).json({ error: 'Geen Excel-bestand ontvangen' });
      }
      const buf = Buffer.from(String(req.body.xlsxBase64).replace(/^data:.*base64,/, ''), 'base64');
      const objects = xlsxToObjects(buf);
      const rows = personRowsFromObjects(objects);
      if (!rows.length) return res.status(400).json({ error: 'Geen datarijen in het Excel-bestand' });
      await runPersonImport(req, res, next, rows);
    } catch (err) {
      next(err);
    }
  }),
);


router.post(
  '/import',
  requireRole(...ADMIN_ROLES)(async (req, res, next) => {
    try {
      const parsed = parsePersonCsv(req.body.csv || '');
      if (parsed.headerError) {
        return res.status(400).json({ error: parsed.headerError });
      }
      await runPersonImport(req, res, next, parsed.rows);
    } catch (err) {
      next(err);
    }
  }),
);

/** Bulk: uitnodigingslink (opnieuw) versturen naar geselecteerde personen met e-mail. */

export default router;
