import { Router } from 'express';
import fs from 'fs';
import path from 'path';
import prisma from '../../lib/prisma.js';
import { publicPerson, requireRole } from '../../lib/auth.js';
import { PHOTOS_DIR, photoUpload, publicPhotoPath, assertImageMagic } from '../../lib/uploads.js';
import { ADMIN_ROLES } from '../../lib/roles.js';
import { canManagePersonAsTeamCoordinator } from '../../lib/authz.js';

const router = Router();
const PHOTO_ROLES = [...ADMIN_ROLES, 'Teamcoördinator'];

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

export default router;
