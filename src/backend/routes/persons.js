import fs from 'fs';
import path from 'path';
import { Router } from 'express';
import prisma from '../lib/prisma.js';
import { publicPerson, requireAuth, requireRole, hashPassword, createInviteToken, inviteExpiry, inviteLink, passwordValidationError } from '../lib/auth.js';
import { PHOTOS_DIR, photoUpload, publicPhotoPath, assertImageMagic } from '../lib/uploads.js';
import {
  normalizeObligation,
  serializeJsonArray,
  parseUnavailableWeekdays,
  parsePreferredSlots,
} from '../lib/obligation.js';
import { isAdminRole, ADMIN_ROLES, canonicalAccessRole, canAssignRole, canManageAdminTarget } from '../lib/roles.js';
import { contactUpdateFromBody, looksMaskedEmail, looksMaskedPhone } from '../lib/contactMask.js';
import { normalizeRole, resolvePublicAppUrl } from '../lib/appUrl.js';
import { canManagePersonAsTeamCoordinator, teamIdsForActor } from '../lib/authz.js';
import { nextPersonNumber, syncPrimaryTeamMembership } from '../lib/personNumber.js';
import { writeAudit } from '../lib/audit.js';
import { parsePersonCsv, PERSON_IMPORT_EXAMPLE, validatePersonRows, normalizeImportedTeamName, personRowsFromObjects } from '../lib/csvPersons.js';
import { isNamelessRosterPerson, normalizePersonName } from '../lib/personMatch.js';
import { trySendInviteEmail } from '../lib/mail.js';
import { deletePhotoFile, exportPersonData, wipePersonContact, personExportSheets } from '../lib/privacy.js';
import { workbookToXlsx } from '../lib/xlsxWrite.js';
import { personTemplateSheets, personExportRowsSheets } from '../lib/personsXlsx.js';
import { getClubSettings } from '../lib/season.js';
import { normalizeAbsenceRange } from '../lib/absences.js';
import { endOfDay, startOfDay } from '../lib/dates.js';
import { queryText } from '../lib/listFilters.js';
import { xlsxToObjects } from '../lib/xlsxWorkbook.js';
import { importPersonRows } from '../lib/personImport.js';

const router = Router();
const PHOTO_ROLES = [...ADMIN_ROLES, 'Teamcoördinator'];

function publicAbsence(absence) {
  return {
    id: absence.id,
    personId: absence.personId,
    fromDate: absence.fromDate,
    toDate: absence.toDate,
    note: absence.note || '',
  };
}

function preferenceFieldsFromBody(body) {
  const data = {};
  if (body.obligation !== undefined || body.mandatoryBar !== undefined) {
    data.obligation = normalizeObligation(body.obligation, body.mandatoryBar);
  }
  if (body.unavailableWeekdays !== undefined) {
    data.unavailableWeekdays = serializeJsonArray(
      parseUnavailableWeekdays(
        Array.isArray(body.unavailableWeekdays)
          ? JSON.stringify(body.unavailableWeekdays)
          : body.unavailableWeekdays,
      ).map(String),
    );
  }
  if (body.preferredSlots !== undefined) {
    data.preferredSlots = serializeJsonArray(
      parsePreferredSlots(
        Array.isArray(body.preferredSlots)
          ? JSON.stringify(body.preferredSlots)
          : body.preferredSlots,
      ),
    );
  }
  return data;
}

router.get(
  '/',
  requireAuth(async (req, res, next) => {
    try {
      const isAdmin = isAdminRole(req.person.role);
      const isTeamCo = req.person.role === 'Teamcoördinator';
      if (!isAdmin && !isTeamCo) {
        return res.status(403).json({ error: 'Geen toegang tot de personenlijst' });
      }
      const includeInactive = req.query.all === 'true' && isAdmin;
      const includeNameless = req.query.includeNameless === 'true' && isAdmin;
      const viewerIsAdmin = canonicalAccessRole(req.person.role) === 'Admin';
      const persons = await prisma.person.findMany({
        where: includeInactive ? undefined : { active: true },
        include: {
          team: true,
          guardian: true,
          ...(viewerIsAdmin
            ? { sessions: { select: { createdAt: true }, orderBy: { createdAt: 'desc' }, take: 1 } }
            : {}),
        },
        orderBy: { name: 'asc' },
      });
      let visible = includeNameless
        ? persons
        : persons.filter((p) => !isNamelessRosterPerson(p));
      const q = queryText(req.query);
      if (q) {
        visible = visible.filter(
          (p) =>
            String(p.name || '').toLowerCase().includes(q) ||
            (isAdmin && String(p.email || '').toLowerCase().includes(q)),
        );
      }
      if (req.query.from || req.query.to) {
        const date = {};
        if (req.query.from) date.gte = startOfDay(new Date(req.query.from));
        if (req.query.to) date.lte = endOfDay(new Date(req.query.to));
        const duties = await prisma.enrollment.findMany({
          where: { service: { date } },
          select: { personId: true },
        });
        const ids = new Set(duties.map((d) => d.personId));
        visible = visible.filter((p) => ids.has(p.id));
      }
      if (!isAdmin && isTeamCo) {
        const allowed = await teamIdsForActor(req.person);
        const memberships = allowed.size
          ? await prisma.personTeam.findMany({
              where: { active: true, teamId: { in: [...allowed] } },
              select: { personId: true },
            })
          : [];
        const memberIds = new Set(memberships.map((row) => row.personId));
        visible = visible.filter(
          (person) => memberIds.has(person.id) || (person.teamId && allowed.has(person.teamId)),
        );
      }
      res.json(visible.map((p) => publicPerson(p, { viewerRole: req.person.role })));
    } catch (err) {
      next(err);
    }
  }),
);

/** Eigen voorkeuren / beschikbaarheid */
router.put(
  '/me/preferences',
  requireAuth(async (req, res, next) => {
    try {
      const data = preferenceFieldsFromBody({
        unavailableWeekdays: req.body.unavailableWeekdays,
        preferredSlots: req.body.preferredSlots,
      });
      const person = await prisma.person.update({
        where: { id: req.person.id },
        data,
        include: { team: true },
      });
      res.json(publicPerson(person, { includeContact: true }));
    } catch (err) {
      next(err);
    }
  }),
);

/** Eigen afwezigheden (alleen lezen; wijzigen gaat via de barcommissie/admin) */
router.get(
  '/me/absences',
  requireAuth(async (req, res, next) => {
    try {
      const absences = await prisma.personAbsence.findMany({
        where: { personId: req.person.id },
        orderBy: { fromDate: 'asc' },
      });
      res.json(absences.map(publicAbsence));
    } catch (err) {
      next(err);
    }
  }),
);

/** Afwezigheden van een persoon (alleen barcommissie/admin) */
router.get(
  '/:id/absences',
  requireRole(...ADMIN_ROLES)(async (req, res, next) => {
    try {
      const personId = Number(req.params.id);
      const absences = await prisma.personAbsence.findMany({
        where: { personId },
        orderBy: { fromDate: 'asc' },
      });
      res.json(absences.map(publicAbsence));
    } catch (err) {
      next(err);
    }
  }),
);

/** Afwezigheidsperiode toevoegen (alleen barcommissie/admin) */
router.post(
  '/:id/absences',
  requireRole(...ADMIN_ROLES)(async (req, res, next) => {
    try {
      const personId = Number(req.params.id);
      const existing = await prisma.person.findUnique({ where: { id: personId } });
      if (!existing) return res.status(404).json({ error: 'Persoon niet gevonden' });

      const { fromDate, toDate } = normalizeAbsenceRange(req.body || {});
      const note = String(req.body?.note || '').trim().slice(0, 200);
      const absence = await prisma.personAbsence.create({
        data: { personId, fromDate, toDate, note },
      });
      await writeAudit({
        actorId: req.person.id,
        action: 'person.absence.create',
        entity: 'Person',
        entityId: personId,
        detail: `${existing.name}: afwezig ${fromDate.toISOString().slice(0, 10)} t/m ${toDate.toISOString().slice(0, 10)}`,
      });
      res.status(201).json(publicAbsence(absence));
    } catch (err) {
      next(err);
    }
  }),
);

/** Afwezigheidsperiode verwijderen (alleen barcommissie/admin) */
router.delete(
  '/:id/absences/:absenceId',
  requireRole(...ADMIN_ROLES)(async (req, res, next) => {
    try {
      const personId = Number(req.params.id);
      const absenceId = Number(req.params.absenceId);
      const existing = await prisma.personAbsence.findUnique({ where: { id: absenceId } });
      if (!existing || existing.personId !== personId) {
        return res.status(404).json({ error: 'Afwezigheid niet gevonden' });
      }
      await prisma.personAbsence.delete({ where: { id: absenceId } });
      await writeAudit({
        actorId: req.person.id,
        action: 'person.absence.delete',
        entity: 'Person',
        entityId: personId,
        detail: `afwezigheid verwijderd (${absenceId})`,
      });
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  }),
);

router.get(
  '/me/export',
  requireAuth(async (req, res, next) => {
    try {
      const data = await exportPersonData(req.person.id);
      await writeAudit({
        actorId: req.person.id,
        action: 'person.export',
        entity: 'Person',
        entityId: req.person.id,
        detail: 'AVG-export eigen gegevens',
      });
      res.json(data);
    } catch (err) {
      next(err);
    }
  }),
);

router.get(
  '/me/export.xlsx',
  requireAuth(async (req, res, next) => {
    try {
      const data = await exportPersonData(req.person.id);
      await writeAudit({
        actorId: req.person.id,
        action: 'person.export',
        entity: 'Person',
        entityId: req.person.id,
        detail: 'AVG-export eigen gegevens (Excel)',
      });
      const buf = workbookToXlsx(personExportSheets(data));
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
      res.setHeader('Content-Disposition', 'attachment; filename="vvl-mijn-gegevens.xlsx"');
      res.send(buf);
    } catch (err) {
      next(err);
    }
  }),
);

router.get(
  '/import-example',
  requireRole(...ADMIN_ROLES)(async (_req, res) => {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="voorbeeld-personen.csv"');
    res.send(`\uFEFF${PERSON_IMPORT_EXAMPLE}`);
  }),
);

/** Sjabloon downloaden: headers + toegestane waarden per keuzeveld, geen data. */
router.get(
  '/template.xlsx',
  requireRole(...ADMIN_ROLES)(async (_req, res, next) => {
    try {
      const teams = await prisma.team.findMany({ select: { name: true }, orderBy: { name: 'asc' } });
      const buf = workbookToXlsx(personTemplateSheets(teams));
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
      res.setHeader('Content-Disposition', 'attachment; filename="vvl-personen-sjabloon.xlsx"');
      res.send(buf);
    } catch (err) {
      next(err);
    }
  }),
);

/** Alle personen exporteren als xlsx (zelfde structuur als het sjabloon, dus her-importeerbaar). */
router.get(
  '/export.xlsx',
  requireRole(...ADMIN_ROLES)(async (req, res, next) => {
    try {
      const includeInactive = req.query.all === 'true';
      const [persons, teams] = await Promise.all([
        prisma.person.findMany({
          where: includeInactive ? undefined : { active: true },
          include: { team: true, guardian: true },
          orderBy: { name: 'asc' },
        }),
        prisma.team.findMany({ select: { name: true }, orderBy: { name: 'asc' } }),
      ]);
      const visible = persons.filter((p) => !isNamelessRosterPerson(p));
      const maskContact = canonicalAccessRole(req.person.role) === 'Admin';
      const buf = workbookToXlsx(personExportRowsSheets(visible, teams, { maskContact }));
      await writeAudit({
        actorId: req.person.id,
        action: 'person.export.xlsx',
        entity: 'Person',
        entityId: req.person.id,
        detail: `${visible.length} ${includeInactive ? 'alle' : 'actieve'} personen geëxporteerd`,
      });
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
      res.setHeader('Content-Disposition', 'attachment; filename="vvl-personen-export.xlsx"');
      res.send(buf);
    } catch (err) {
      next(err);
    }
  }),
);

router.get(
  '/me/children',
  requireAuth(async (req, res, next) => {
    try {
      const children = await prisma.person.findMany({
        where: { guardianId: req.person.id, active: true },
        orderBy: { name: 'asc' },
      });
      res.json(children.map((p) => publicPerson(p, { viewerRole: req.person.role })));
    } catch (err) {
      next(err);
    }
  }),
);

router.post(
  '/me/children',
  requireAuth(async (req, res, next) => {
    try {
      const name = String(req.body?.name || '').trim();
      if (name.length < 2) return res.status(400).json({ error: 'Vul de naam van het kind in.' });
      const child = await prisma.person.create({
        data: {
          name,
          personNumber: await nextPersonNumber(),
          email: null,
          role: 'Vrijwilliger',
          obligation: 'NONE',
          teamId: null,
          guardianId: req.person.id,
          active: true,
        },
      });
      await writeAudit({
        actorId: req.person.id,
        action: 'person.create_child',
        entity: 'Person',
        entityId: child.id,
        detail: child.name,
      });
      res.status(201).json(publicPerson(child, { viewerRole: req.person.role }));
    } catch (err) {
      next(err);
    }
  }),
);

router.delete(
  '/me/children/:id',
  requireAuth(async (req, res, next) => {
    try {
      const child = await prisma.person.findUnique({ where: { id: Number(req.params.id) } });
      if (!child || child.guardianId !== req.person.id) {
        return res.status(404).json({ error: 'Kind niet gevonden' });
      }
      if (child.email || child.passwordHash) {
        return res.status(400).json({ error: 'Dit account verwijder je niet hier' });
      }
      await prisma.person.delete({ where: { id: child.id } });
      await writeAudit({
        actorId: req.person.id,
        action: 'person.delete_child',
        entity: 'Person',
        entityId: child.id,
        detail: child.name,
      });
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  }),
);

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
router.post(
  '/bulk-invite',
  requireRole(...ADMIN_ROLES)(async (req, res, next) => {
    try {
      const ids = Array.isArray(req.body.personIds)
        ? [...new Set(req.body.personIds.map(Number).filter(Boolean))]
        : [];
      if (!ids.length) {
        return res.status(400).json({ error: 'Geen personen geselecteerd' });
      }
      let appUrl = '';
      try {
        appUrl = resolvePublicAppUrl();
      } catch (err) {
        return next(err);
      }

      const persons = await prisma.person.findMany({ where: { id: { in: ids } } });
      const sent = [];
      const failed = [];
      const skippedNoEmail = [];

      for (const person of persons) {
        if (!person.email) {
          skippedNoEmail.push(person.name);
          continue;
        }
        if (person.passwordHash) {
          failed.push({ name: person.name, reason: 'Heeft al een account' });
          continue;
        }
        const token = createInviteToken();
        await prisma.person.update({
          where: { id: person.id },
          data: { inviteToken: token, inviteExpiresAt: inviteExpiry() },
        });
        const link = inviteLink(token, appUrl);
        const mail = await trySendInviteEmail({ email: person.email, name: person.name, link });
        if (mail.sent) sent.push(person.name);
        else failed.push({ name: person.name, reason: mail.reason || 'Mail mislukt' });
      }

      await writeAudit({
        actorId: req.person.id,
        action: 'person.bulk_invite',
        entity: 'Person',
        detail: `${sent.length} verstuurd, ${skippedNoEmail.length} zonder e-mail, ${failed.length} mislukt`,
      });

      res.json({ sent, failed, skippedNoEmail });
    } catch (err) {
      next(err);
    }
  }),
);

router.post(
  '/',
  requireRole(...ADMIN_ROLES)(async (req, res, next) => {
    try {
      const { name, phone, role, teamId, email, exempted, guardianId } = req.body;
      if (!name?.trim()) {
        return res.status(400).json({ error: 'Naam is verplicht' });
      }
      const cleanGuardianId = guardianId ? Number(guardianId) : null;
      const cleanEmail = email?.trim().toLowerCase() || null;
      if (looksMaskedEmail(cleanEmail) || looksMaskedPhone(phone)) {
        return res.status(400).json({ error: 'Vul een echt e-mailadres en telefoonnummer in, geen sterretjes.' });
      }
      if (!cleanEmail && !cleanGuardianId) {
        return res.status(400).json({ error: 'Vul een e-mailadres in, of kies "Hoort bij"' });
      }
      if (cleanGuardianId) {
        const guardian = await prisma.person.findUnique({ where: { id: cleanGuardianId } });
        if (!guardian) {
          return res.status(400).json({ error: '"Hoort bij"-persoon niet gevonden' });
        }
      }
      const chosenRole = normalizeRole(role, 'Vrijwilliger');
      if (!canAssignRole(req.person.role, chosenRole)) {
        return res.status(403).json({ error: 'Alleen een Admin mag de rol Admin toekennen' });
      }
      const personNumber = await nextPersonNumber();
      const person = await prisma.person.create({
        data: {
          name: name.trim(),
          personNumber,
          email: cleanEmail,
          phone: phone?.trim() || null,
          role: chosenRole,
          teamId: teamId ? Number(teamId) : null,
          exempted: Boolean(exempted),
          exemptedUntil: Boolean(exempted) && req.body.exemptedUntil ? new Date(req.body.exemptedUntil) : null,
          guardianId: cleanGuardianId,
          ...preferenceFieldsFromBody(req.body),
        },
      });
      if (person.teamId) await syncPrimaryTeamMembership(person.id, person.teamId);
      await writeAudit({
        actorId: req.person.id,
        action: 'person.create',
        entity: 'Person',
        entityId: person.id,
        detail: person.name,
      });
      const withGuardian = await prisma.person.findUnique({
        where: { id: person.id },
        include: { team: true, guardian: true },
      });
      res.status(201).json(publicPerson(withGuardian, { viewerRole: req.person.role }));
    } catch (err) {
      next(err);
    }
  }),
);

router.post(
  '/:id/children',
  requireRole(...ADMIN_ROLES)(async (req, res, next) => {
    try {
      const guardianId = Number(req.params.id);
      const guardian = await prisma.person.findUnique({ where: { id: guardianId } });
      if (!guardian) return res.status(404).json({ error: 'Persoon niet gevonden' });
      const name = String(req.body?.name || '').trim();
      if (name.length < 2) return res.status(400).json({ error: 'Vul de naam van het kind in.' });
      const wanted = normalizePersonName(name);
      const existingPeople = await prisma.person.findMany({
        where: { active: true },
        select: { id: true, name: true, guardianId: true },
      });
      const matches = existingPeople.filter(
        (p) => p.id !== guardianId && normalizePersonName(p.name) === wanted,
      );
      if (matches.length > 1) {
        return res.status(409).json({
          error: 'Er zijn meerdere personen met deze naam. Kies de bestaande persoon in de lijst.',
        });
      }
      if (matches.length === 1) {
        const existing = matches[0];
        const updated = await prisma.person.update({
          where: { id: existing.id },
          data: { guardianId },
        });
        await writeAudit({
          actorId: req.person.id,
          action: 'person.link_child',
          entity: 'Person',
          entityId: existing.id,
          detail: `${updated.name} kind van ${guardian.name}`,
        });
        return res.json({
          ...publicPerson(updated, { viewerRole: req.person.role }),
          linked: true,
        });
      }
      const child = await prisma.person.create({
        data: {
          name,
          personNumber: await nextPersonNumber(),
          email: null,
          role: 'Vrijwilliger',
          obligation: 'NONE',
          teamId: null,
          guardianId,
          active: true,
        },
      });
      await writeAudit({
        actorId: req.person.id,
        action: 'person.create_child',
        entity: 'Person',
        entityId: child.id,
        detail: `${child.name} kind van ${guardian.name}`,
      });
      res.status(201).json(publicPerson(child, { viewerRole: req.person.role }));
    } catch (err) {
      next(err);
    }
  }),
);

router.delete(
  '/:id/children/:childId',
  requireRole(...ADMIN_ROLES)(async (req, res, next) => {
    try {
      const guardianId = Number(req.params.id);
      const childId = Number(req.params.childId);
      const child = await prisma.person.findUnique({ where: { id: childId } });
      if (!child || child.guardianId !== guardianId) {
        return res.status(404).json({ error: 'Kind niet gevonden bij deze persoon' });
      }
      await prisma.person.update({ where: { id: childId }, data: { guardianId: null } });
      await writeAudit({
        actorId: req.person.id,
        action: 'person.unlink_child',
        entity: 'Person',
        entityId: childId,
        detail: child.name,
      });
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  }),
);

router.put(
  '/:id',
  requireAuth(async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      const isSelf = req.person.id === id;
      const isAdmin = isAdminRole(req.person.role);

      if (!isSelf && !isAdmin) {
        return res.status(403).json({ error: 'Geen toegang' });
      }

      if (isSelf && !isAdmin) {
        const person = await prisma.person.update({
          where: { id },
          data: preferenceFieldsFromBody({
            unavailableWeekdays: req.body.unavailableWeekdays,
            preferredSlots: req.body.preferredSlots,
          }),
          include: { team: true },
        });
        return res.json(publicPerson(person, { includeContact: true }));
      }

      const { name, phone, role, active, teamId, email, exempted, guardianId } = req.body;

      const existing = await prisma.person.findUnique({ where: { id } });
      if (!existing) return res.status(404).json({ error: 'Persoon niet gevonden' });
      const nextRole = role !== undefined ? normalizeRole(role, 'Vrijwilliger') : undefined;
      if (nextRole !== undefined && !canAssignRole(req.person.role, nextRole)) {
        return res.status(403).json({ error: 'Alleen een Admin mag de rol Admin toekennen' });
      }
      if (!canManageAdminTarget(req.person.role, existing.role)) {
        if ((nextRole !== undefined && canonicalAccessRole(nextRole) !== 'Admin') || active === false) {
          return res.status(403).json({ error: 'Alleen een Admin mag een Admin-account wijzigen of deactiveren' });
        }
      }
      const contactPatch = contactUpdateFromBody({ email, phone }, existing);

      let cleanGuardianId;
      if (guardianId !== undefined) {
        cleanGuardianId = guardianId ? Number(guardianId) : null;
        if (cleanGuardianId === id) {
          return res.status(400).json({ error: 'Iemand kan niet aan zichzelf "hoort bij" gekoppeld worden' });
        }
        if (cleanGuardianId) {
          const guardian = await prisma.person.findUnique({ where: { id: cleanGuardianId } });
          if (!guardian) {
            return res.status(400).json({ error: '"Hoort bij"-persoon niet gevonden' });
          }
        }
      }

      if (contactPatch.email !== undefined) {
        const willHaveGuardian = cleanGuardianId !== undefined ? cleanGuardianId : existing.guardianId;
        if (!contactPatch.email && !willHaveGuardian) {
          return res.status(400).json({ error: 'Vul een e-mailadres in, of kies "Hoort bij"' });
        }
      }

      const data = {
        ...(name !== undefined && { name: name.trim() }),
        ...contactPatch,
        ...(role !== undefined && { role: normalizeRole(role, 'Vrijwilliger') }),
        ...(exempted !== undefined && { exempted: Boolean(exempted) }),
        ...(exempted !== undefined && {
          exemptedUntil: Boolean(exempted) && req.body.exemptedUntil ? new Date(req.body.exemptedUntil) : null,
        }),
        ...(teamId !== undefined && { teamId: teamId ? Number(teamId) : null }),
        ...(guardianId !== undefined && { guardianId: cleanGuardianId }),
        ...preferenceFieldsFromBody(req.body),
      };
      if (active !== undefined) {
        const nextActive = Boolean(active);
        data.active = nextActive;
        data.deactivatedAt = nextActive ? null : new Date();
        if (!nextActive) {
          await prisma.session.deleteMany({ where: { personId: id } });
        }
      }
      const person = await prisma.person.update({
        where: { id },
        data,
        include: { team: true, guardian: true },
      });
      if (teamId) await syncPrimaryTeamMembership(person.id, Number(teamId));
      await writeAudit({
        actorId: req.person.id,
        action: 'person.update',
        entity: 'Person',
        entityId: person.id,
        detail: person.name,
      });
      res.json(publicPerson(person, { viewerRole: req.person.role }));
    } catch (err) {
      next(err);
    }
  }),
);

/** Persoon definitief verwijderen. Alleen mogelijk zonder rooster-historie (anders eerst deactiveren). */
router.delete(
  '/:id',
  requireRole(...ADMIN_ROLES)(async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      const existing = await prisma.person.findUnique({
        where: { id },
        include: {
          _count: {
            select: { enrollments: true, children: true, coordinates: true },
          },
        },
      });
      if (!existing) return res.status(404).json({ error: 'Persoon niet gevonden' });
      if (existing._count.enrollments > 0) {
        return res.status(400).json({
          error: 'Deze persoon heeft rooster-historie en kan niet verwijderd worden. Deactiveer in plaats daarvan.',
        });
      }
      if (existing._count.children > 0) {
        return res.status(400).json({
          error: 'Deze persoon heeft nog personen die aan hen "hoort bij". Koppel die eerst los.',
        });
      }
      if (existing._count.coordinates > 0) {
        return res.status(400).json({
          error: 'Deze persoon is teamcoördinator van een team. Wijzig dat eerst.',
        });
      }
      deletePhotoFile(existing.photoUrl);
      await Promise.all([
        prisma.session.deleteMany({ where: { personId: id } }),
        prisma.personAbsence.deleteMany({ where: { personId: id } }),
        prisma.notification.deleteMany({ where: { personId: id } }),
        prisma.calendarFeed.deleteMany({ where: { personId: id } }),
      ]);
      await prisma.person.delete({ where: { id } });
      await writeAudit({
        actorId: req.person.id,
        action: 'person.delete',
        entity: 'Person',
        entityId: id,
        detail: `Persoon #${id} verwijderd`,
      });
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  }),
);

router.post(
  '/:id/erase-contact',
  requireRole(...ADMIN_ROLES)(async (req, res, next) => {
    try {
      const anonymize = Boolean(req.body?.anonymize);
      const result = await wipePersonContact(req.params.id, { anonymize });
      await writeAudit({
        actorId: req.person.id,
        action: 'person.erase-contact',
        entity: 'Person',
        entityId: result.id,
        detail: anonymize
          ? `Persoon #${result.id}: contact gewist en geanonimiseerd (AVG)`
          : `Persoon #${result.id}: contact gewist (AVG)`,
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  }),
);

/** Pasfoto uploaden (jpg/png/webp, max 3 MB) */
router.post(
  '/:id/photo',
  requireRole(...PHOTO_ROLES)((req, res, next) => {
    photoUpload.single('photo')(req, res, async (err) => {
      if (err) {
        return res.status(400).json({ error: err.message || 'Upload mislukt' });
      }
      try {
        if (!req.file) {
          return res.status(400).json({ error: 'Geen foto gekozen' });
        }

        const id = Number(req.params.id);
        const existing = await prisma.person.findUnique({ where: { id } });
        if (!existing) {
          fs.unlinkSync(req.file.path);
          return res.status(404).json({ error: 'Persoon niet gevonden' });
        }
        if (!(await canManagePersonAsTeamCoordinator(req.person, existing))) {
          fs.unlinkSync(req.file.path);
          return res.status(403).json({ error: 'Geen toegang tot deze persoon' });
        }

        try {
          assertImageMagic(req.file.path);
        } catch (magicErr) {
          fs.unlinkSync(req.file.path);
          return res.status(400).json({ error: magicErr.message });
        }

        // Oude foto verwijderen
        if (existing.photoUrl?.startsWith('/uploads/photos/')) {
          const oldName = path.basename(existing.photoUrl);
          const oldPath = path.join(PHOTOS_DIR, oldName);
          if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
        }

        const photoUrl = publicPhotoPath(req.file.filename);
        const person = await prisma.person.update({
          where: { id },
          data: { photoUrl },
          include: { team: true },
        });
        res.json(publicPerson(person, { viewerRole: req.person.role }));
      } catch (e) {
        next(e);
      }
    });
  }),
);

router.delete(
  '/:id/photo',
  requireRole(...PHOTO_ROLES)(async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      const existing = await prisma.person.findUnique({ where: { id } });
      if (!existing) return res.status(404).json({ error: 'Persoon niet gevonden' });
      if (!(await canManagePersonAsTeamCoordinator(req.person, existing))) {
        return res.status(403).json({ error: 'Geen toegang tot deze persoon' });
      }

      if (existing.photoUrl?.startsWith('/uploads/photos/')) {
        const oldName = path.basename(existing.photoUrl);
        const oldPath = path.join(PHOTOS_DIR, oldName);
        if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
      }

      const person = await prisma.person.update({
        where: { id },
        data: { photoUrl: null },
        include: { team: true },
      });
      res.json(publicPerson(person, { viewerRole: req.person.role }));
    } catch (err) {
      next(err);
    }
  }),
);

/** Beheer: wachtwoord van gebruiker instellen */
router.put(
  '/:id/password',
  requireRole(...ADMIN_ROLES)(async (req, res, next) => {
    try {
      const { password } = req.body;
      const pwErr = passwordValidationError(password);
      if (pwErr) {
        return res.status(400).json({ error: pwErr });
      }
      const id = Number(req.params.id);
      const existing = await prisma.person.findUnique({ where: { id } });
      if (!existing) return res.status(404).json({ error: 'Persoon niet gevonden' });
      if (!canManageAdminTarget(req.person.role, existing.role)) {
        return res.status(403).json({ error: 'Alleen een Admin mag het wachtwoord van een Admin wijzigen' });
      }

      const person = await prisma.person.update({
        where: { id },
        data: {
          passwordHash: await hashPassword(password),
          accountCreatedAt: existing.accountCreatedAt ?? new Date(),
          inviteToken: null,
          inviteExpiresAt: null,
          passwordResetToken: null,
          passwordResetExpiresAt: null,
        },
        include: { team: true },
      });

      const header = req.headers.authorization || '';
      const currentToken = header.startsWith('Bearer ') ? header.slice(7) : null;
      const keepThisSession = req.person.id === id && Boolean(currentToken);
      await prisma.session.deleteMany({
        where: {
          personId: id,
          ...(keepThisSession ? { token: { not: currentToken } } : {}),
        },
      });

      await writeAudit({
        actorId: req.person.id,
        action: 'person.password.set',
        entity: 'Person',
        entityId: id,
        detail: keepThisSession ? 'eigen wachtwoord' : 'wachtwoord door beheer ingesteld',
      });

      res.json({
        person: publicPerson(person, { viewerRole: req.person.role }),
        message: keepThisSession
          ? 'Wachtwoord bijgewerkt. Je blijft op dit apparaat ingelogd.'
          : 'Wachtwoord bijgewerkt',
      });
    } catch (err) {
      next(err);
    }
  }),
);

export default router;
