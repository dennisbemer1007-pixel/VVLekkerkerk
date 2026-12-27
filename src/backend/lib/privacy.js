import prisma from './prisma.js';
import { resolvePhotoPath } from './uploads.js';
import { getClubSettings } from './season.js';
import { writeAudit } from './audit.js';
import fs from 'fs';
import path from 'path';

export const AVG_DECISION = {
  auditRetainMonths: 24,
  inactiveContactRetainMonths: 24,
  keepPlanningHistory: true,
  hostingNote: 'Productie: Render Starter (EU Frankfurt) met persistente schijf (DATA_DIR). Free is alleen demo.',
};

const PRIVACY_CLEANUP_INTERVAL_MS = 24 * 60 * 60 * 1000;
let lastPrivacyCleanupAt = 0;
let privacyCleanupInFlight = null;

function monthsAgo(months, now = new Date()) {
  const d = new Date(now);
  d.setMonth(d.getMonth() - months);
  return d;
}

function safeParseJsonArray(raw) {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function deletePhotoFile(photoUrl) {
  if (!photoUrl?.startsWith('/uploads/photos/')) return false;
  const filePath = resolvePhotoPath(path.basename(photoUrl));
  if (!filePath) return false;
  try {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

export async function cleanupPrivacy({ now = new Date(), writeSummaryAudit = true } = {}) {
  const settings = await getClubSettings();
  const auditBefore = monthsAgo(settings.auditRetainMonths || 24, now);
  const inactiveBefore = monthsAgo(settings.inactiveRetainMonths || 24, now);

  const audit = await prisma.auditLog.deleteMany({
    where: { createdAt: { lt: auditBefore } },
  });

  const inactive = await prisma.person.findMany({
    where: {
      active: false,
      AND: [
        {
          OR: [
            { email: { not: null } },
            { phone: { not: null } },
            { photoUrl: { not: null } },
            { passwordHash: { not: null } },
          ],
        },
        {
          OR: [
            { deactivatedAt: { lt: inactiveBefore } },
            { AND: [{ deactivatedAt: null }, { updatedAt: { lt: inactiveBefore } }] },
          ],
        },
      ],
    },
    select: { id: true, photoUrl: true },
  });

  for (const person of inactive) {
    deletePhotoFile(person.photoUrl);
    await prisma.person.update({
      where: { id: person.id },
      data: {
        email: null,
        phone: null,
        photoUrl: null,
        passwordHash: null,
        inviteToken: null,
        inviteExpiresAt: null,
        passwordResetToken: null,
        passwordResetExpiresAt: null,
        unavailableWeekdays: '[]',
        preferredSlots: '[]',
        refereeLevels: '[]',
      },
    });
    await prisma.session.deleteMany({ where: { personId: person.id } });
    await prisma.personAbsence.deleteMany({ where: { personId: person.id } });
    await prisma.notification.deleteMany({ where: { personId: person.id } });
    await prisma.calendarFeed.deleteMany({ where: { personId: person.id } });
  }

  const result = {
    auditDeleted: audit.count,
    contactsCleared: inactive.length,
    auditBefore,
    inactiveBefore,
  };

  if (writeSummaryAudit && (result.auditDeleted > 0 || result.contactsCleared > 0)) {
    await writeAudit({
      actorId: null,
      action: 'privacy.cleanup.auto',
      entity: 'ClubSettings',
      entityId: 1,
      detail: `${result.auditDeleted} auditlogs en ${result.contactsCleared} inactieve contacten opgeschoond`,
    });
  }

  return result;
}

/**
 * AVG-02: Dagelijkse, niet-overlappende runner voor de 24-maanden bewaartermijn.
 * Raakt nooit actieve accounts, inschrijvingen of diensten.
 */
export async function maybeRunPrivacyCleanup({ force = false, now = new Date() } = {}) {
  const nowMs = now.getTime();
  if (!force && nowMs - lastPrivacyCleanupAt < PRIVACY_CLEANUP_INTERVAL_MS) {
    return { skipped: true };
  }
  if (privacyCleanupInFlight) {
    return privacyCleanupInFlight;
  }
  lastPrivacyCleanupAt = nowMs;
  privacyCleanupInFlight = cleanupPrivacy({ now, writeSummaryAudit: true }).finally(() => {
    privacyCleanupInFlight = null;
  });
  return privacyCleanupInFlight;
}

export async function wipePersonContact(personId, { anonymize = false } = {}) {
  const person = await prisma.person.findUnique({
    where: { id: Number(personId) },
    select: { id: true, photoUrl: true, active: true },
  });
  if (!person) {
    const err = new Error('Persoon niet gevonden');
    err.status = 404;
    throw err;
  }
  if (person.active) {
    const err = new Error('Deactiveer het account eerst. Roosterhistorie blijft bewaard.');
    err.status = 400;
    throw err;
  }
  const photoDeleted = deletePhotoFile(person.photoUrl);
  const updateData = {
    email: null,
    phone: null,
    photoUrl: null,
    passwordHash: null,
    inviteToken: null,
    inviteExpiresAt: null,
    passwordResetToken: null,
    passwordResetExpiresAt: null,
    unavailableWeekdays: '[]',
    preferredSlots: '[]',
    refereeLevels: '[]',
  };
  if (anonymize) {
    updateData.name = `Verwijderd lid #${person.id}`;
  }
  await prisma.person.update({
    where: { id: person.id },
    data: updateData,
  });
  const [sessions, absences, notifications, calendarFeeds] = await Promise.all([
    prisma.session.deleteMany({ where: { personId: person.id } }),
    prisma.personAbsence.deleteMany({ where: { personId: person.id } }),
    prisma.notification.deleteMany({ where: { personId: person.id } }),
    prisma.calendarFeed.deleteMany({ where: { personId: person.id } }),
  ]);
  return {
    id: person.id,
    contactsCleared: 1,
    anonymized: Boolean(anonymize),
    photoDeleted,
    sessionsDeleted: sessions.count,
    absencesDeleted: absences.count,
    notificationsDeleted: notifications.count,
    calendarFeedsDeleted: calendarFeeds.count,
  };
}

export async function exportPersonData(personId) {
  const person = await prisma.person.findUnique({
    where: { id: Number(personId) },
    include: {
      team: true,
      guardian: { select: { id: true, name: true } },
      children: { include: { team: true }, orderBy: { name: 'asc' } },
      absences: { orderBy: { fromDate: 'desc' } },
      notifications: { orderBy: { createdAt: 'desc' } },
      calendarFeed: true,
      teamMemberships: { include: { team: true } },
      enrollments: { include: { service: true }, orderBy: { createdAt: 'desc' } },
    },
  });
  if (!person) return null;
  const swaps = await prisma.swapRequest.findMany({
    where: { OR: [{ requesterId: person.id }, { counterpartyId: person.id }] },
    orderBy: { createdAt: 'desc' },
  });
  return {
    exportedAt: new Date().toISOString(),
    person: {
      id: person.id,
      personNumber: person.personNumber,
      name: person.name,
      email: person.email,
      phone: person.phone,
      photoUrl: person.photoUrl ?? null,
      role: person.role,
      obligation: person.obligation,
      exempted: person.exempted,
      exemptedUntil: person.exemptedUntil ?? null,
      makeupDue: person.makeupDue,
      team: person.team?.name ?? null,
      guardian: person.guardian ? { id: person.guardian.id, name: person.guardian.name } : null,
      unavailableWeekdays: person.unavailableWeekdays,
      preferredSlots: person.preferredSlots,
      refereeLevels: safeParseJsonArray(person.refereeLevels),
      accountCreatedAt: person.accountCreatedAt ?? null,
      deactivatedAt: person.deactivatedAt ?? null,
      createdAt: person.createdAt,
    },
    children: (person.children || []).map((c) => ({
      id: c.id,
      name: c.name,
      personNumber: c.personNumber,
      team: c.team?.name ?? null,
      active: c.active,
    })),
    absences: (person.absences || []).map((a) => ({
      fromDate: a.fromDate,
      toDate: a.toDate,
      note: a.note || '',
      createdAt: a.createdAt,
    })),
    notifications: (person.notifications || []).map((n) => ({
      type: n.type,
      title: n.title,
      body: n.body,
      readAt: n.readAt ?? null,
      createdAt: n.createdAt,
    })),
    calendarFeed: {
      active: Boolean(person.calendarFeed),
      kind: person.calendarFeed?.kind ?? null,
      createdAt: person.calendarFeed?.createdAt ?? null,
      updatedAt: person.calendarFeed?.updatedAt ?? null,
    },
    memberships: person.teamMemberships.map((m) => ({
      team: m.team?.name,
      season: m.season,
      active: m.active,
    })),
    enrollments: person.enrollments.map((e) => ({
      date: e.service?.date,
      time: e.service?.time,
      type: e.service?.type,
      kind: e.kind,
      source: e.source,
      makeup: e.makeup,
      noShow: e.noShow,
      reason: e.reason,
    })),
    swaps: swaps.map((s) => ({
      id: s.id,
      status: s.status,
      createdAt: s.createdAt,
    })),
  };
}

function isoDateOrEmpty(value) {
  if (!value) return '';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10);
}

export function personExportSheets(data) {
  const person = data?.person || {};
  const refereeLevels = Array.isArray(person.refereeLevels) ? person.refereeLevels.join(', ') : '';
  return [
    {
      name: 'Gegevens',
      headers: ['Veld', 'Waarde'],
      rows: [
        ['Naam', person.name || ''],
        ['Persoonsnummer', person.personNumber || ''],
        ['E-mail', person.email || ''],
        ['Telefoon', person.phone || ''],
        ['Rol', person.role || ''],
        ['Team', person.team || ''],
        ['Verplichting', person.obligation || ''],
        ['Vrijgesteld', person.exempted ? 'ja' : 'nee'],
        ['Vrijgesteld t/m', isoDateOrEmpty(person.exemptedUntil)],
        ['Inhaaldiensten open', String(person.makeupDue ?? 0)],
        ['Foto opgeslagen', person.photoUrl ? 'ja' : 'nee'],
        ['Scheidsrechterniveaus', refereeLevels],
        ['Ouder/verzorger', person.guardian?.name || ''],
        ['Agendakoppeling actief', data?.calendarFeed?.active ? 'ja' : 'nee'],
        ['Geëxporteerd', data?.exportedAt || ''],
      ],
    },
    {
      name: 'Inschrijvingen',
      headers: ['Datum', 'Tijd', 'Type', 'Soort', 'Bron', 'Inhaal', 'No-show'],
      rows: (data?.enrollments || []).map((e) => [
        isoDateOrEmpty(e.date),
        e.time || '',
        e.type === 'KITCHEN' ? 'Keuken' : 'Bar',
        e.kind || '',
        e.source || '',
        e.makeup ? 'ja' : 'nee',
        e.noShow ? 'ja' : 'nee',
      ]),
    },
    {
      name: 'Teams',
      headers: ['Team', 'Seizoen', 'Actief'],
      rows: (data?.memberships || []).map((m) => [m.team || '', m.season || '', m.active ? 'ja' : 'nee']),
    },
    {
      name: 'Afwezigheden',
      headers: ['Van', 'Tot', 'Notitie'],
      rows: (data?.absences || []).map((a) => [
        isoDateOrEmpty(a.fromDate),
        isoDateOrEmpty(a.toDate),
        a.note || '',
      ]),
    },
    {
      name: 'Kinderen',
      headers: ['Naam', 'Persoonsnummer', 'Team', 'Actief'],
      rows: (data?.children || []).map((c) => [
        c.name || '',
        c.personNumber || '',
        c.team || '',
        c.active ? 'ja' : 'nee',
      ]),
    },
    {
      name: 'Meldingen',
      headers: ['Datum', 'Type', 'Titel', 'Bericht', 'Gelezen'],
      rows: (data?.notifications || []).map((n) => [
        isoDateOrEmpty(n.createdAt),
        n.type || '',
        n.title || '',
        n.body || '',
        n.readAt ? isoDateOrEmpty(n.readAt) : 'nee',
      ]),
    },
    {
      name: 'Ruilverzoeken',
      headers: ['ID', 'Status', 'Aangemaakt'],
      rows: (data?.swaps || []).map((s) => [
        String(s.id ?? ''),
        s.status || '',
        isoDateOrEmpty(s.createdAt),
      ]),
    },
  ];
}
