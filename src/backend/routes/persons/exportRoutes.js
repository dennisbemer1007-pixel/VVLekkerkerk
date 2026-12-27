import { Router } from 'express';
import prisma from '../../lib/prisma.js';
import { requireAuth, requireRole } from '../../lib/auth.js';
import { ADMIN_ROLES, canonicalAccessRole } from '../../lib/roles.js';
import { writeAudit } from '../../lib/audit.js';
import { PERSON_IMPORT_EXAMPLE } from '../../lib/csvPersons.js';
import { isNamelessRosterPerson } from '../../lib/personMatch.js';
import { exportPersonData, personExportSheets } from '../../lib/privacy.js';
import { workbookToXlsx } from '../../lib/xlsxWrite.js';
import { personTemplateSheets, personExportRowsSheets } from '../../lib/personsXlsx.js';

const router = Router();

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


export default router;
