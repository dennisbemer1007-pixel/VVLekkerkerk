import { Router } from 'express';
import prisma from '../../lib/prisma.js';
import { publicPerson, requireAuth, requireRole, hashPassword, hashToken, createInviteToken, inviteExpiry, inviteLink, passwordValidationError } from '../../lib/auth.js';
import { ADMIN_ROLES, canManageAdminTarget } from '../../lib/roles.js';
import { resolvePublicAppUrl } from '../../lib/appUrl.js';
import { writeAudit } from '../../lib/audit.js';
import { trySendInviteEmail } from '../../lib/mail.js';
import { wipePersonContact } from '../../lib/privacy.js';
import { preferenceFieldsFromBody } from './helpers.js';

const router = Router();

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
          data: { inviteToken: hashToken(token), inviteExpiresAt: inviteExpiry() },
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

      const keepThisSession = req.person.id === id && Boolean(req.sessionId);
      await prisma.session.deleteMany({
        where: {
          personId: id,
          ...(keepThisSession ? { id: { not: req.sessionId } } : {}),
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
