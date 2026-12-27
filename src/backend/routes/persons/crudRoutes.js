import { Router } from 'express';
import prisma from '../../lib/prisma.js';
import { publicPerson, requireAuth, requireRole } from '../../lib/auth.js';
import { isAdminRole, ADMIN_ROLES, canonicalAccessRole, canAssignRole, canManageAdminTarget } from '../../lib/roles.js';
import { contactUpdateFromBody, looksMaskedEmail, looksMaskedPhone } from '../../lib/contactMask.js';
import { normalizeRole } from '../../lib/appUrl.js';
import { teamIdsForActor } from '../../lib/authz.js';
import { nextPersonNumber, syncPrimaryTeamMembership } from '../../lib/personNumber.js';
import { writeAudit } from '../../lib/audit.js';
import { isNamelessRosterPerson } from '../../lib/personMatch.js';
import { deletePhotoFile } from '../../lib/privacy.js';
import { endOfDay, startOfDay } from '../../lib/dates.js';
import { queryText } from '../../lib/listFilters.js';
import { preferenceFieldsFromBody } from './helpers.js';

const router = Router();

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


export default router;
