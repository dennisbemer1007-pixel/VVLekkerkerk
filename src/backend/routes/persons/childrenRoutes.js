import { Router } from 'express';
import prisma from '../../lib/prisma.js';
import { publicPerson, requireAuth, requireRole } from '../../lib/auth.js';
import { ADMIN_ROLES } from '../../lib/roles.js';
import { nextPersonNumber } from '../../lib/personNumber.js';
import { writeAudit } from '../../lib/audit.js';
import { normalizePersonName } from '../../lib/personMatch.js';

const router = Router();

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


export default router;
