import { Router } from 'express';
import prisma from '../lib/prisma.js';
import { requireRole, getPersonFromRequest } from '../lib/auth.js';
import { ADMIN_ROLES, isAdminRole } from '../lib/roles.js';
import { objectsToMatchRows, parseCsv, validateMatchRows } from '../lib/csvMatches.js';
import { parseMatchDateInput, canManagePersonAsTeamCoordinator } from '../lib/authz.js';
import { combineDateAndTime } from '../lib/time.js';
import { xlsxToObjects } from '../lib/xlsxWorkbook.js';
import { trySyncPlanningFromMatches } from '../lib/proposePlanning.js';
import { getActiveRound } from '../lib/planningRounds.js';
import { toIsoDate } from '../lib/dates.js';
import { persistValidMatchRows } from '../lib/importMatches.js';
import { workbookToXlsx } from '../lib/xlsxWrite.js';
import { matchTemplateSheets } from '../lib/matchesXlsx.js';
import { dateInQuery, queryText } from '../lib/listFilters.js';
import { syncRefereeSlots } from '../lib/referees.js';

const router = Router();
const admin = (...args) => requireRole(...ADMIN_ROLES)(...args);

function storedDate(dateStr, timeStr) {
  const parsed = parseMatchDateInput(dateStr);
  if (!parsed) return null;
  if (timeStr) return combineDateAndTime(parsed, timeStr);
  return parsed;
}

router.get(
  '/',
  async (req, res, next) => {
    try {
      const person = await getPersonFromRequest(req);
      if (!person) {
        return res.status(401).json({ error: 'Je bent niet ingelogd' });
      }
      let matches = await prisma.match.findMany({
        include: { team: true },
        orderBy: [{ date: 'asc' }, { id: 'asc' }],
      });
      const q = queryText(req.query);
      let teamIdsForPerson = null;
      if (req.query.personId) {
        const targetId = Number(req.query.personId);
        const who = await prisma.person.findUnique({
          where: { id: targetId },
          include: { teamMemberships: { where: { active: true } } },
        });
        if (!isAdminRole(person.role) && targetId !== person.id) {
          const isOwnChild = who?.guardianId === person.id;
          const isOwnTeamMember = who ? await canManagePersonAsTeamCoordinator(person, who) : false;
          if (!isOwnChild && !isOwnTeamMember) {
            return res.status(403).json({ error: 'Geen toegang tot wedstrijden van deze persoon' });
          }
        }
        teamIdsForPerson = new Set(
          [who?.teamId, ...(who?.teamMemberships || []).map((m) => m.teamId)].filter(Boolean),
        );
      }
      let nameTeamIds = null;
      if (q) {
        const people = await prisma.person.findMany({
          select: { name: true, teamId: true },
        });
        nameTeamIds = new Set(
          people
            .filter((p) => p.teamId && String(p.name || '').toLowerCase().includes(q))
            .map((p) => p.teamId),
        );
      }
      matches = matches.filter((m) => {
        if ((req.query.from || req.query.to) && !dateInQuery(m.date, req.query)) return false;
        if (teamIdsForPerson && !teamIdsForPerson.has(m.teamId)) return false;
        if (q) {
          const hay = `${m.opponent || ''} ${m.team?.name || ''}`.toLowerCase();
          if (!hay.includes(q) && !nameTeamIds?.has(m.teamId)) return false;
        }
        return true;
      });
      res.json(matches);
    } catch (err) {
      next(err);
    }
  },
);

/** Sjabloon downloaden: alleen de KNVB-kolomkoppen, geen data. */
router.get(
  '/template.xlsx',
  admin(async (_req, res, next) => {
    try {
      const buf = workbookToXlsx(matchTemplateSheets());
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
      res.setHeader('Content-Disposition', 'attachment; filename="vvl-wedstrijden-sjabloon.xlsx"');
      res.send(buf);
    } catch (err) {
      next(err);
    }
  }),
);

router.post(
  '/',
  admin(async (req, res, next) => {
    try {
      const { date, time, home, opponent, note, teamId, matchNumber, matchType, playLevel } =
        req.body;
      if (!date) return res.status(400).json({ error: 'Datum is verplicht' });
      const parsed = storedDate(date, time);
      if (!parsed) return res.status(400).json({ error: 'Ongeldige datum' });
      const match = await prisma.match.create({
        data: {
          date: parsed,
          time: time?.trim() || null,
          home: home !== false,
          opponent: opponent?.trim() || null,
          note: note?.trim() || null,
          matchNumber: matchNumber?.toString().trim() || null,
          matchType: matchType?.trim() || null,
          playLevel: playLevel?.trim() || null,
          teamId: teamId ? Number(teamId) : null,
        },
        include: { team: true },
      });
      const planning = home !== false ? await trySyncPlanningFromMatches() : { created: 0 };
      await syncRefereeSlots().catch((err) => console.error('[scheids]', err.message));
      res.status(201).json({ ...match, planningCreated: planning.created });
    } catch (err) {
      next(err);
    }
  }),
);

router.put(
  '/:id',
  admin(async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      const existing = await prisma.match.findUnique({ where: { id } });
      if (!existing) return res.status(404).json({ error: 'Wedstrijd niet gevonden' });
      const day = new Date(existing.date);
      day.setHours(0, 0, 0, 0);
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      if (day < today) {
        return res.status(400).json({ error: 'Wedstrijden in het verleden kun je niet meer bewerken.' });
      }
      const { date, time, home, opponent, note, teamId, matchNumber, matchType, playLevel } =
        req.body;
      if (!date) return res.status(400).json({ error: 'Datum is verplicht' });
      const parsed = storedDate(date, time);
      if (!parsed) return res.status(400).json({ error: 'Ongeldige datum' });
      const nextDay = new Date(parsed);
      nextDay.setHours(0, 0, 0, 0);
      if (nextDay < today) {
        return res.status(400).json({ error: 'Zet geen wedstrijd in het verleden.' });
      }
      const match = await prisma.match.update({
        where: { id },
        data: {
          date: parsed,
          time: time?.trim() || null,
          home: home !== false,
          opponent: opponent?.trim() || null,
          note: note?.trim() || null,
          matchNumber: matchNumber?.toString().trim() || null,
          matchType: matchType?.trim() || null,
          playLevel: playLevel?.trim() || null,
          teamId: teamId ? Number(teamId) : null,
        },
        include: { team: true },
      });
      const planning = home !== false ? await trySyncPlanningFromMatches() : { created: 0 };
      await syncRefereeSlots().catch((err) => console.error('[scheids]', err.message));
      res.json({ ...match, planningCreated: planning.created });
    } catch (err) {
      next(err);
    }
  }),
);

function resolveRows(body) {
  if (body?.xlsxBase64) {
    try {
      const buf = Buffer.from(String(body.xlsxBase64).replace(/^data:.*base64,/, ''), 'base64');
      if (buf.length < 4 || buf.slice(0, 2).toString() !== 'PK') {
        return validateMatchRows([], { headerError: 'Ongeldig Excel-bestand' });
      }
      const objects = xlsxToObjects(buf);
      const parsed = objectsToMatchRows(objects, 'knvb');
      return validateMatchRows(parsed.rows, {
        headerError: parsed.headerError,
        format: parsed.format,
      });
    } catch (e) {
      return validateMatchRows([], {
        headerError: e.message || 'Kon het Excel-bestand niet lezen',
      });
    }
  }

  if (Array.isArray(body?.matches) && body.matches.length) {
    const parsed = objectsToMatchRows(body.matches);
    return validateMatchRows(parsed.rows, {
      headerError: parsed.headerError,
      format: parsed.format,
    });
  }

  if (body?.csv != null && String(body.csv).trim() !== '') {
    const parsed = parseCsv(body.csv);
    return validateMatchRows(parsed.rows, {
      headerError: parsed.headerError,
      format: parsed.format,
    });
  }

  return validateMatchRows([]);
}

async function persistValidRows(validRows) {
  return persistValidMatchRows(prisma, validRows);
}

function validationPayload(result) {
  return {
    ok: result.ok,
    format: result.format || 'legacy',
    validCount: result.rows.length,
    invalidCount: result.invalidRows.length,
    rowCount: result.rows.length,
    errors: result.errors,
    invalidRows: result.invalidRows,
    preview: result.rows,
    headerError: result.headerError || null,
  };
}

/** Alleen valideren — geen database */
router.post(
  '/import/validate',
  admin(async (req, res, next) => {
    try {
      const result = resolveRows(req.body);
      res.json(validationPayload(result));
    } catch (err) {
      next(err);
    }
  }),
);

/**
 * Importeer uitsluitend geldige rijen.
 * Ongeldige rijen worden nooit opgeslagen (geen force).
 */
router.post(
  '/import',
  admin(async (req, res, next) => {
    try {
      const result = resolveRows(req.body);

      if (result.headerError && result.rows.length === 0) {
        return res.status(400).json({
          error: result.headerError,
          errors: result.errors,
          invalidRows: [],
          created: 0,
          format: result.format,
        });
      }

      if (result.rows.length === 0) {
        return res.status(400).json({
          error: 'Geen geldige wedstrijden om te importeren. Corrigeer de foute rijen in het grid.',
          errors: result.errors,
          invalidRows: result.invalidRows,
          created: 0,
          format: result.format,
        });
      }

      const { created, persistErrors, skippedDuplicates, updatedExisting, teamsRecognized, unknownTeams, createdTeams } =
        await persistValidRows(result.rows);
      // Expliciete periode: ook bij een conceptplanning teamplekken bijwerken (niet wachten op publicatie).
      const round = await getActiveRound(prisma);
      const planning = round?.fromDate && round?.toDate
        ? await trySyncPlanningFromMatches({ from: toIsoDate(round.fromDate), to: toIsoDate(round.toDate) })
        : await trySyncPlanningFromMatches();
      await syncRefereeSlots().catch((err) => console.error('[scheids]', err.message));

      if (created.length === 0 && skippedDuplicates === 0 && !(updatedExisting || []).length) {
        return res.status(400).json({
          error: 'Opslaan mislukt voor alle rijen.',
          errors: persistErrors,
          invalidRows: result.invalidRows,
          created: 0,
          format: result.format,
        });
      }

      const summary = {
        created: created.length,
        skippedDuplicates,
        updatedExisting: (updatedExisting || []).length,
        updatedMatches: (updatedExisting || []).map((m) => ({
          id: m.id,
          date: m.date,
          time: m.time,
          team: m.team?.name || null,
          opponent: m.opponent,
          matchNumber: m.matchNumber,
        })),
        matches: created,
        skipped: result.invalidRows.length,
        invalidRows: result.invalidRows,
        errors: [...result.errors, ...persistErrors],
        format: result.format,
        teamsRecognized: teamsRecognized.length,
        teamsRecognizedNames: teamsRecognized,
        unknownTeams,
        unknownTeamCount: unknownTeams.length,
        createdTeams,
        createdTeamCount: createdTeams.length,
        planningCreated: planning.created ?? 0,
        planningRemoved: planning.removed ?? 0,
        teamDutiesCreated: planning.teamDuties ?? 0,
      };

      if (created.length === 0) {
        return res.status(200).json(summary);
      }

      res.status(201).json(summary);
    } catch (err) {
      next(err);
    }
  }),
);

router.delete(
  '/:id',
  admin(async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      await prisma.service.updateMany({ where: { matchId: id }, data: { matchId: null } });
      await prisma.match.delete({ where: { id } });
      await trySyncPlanningFromMatches();
      res.status(204).end();
    } catch (err) {
      next(err);
    }
  }),
);

export default router;
