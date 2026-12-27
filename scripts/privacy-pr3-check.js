/**
 * Regressietests voor PR 3 (AVG & Privacy: AVG-01, AVG-02, AVG-03, AVG-04, AVG-05, SEC-04, SEC-09).
 * Draait op een eigen tijdelijke SQLite-database en uploads-map in os.tmpdir() en raakt nooit productie/dev.db.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import express from 'express';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'privacy-pr3-'));
const dbFile = path.join(tmpDir, 'vvl.db');
process.env.DATABASE_URL = `file:${dbFile}`;
process.env.DATA_DIR = tmpDir;
process.env.NODE_ENV = 'production';
process.env.SEED_DEMO = '';
process.env.APP_URL = 'https://planning.example.nl';
process.env.ADMIN_EMAIL = 'admin-pr3-secret@example.nl';
process.env.ADMIN_PASSWORD = 'StrongTestPassword123!';

const push = spawnSync(
  process.execPath,
  [
    path.join(root, 'node_modules/prisma/build/index.js'),
    'db',
    'push',
    '--schema=src/backend/prisma/schema.prisma',
    '--accept-data-loss',
    '--skip-generate',
  ],
  { cwd: root, env: process.env, encoding: 'utf8' },
);
if (push.status !== 0) {
  console.error(push.stdout);
  console.error(push.stderr);
  fs.rmSync(tmpDir, { recursive: true, force: true });
  process.exit(1);
}

const { default: prisma } = await import('../src/backend/lib/prisma.js');
const { createSession, hashPassword } = await import('../src/backend/lib/auth.js');
const {
  PHOTOS_DIR,
  ensureUploadDirs,
  createAuthenticatedPhotoHandler,
  isSafePhotoFilename,
} = await import('../src/backend/lib/uploads.js');
const { maybeRunPrivacyCleanup } = await import('../src/backend/lib/privacy.js');
const { sendMail } = await import('../src/backend/lib/mail.js');
const { ensureAdmin } = await import('../src/backend/lib/seed.js');
const { default: authRouter } = await import('../src/backend/routes/auth.js');
const { default: personsRouter } = await import('../src/backend/routes/persons.js');
const { default: planningRouter } = await import('../src/backend/routes/planning.js');

let pass = 0;
let fail = 0;
function assert(name, cond, detail = '') {
  if (cond) {
    pass += 1;
    console.log(`PASS  ${name}`);
  } else {
    fail += 1;
    console.error(`FAIL  ${name}${detail ? ' — ' + detail : ''}`);
  }
}

ensureUploadDirs();

const app = express();
app.use(express.json());
app.get('/uploads/photos/:filename', createAuthenticatedPhotoHandler());
app.use('/uploads', (_req, res) => res.status(404).end());
app.use('/api/auth', authRouter);
app.use('/api/persons', personsRouter);
app.use('/api/planning', planningRouter);

const server = await new Promise((resolve) => {
  const s = app.listen(0, '127.0.0.1', () => resolve(s));
});
const { port } = server.address();
const base = `http://127.0.0.1:${port}`;

async function req(urlPath, { method = 'GET', token = '', body } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${base}${urlPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const buf = Buffer.from(await res.arrayBuffer());
  let data = null;
  try {
    data = JSON.parse(buf.toString('utf8'));
  } catch {
    data = null;
  }
  return { status: res.status, headers: res.headers, data, buf };
}

try {
  // Basisaccounts
  const pwHash = await hashPassword('Wachtwoord123!');
  const barUser = await prisma.person.create({
    data: {
      name: 'Bar Beheerder',
      email: 'bar-pr3@example.nl',
      role: 'Barcommissie',
      passwordHash: pwHash,
      active: true,
    },
  });
  const volunteer = await prisma.person.create({
    data: {
      name: 'Vrijwilliger Jan',
      email: 'jan-pr3@example.nl',
      phone: '0612345678',
      role: 'Vrijwilliger',
      passwordHash: pwHash,
      active: true,
      exempted: true,
      exemptedUntil: new Date('2027-06-01T00:00:00.000Z'),
      photoUrl: '/uploads/photos/p-0123456789abcdef0123456789abcdef.jpg',
      refereeLevels: JSON.stringify(['pupillen', 'junioren']),
    },
  });
  const barToken = await createSession(barUser.id);
  const volToken = await createSession(volunteer.id);

  // =========================================================================
  // 1. AVG-01 + SEC-09: GET /api/planning/export.xlsx
  // =========================================================================
  const sNear = await prisma.service.create({
    data: {
      date: new Date('2026-05-02T00:00:00.000Z'),
      time: '09:00-12:00',
      type: 'BAR',
      location: 'Kantine',
      kind: 'PERSONAL',
      required: 2,
      active: true,
      draft: false,
    },
  });
  const sFar = await prisma.service.create({
    data: {
      date: new Date('2026-12-12T00:00:00.000Z'),
      time: '13:00-16:00',
      type: 'BAR',
      location: 'Kantine',
      kind: 'PERSONAL',
      required: 2,
      active: true,
      draft: false,
    },
  });
  await prisma.enrollment.create({
    data: {
      serviceId: sNear.id,
      personId: volunteer.id,
      kind: 'PERSONAL',
      source: 'ADMIN',
      makeup: true,
      noShow: true,
      reason: 'Geheime-reden-AVG01',
    },
  });
  await prisma.enrollment.create({
    data: {
      serviceId: sFar.id,
      personId: volunteer.id,
      kind: 'PERSONAL',
      source: 'SELF',
    },
  });

  const volXlsx = await req('/api/planning/export.xlsx?from=2026-05-01&to=2027-05-01', {
    token: volToken,
  });
  const volXml = volXlsx.buf.toString('utf8');
  assert('AVG-01: vrijwilliger export geeft 200', volXlsx.status === 200);
  assert(
    'AVG-01: vrijwilliger krijgt geen tabblad Per persoon of Personen',
    !volXml.includes('name="Per persoon"') && !volXml.includes('name="Personen"'),
  );
  assert(
    'AVG-01: vrijwilliger krijgt geen No-show/Inhaal/Bron/Reden kolommen of reden-tekst',
    !volXml.includes('<t>No-show</t>') &&
      !volXml.includes('<t>Inhaal</t>') &&
      !volXml.includes('<t>Bron</t>') &&
      !volXml.includes('<t>Reden</t>') &&
      !volXml.includes('Geheime-reden-AVG01'),
  );
  assert(
    'AVG-01: vrijwilliger datumbereik begrensd (dienst >92 dagen verder zit er niet in)',
    volXml.includes('2026-05-02') && !volXml.includes('2026-12-12'),
  );

  const barXlsx = await req('/api/planning/export.xlsx?from=2026-05-01&to=2027-05-01', {
    token: barToken,
  });
  const barXml = barXlsx.buf.toString('utf8');
  assert('AVG-01: barcommissie export geeft 200', barXlsx.status === 200);
  assert(
    'AVG-01: barcommissie krijgt wel Per persoon, Personen, No-show en volledig bereik',
    barXml.includes('name="Per persoon"') &&
      barXml.includes('name="Personen"') &&
      barXml.includes('<t>No-show</t>') &&
      barXml.includes('2026-12-12'),
  );
  const planExportAudit = await prisma.auditLog.findFirst({
    where: { action: 'planning.export.xlsx', actorId: barUser.id },
  });
  assert('SEC-09: admin planning export schrijft AuditLog', Boolean(planExportAudit));

  // =========================================================================
  // 2. SEC-04: Authenticated /uploads/photos/:filename
  // =========================================================================
  const photoName = 'p-0123456789abcdef0123456789abcdef.jpg';
  const photoBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
  fs.writeFileSync(path.join(PHOTOS_DIR, photoName), photoBytes);

  const unauthPhoto = await req(`/uploads/photos/${photoName}`);
  assert('SEC-04: oningelogde pasfoto-aanvraag geeft 401', unauthPhoto.status === 401);

  const authPhoto = await req(`/uploads/photos/${photoName}`, { token: volToken });
  assert('SEC-04: ingelogde pasfoto-aanvraag geeft 200', authPhoto.status === 200);
  assert(
    'SEC-04: pasfoto heeft Cache-Control: private, no-store en nosniff',
    authPhoto.headers.get('cache-control') === 'private, no-store' &&
      authPhoto.headers.get('x-content-type-options') === 'nosniff',
  );
  assert('SEC-04: pasfoto geeft exacte bytes terug', authPhoto.buf.equals(photoBytes));

  const traversal1 = await req('/uploads/photos/..%2F..%2Fpackage.json', { token: volToken });
  const traversal2 = await req('/uploads/photos/secret.db', { token: volToken });
  const otherUpload = await req('/uploads/backup.sqlite', { token: volToken });
  assert(
    'SEC-04: path traversal en niet-foto uploads geblokkeerd (404)',
    traversal1.status === 404 &&
      traversal2.status === 404 &&
      otherUpload.status === 404 &&
      !isSafePhotoFilename('../test.jpg') &&
      !isSafePhotoFilename('test.db'),
  );

  // =========================================================================
  // 3. AVG-04: Complete AVG art. 15/20 export (JSON + XLSX)
  // =========================================================================
  const guardian = await prisma.person.create({
    data: { name: 'Ouder Petra', role: 'Vrijwilliger', active: true },
  });
  await prisma.person.update({
    where: { id: volunteer.id },
    data: { guardianId: guardian.id },
  });
  const child = await prisma.person.create({
    data: { name: 'Kind Sem', role: 'Vrijwilliger', active: true, guardianId: volunteer.id },
  });
  await prisma.personAbsence.create({
    data: {
      personId: volunteer.id,
      fromDate: new Date('2026-07-01T00:00:00.000Z'),
      toDate: new Date('2026-07-14T00:00:00.000Z'),
      note: 'Zomervakantie AVG04',
    },
  });
  await prisma.notification.create({
    data: {
      personId: volunteer.id,
      type: 'SWAP_INFO',
      title: 'Ruilverzoek',
      body: 'Je dienst is geruild',
    },
  });
  await prisma.calendarFeed.create({
    data: {
      personId: volunteer.id,
      kind: 'person',
      token: 'super-secret-cal-token-9999',
    },
  });

  const meExport = await req('/api/persons/me/export', { token: volToken });
  assert('AVG-04: /me/export geeft 200', meExport.status === 200);
  assert(
    'AVG-04: /me/export bevat exemptedUntil, photoUrl, refereeLevels, guardian, children, absences, notifications',
    Boolean(meExport.data?.person?.exemptedUntil) &&
      meExport.data?.person?.photoUrl === `/uploads/photos/${photoName}` &&
      Array.isArray(meExport.data?.person?.refereeLevels) &&
      meExport.data.person.refereeLevels.includes('pupillen') &&
      meExport.data?.person?.guardian?.name === 'Ouder Petra' &&
      meExport.data?.children?.some((c) => c.id === child.id) &&
      meExport.data?.absences?.some((a) => a.note === 'Zomervakantie AVG04') &&
      meExport.data?.notifications?.some((n) => n.title === 'Ruilverzoek') &&
      meExport.data?.calendarFeed?.active === true,
  );
  assert(
    'AVG-04: /me/export lekt geen ruwe CalendarFeed token',
    !JSON.stringify(meExport.data).includes('super-secret-cal-token-9999'),
  );

  const meXlsx = await req('/api/persons/me/export.xlsx', { token: volToken });
  const meXml = meXlsx.buf.toString('utf8');
  assert(
    'AVG-04: /me/export.xlsx bevat nieuwe tabbladen Afwezigheden, Kinderen, Meldingen, Ruilverzoeken',
    meXlsx.status === 200 &&
      meXml.includes('name="Afwezigheden"') &&
      meXml.includes('name="Kinderen"') &&
      meXml.includes('name="Meldingen"') &&
      meXml.includes('name="Ruilverzoeken"') &&
      meXml.includes('Zomervakantie AVG04'),
  );

  // =========================================================================
  // 4. AVG-03: wipePersonContact (incl. anonymize) & DELETE /api/persons/:id
  // =========================================================================
  const wipePhoto = 'p-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.jpg';
  fs.writeFileSync(path.join(PHOTOS_DIR, wipePhoto), photoBytes);
  const toWipe = await prisma.person.create({
    data: {
      name: 'Te Wissen Lid',
      email: 'tewissen@example.nl',
      phone: '0699998888',
      photoUrl: `/uploads/photos/${wipePhoto}`,
      active: false,
      deactivatedAt: new Date(),
    },
  });
  await prisma.enrollment.create({
    data: { serviceId: sNear.id, personId: toWipe.id, kind: 'PERSONAL', source: 'SELF' },
  });
  await prisma.personAbsence.create({
    data: {
      personId: toWipe.id,
      fromDate: new Date('2026-08-01T00:00:00.000Z'),
      toDate: new Date('2026-08-02T00:00:00.000Z'),
      note: 'Weg',
    },
  });
  await prisma.notification.create({
    data: { personId: toWipe.id, type: 'SWAP_INFO', title: 'Test', body: 'Test' },
  });
  await prisma.calendarFeed.create({
    data: { personId: toWipe.id, kind: 'person', token: 'wipe-cal-token-123' },
  });

  const eraseRes = await req(`/api/persons/${toWipe.id}/erase-contact`, {
    method: 'POST',
    token: barToken,
    body: { anonymize: true },
  });
  const wipedRow = await prisma.person.findUnique({
    where: { id: toWipe.id },
    include: { absences: true, notifications: true, calendarFeed: true, enrollments: true },
  });
  const eraseAudit = await prisma.auditLog.findFirst({
    where: { action: 'person.erase-contact', entityId: toWipe.id },
  });
  assert(
    'AVG-03: erase-contact wist foto op schijf, contact, afwezigheden, meldingen, agenda en anonimiseert naam',
    eraseRes.status === 200 &&
      !fs.existsSync(path.join(PHOTOS_DIR, wipePhoto)) &&
      wipedRow.email === null &&
      wipedRow.phone === null &&
      wipedRow.photoUrl === null &&
      wipedRow.name === `Verwijderd lid #${toWipe.id}` &&
      wipedRow.absences.length === 0 &&
      wipedRow.notifications.length === 0 &&
      wipedRow.calendarFeed === null &&
      wipedRow.enrollments.length === 1,
  );
  assert(
    'AVG-03: erase-contact AuditLog bevat geen oude naam of e-mail',
    Boolean(eraseAudit) &&
      !eraseAudit.detail.includes('Te Wissen Lid') &&
      !eraseAudit.detail.includes('tewissen@example.nl'),
  );

  const delPhoto = 'p-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb.jpg';
  fs.writeFileSync(path.join(PHOTOS_DIR, delPhoto), photoBytes);
  const toDelete = await prisma.person.create({
    data: {
      name: 'Geheime Naam Verwijderen',
      email: 'verwijderen@example.nl',
      photoUrl: `/uploads/photos/${delPhoto}`,
      active: false,
    },
  });
  await prisma.personAbsence.create({
    data: {
      personId: toDelete.id,
      fromDate: new Date('2026-08-01T00:00:00.000Z'),
      toDate: new Date('2026-08-02T00:00:00.000Z'),
      note: 'Weg',
    },
  });
  const delRes = await req(`/api/persons/${toDelete.id}`, {
    method: 'DELETE',
    token: barToken,
  });
  const delAudit = await prisma.auditLog.findFirst({
    where: { action: 'person.delete', entityId: toDelete.id },
  });
  assert(
    'AVG-03: DELETE /api/persons/:id wist foto op schijf en logt geen naam in AuditLog',
    delRes.status === 200 &&
      !fs.existsSync(path.join(PHOTOS_DIR, delPhoto)) &&
      Boolean(delAudit) &&
      delAudit.detail.includes(`#${toDelete.id}`) &&
      !delAudit.detail.includes('Geheime Naam Verwijderen') &&
      !delAudit.detail.includes('verwijderen@example.nl'),
  );

  // =========================================================================
  // 5. AVG-02: Automated 24-month cleanupPrivacy & throttle
  // =========================================================================
  const oldDate = new Date();
  oldDate.setMonth(oldDate.getMonth() - 30);

  const oldAudit = await prisma.auditLog.create({
    data: { action: 'old.test', entity: 'Test', detail: 'oud', createdAt: oldDate },
  });
  const oldPhoto = 'p-cccccccccccccccccccccccccccccccc.jpg';
  fs.writeFileSync(path.join(PHOTOS_DIR, oldPhoto), photoBytes);
  const oldInactive = await prisma.person.create({
    data: {
      name: 'Oud Inactief Lid',
      email: 'oud-inactief@example.nl',
      phone: '0611112222',
      photoUrl: `/uploads/photos/${oldPhoto}`,
      active: false,
      deactivatedAt: oldDate,
    },
  });
  await prisma.enrollment.create({
    data: { serviceId: sNear.id, personId: oldInactive.id, kind: 'PERSONAL', source: 'SELF' },
  });

  const clean1 = await maybeRunPrivacyCleanup({ force: true });
  const clean2 = await maybeRunPrivacyCleanup();
  const oldAuditAfter = await prisma.auditLog.findUnique({ where: { id: oldAudit.id } });
  const oldInactiveAfter = await prisma.person.findUnique({
    where: { id: oldInactive.id },
    include: { enrollments: true },
  });
  const activeVolAfter = await prisma.person.findUnique({ where: { id: volunteer.id } });
  const autoCleanAudit = await prisma.auditLog.findFirst({
    where: { action: 'privacy.cleanup.auto' },
  });

  assert(
    'AVG-02: maybeRunPrivacyCleanup schoont oude audit + inactieve contacten op en laat actieve accounts & inschrijvingen intact',
    clean1.auditDeleted >= 1 &&
      clean1.contactsCleared >= 1 &&
      oldAuditAfter === null &&
      !fs.existsSync(path.join(PHOTOS_DIR, oldPhoto)) &&
      oldInactiveAfter.email === null &&
      oldInactiveAfter.enrollments.length === 1 &&
      activeVolAfter.email === 'jan-pr3@example.nl' &&
      Boolean(autoCleanAudit),
  );
  assert('AVG-02: tweede aanroep binnen 24 uur wordt gethrottled (skipped: true)', clean2.skipped === true);

  // =========================================================================
  // 6. AVG-05: Geen plaintext e-mailadressen in stdout/stderr logs
  // =========================================================================
  const captured = [];
  const origLog = console.log;
  const origInfo = console.info;
  const origErr = console.error;
  console.log = (...args) => captured.push(args.join(' '));
  console.info = (...args) => captured.push(args.join(' '));
  console.error = (...args) => captured.push(args.join(' '));
  try {
    await sendMail({
      to: 'geheim-lid-log@example.nl',
      subject: 'Test AVG-05',
      text: 'Test',
    });
    await req('/api/auth/invite', {
      method: 'POST',
      token: barToken,
      body: { name: 'Uitgenodigd Lid', email: 'uitnodiging-log@example.nl', role: 'Vrijwilliger' },
    });
    await ensureAdmin();
  } finally {
    console.log = origLog;
    console.info = origInfo;
    console.error = origErr;
  }
  const allLogs = captured.join('\n');
  assert(
    'AVG-05: geen plaintext e-mailadressen in mail-, uitnodigings- of seed-logs',
    !allLogs.includes('geheim-lid-log@example.nl') &&
      !allLogs.includes('uitnodiging-log@example.nl') &&
      !allLogs.includes('admin-pr3-secret@example.nl') &&
      allLogs.includes('g***@example.nl') &&
      allLogs.includes('u***@example.nl'),
  );

  // =========================================================================
  // 7. SEC-09: Auditlogging bij bulk personen-export en bulk mail
  // =========================================================================
  const personsXlsx = await req('/api/persons/export.xlsx', { token: barToken });
  assert('SEC-09: /api/persons/export.xlsx geeft 200', personsXlsx.status === 200);
  const personsExportAudit = await prisma.auditLog.findFirst({
    where: { action: 'person.export.xlsx', actorId: barUser.id },
  });
  assert('SEC-09: /api/persons/export.xlsx schrijft AuditLog met scope', Boolean(personsExportAudit?.detail?.includes('actieve')));

  await req('/api/planning/notify-volunteers', { method: 'POST', token: barToken, body: {} });
  await req('/api/planning/notify-mandatory', { method: 'POST', token: barToken, body: {} });
  await req('/api/planning/remind', { method: 'POST', token: barToken, body: {} });

  const [nvAudit, nmAudit, remAudit] = await Promise.all([
    prisma.auditLog.findFirst({ where: { action: 'mail.notify_volunteers', actorId: barUser.id } }),
    prisma.auditLog.findFirst({ where: { action: 'mail.notify_mandatory', actorId: barUser.id } }),
    prisma.auditLog.findFirst({ where: { action: 'mail.remind', actorId: barUser.id } }),
  ]);
  assert(
    'SEC-09: bulk mail endpoints schrijven AuditLogs (notify-volunteers, notify-mandatory, remind)',
    Boolean(nvAudit) && Boolean(nmAudit) && Boolean(remAudit),
  );
} finally {
  server.close();
  await prisma.$disconnect();
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

console.log(`\nPrivacy PR3 checks: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
