/**
 * Regressietests voor PR 1 (Security: rechten, accountbeveiliging, auditlogging & opschonen-guard).
 * Draait op een eigen tijdelijke SQLite-database in os.tmpdir() en raakt nooit productie/dev.db.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import express from 'express';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dbFile = path.join(os.tmpdir(), `security-pr1-${process.pid}.db`);
process.env.DATABASE_URL = `file:${dbFile}`;
process.env.DATA_DIR = '';
process.env.NODE_ENV = 'production';
process.env.ALLOW_ENV_RESET = '';
process.env.SEED_DEMO = '';
process.env.APP_URL = 'https://planning.example.nl';
process.env.MAIL_SECRET = 'test-mail-secret-for-pr1-checks';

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
  process.exit(1);
}

const { default: prisma } = await import('../src/backend/lib/prisma.js');
const { createSession, hashPassword, passwordValidationError } = await import('../src/backend/lib/auth.js');
const { canAssignRole, canManageAdminTarget } = await import('../src/backend/lib/roles.js');
const { default: authRouter } = await import('../src/backend/routes/auth.js');
const { default: personsRouter } = await import('../src/backend/routes/persons.js');
const { default: matchesRouter } = await import('../src/backend/routes/matches.js');
const { default: settingsRouter } = await import('../src/backend/routes/settings.js');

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

const app = express();
app.use(express.json());
app.use('/api/auth', authRouter);
app.use('/api/persons', personsRouter);
app.use('/api/matches', matchesRouter);
app.use('/api/settings', settingsRouter);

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
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  return { status: res.status, data };
}

try {
  // Unit checks op helpers
  assert('canAssignRole: Admin mag Admin toekennen', canAssignRole('Admin', 'Admin') === true);
  assert('canAssignRole: Barcommissie mag geen Admin toekennen', canAssignRole('Barcommissie', 'Admin') === false);
  assert('canAssignRole: Barcommissie mag geen Bestuur (legacy Admin) toekennen', canAssignRole('Barcommissie', 'Bestuur') === false);
  assert('canAssignRole: Barcommissie mag wel Barcommissie toekennen', canAssignRole('Barcommissie', 'Barcommissie') === true);
  assert('canManageAdminTarget: Barcommissie mag Admin niet beheren', canManageAdminTarget('Barcommissie', 'Admin') === false);
  assert('passwordValidationError: te kort geweigerd', Boolean(passwordValidationError('1234567')));
  assert('passwordValidationError: >72 bytes geweigerd', Boolean(passwordValidationError('a'.repeat(73))));
  assert('passwordValidationError: 8..72 geaccepteerd', passwordValidationError('SterkWachtwoord123') === null);

  // Seed testdata
  const pw = await hashPassword('Geheim123!');
  const teamA = await prisma.team.create({ data: { name: 'JO15-1' } });
  const teamB = await prisma.team.create({ data: { name: 'JO13-1' } });

  const admin = await prisma.person.create({
    data: { name: 'Admin Hoofd', email: 'admin@test.nl', role: 'Admin', passwordHash: pw, active: true },
  });
  const bar = await prisma.person.create({
    data: { name: 'Chantal Bar', email: 'bar@test.nl', role: 'Barcommissie', passwordHash: pw, active: true },
  });
  const teamCo = await prisma.person.create({
    data: { name: 'Sandra Co', email: 'co@test.nl', role: 'Teamcoördinator', teamId: teamA.id, passwordHash: pw, active: true },
  });
  await prisma.team.update({ where: { id: teamA.id }, data: { coordinatorId: teamCo.id } });

  const volA = await prisma.person.create({
    data: { name: 'Ouder Team A', email: 'geheim.ouder@voorbeeld.nl', role: 'Vrijwilliger', teamId: teamA.id, passwordHash: pw, active: true },
  });
  const volB = await prisma.person.create({
    data: { name: 'Ouder Team B', email: 'ouderb@voorbeeld.nl', role: 'Vrijwilliger', teamId: teamB.id, passwordHash: pw, active: true },
  });
  const pendingBar = await prisma.person.create({
    data: { name: 'Nieuwe Bar', email: 'pending.bar@test.nl', role: 'Barcommissie', inviteToken: 'tok-bar-1', active: true },
  });
  const pendingOtherTeam = await prisma.person.create({
    data: { name: 'Pending Team B', email: 'pending.b@test.nl', role: 'Vrijwilliger', teamId: teamB.id, inviteToken: 'tok-b-1', active: true },
  });
  await prisma.match.create({
    data: { date: new Date('2027-02-06T12:00:00Z'), time: '10:00', home: true, opponent: 'Tegenstander B', teamId: teamB.id },
  });

  const adminTok = await createSession(admin.id);
  const barTok = await createSession(bar.id);
  const coTok = await createSession(teamCo.id);
  const volATok = await createSession(volA.id);

  // SEC-01: Barcommissie -> Admin privilege-escalatie geblokkeerd op alle 4 routes
  const r1 = await req(`/api/persons/${bar.id}`, { method: 'PUT', token: barTok, body: { role: 'Admin' } });
  assert('SEC-01: Barcommissie kan zichzelf niet naar Admin promoveren (403)', r1.status === 403, String(r1.status));

  const r2 = await req(`/api/persons/${admin.id}`, { method: 'PUT', token: barTok, body: { role: 'Vrijwilliger' } });
  assert('SEC-01: Barcommissie kan Admin niet degraderen (403)', r2.status === 403, String(r2.status));

  const r3 = await req(`/api/persons/${admin.id}`, { method: 'PUT', token: barTok, body: { active: false } });
  assert('SEC-01: Barcommissie kan Admin niet deactiveren (403)', r3.status === 403, String(r3.status));

  const r4 = await req('/api/persons', {
    method: 'POST',
    token: barTok,
    body: { name: 'Stiekeme Admin', email: 'stiekem@test.nl', role: 'Admin' },
  });
  assert('SEC-01: Barcommissie kan geen Admin aanmaken (403)', r4.status === 403, String(r4.status));

  const r5 = await req('/api/auth/invite', {
    method: 'POST',
    token: barTok,
    body: { name: 'Uitgenodigde Admin', email: 'invite.admin@test.nl', role: 'Admin' },
  });
  assert('SEC-01: Barcommissie kan geen Admin uitnodigen (403)', r5.status === 403, String(r5.status));

  const r6 = await req(`/api/persons/${admin.id}/password`, {
    method: 'PUT',
    token: barTok,
    body: { password: 'NieuwWachtwoord123!' },
  });
  assert('SEC-01: Barcommissie kan Admin-wachtwoord niet resetten (403)', r6.status === 403, String(r6.status));

  // Barcommissie mag nog steeds gewone vrijwilligers beheren
  const rBarOk = await req(`/api/persons/${volA.id}/password`, {
    method: 'PUT',
    token: barTok,
    body: { password: 'NieuwWachtwoord123!' },
  });
  assert('SEC-01: Barcommissie mag nog wel vrijwilliger-wachtwoord instellen (200)', rBarOk.status === 200, String(rBarOk.status));

  // Admin mag nog steeds alles
  const rAdminOk = await req('/api/persons', {
    method: 'POST',
    token: adminTok,
    body: { name: 'Tweede Admin', email: 'admin2@test.nl', role: 'Admin' },
  });
  assert('SEC-01: Admin mag wel een Admin aanmaken (201)', rAdminOk.status === 201, String(rAdminOk.status));

  // SEC-05: Teamcoördinator mag geen bestaand Barcommissie/ander-team account overschrijven
  const rCoBar = await req('/api/auth/invite', {
    method: 'POST',
    token: coTok,
    body: { name: 'Gekaapt', email: pendingBar.email },
  });
  assert('SEC-05: Teamcoördinator kan openstaande Barcommissie-invite niet overschrijven (403)', rCoBar.status === 403, String(rCoBar.status));

  const rCoOther = await req('/api/auth/invite', {
    method: 'POST',
    token: coTok,
    body: { name: 'Gekaapt B', email: pendingOtherTeam.email },
  });
  assert('SEC-05: Teamcoördinator kan openstaande invite uit ander team niet overschrijven (403)', rCoOther.status === 403, String(rCoOther.status));

  // SEC-07: forgot-password geeft identiek 200-antwoord voor bestaand en onbekend adres
  const origAppUrl = process.env.APP_URL;
  process.env.APP_URL = '';
  const rFpExist = await req('/api/auth/forgot-password', { method: 'POST', body: { email: admin.email } });
  const rFpMissing = await req('/api/auth/forgot-password', { method: 'POST', body: { email: 'bestaatniet@test.nl' } });
  process.env.APP_URL = origAppUrl;
  assert(
    'SEC-07: forgot-password geeft 200 voor bestaand én onbekend adres (geen 503-oracle)',
    rFpExist.status === 200 && rFpMissing.status === 200 && rFpExist.data?.message === rFpMissing.data?.message,
    `exist=${rFpExist.status} missing=${rFpMissing.status}`,
  );

  // SEC-08: >72 tekens wachtwoord geweigerd
  const rLongPw = await req(`/api/persons/${volA.id}/password`, {
    method: 'PUT',
    token: adminTok,
    body: { password: 'x'.repeat(73) },
  });
  assert('SEC-08: Wachtwoord >72 tekens wordt geweigerd (400)', rLongPw.status === 400, String(rLongPw.status));

  // SEC-09: AuditLog geschreven bij wachtwoordreset en SMTP-wijziging
  const rMail = await req('/api/settings/mail', {
    method: 'PUT',
    token: adminTok,
    body: { enabled: false, host: 'smtp.example.nl', port: 587, fromEmail: 'noreply@example.nl' },
  });
  assert('SEC-09: Mail-instellingen opslaan slaagt (200)', rMail.status === 200, String(rMail.status));
  const audits = await prisma.auditLog.findMany({
    where: { action: { in: ['person.password.set', 'mail.settings.update'] } },
  });
  assert(
    'SEC-09: AuditLog bevat person.password.set en mail.settings.update',
    audits.some((a) => a.action === 'person.password.set') && audits.some((a) => a.action === 'mail.settings.update'),
    audits.map((a) => a.action).join(','),
  );

  // SEC-10: E-mail-oracle Teamcoördinator en team-probe in matches
  const rOracle = await req('/api/persons?q=geheim.ouder', { token: coTok });
  assert('SEC-10: Teamcoördinator kan niet op e-mail zoeken in GET /api/persons', rOracle.status === 200 && Array.isArray(rOracle.data) && rOracle.data.length === 0, JSON.stringify(rOracle.data));

  const rAdminEmailSearch = await req('/api/persons?q=geheim.ouder', { token: barTok });
  assert('SEC-10: Barcommissie kan nog wel op e-mail zoeken', rAdminEmailSearch.status === 200 && rAdminEmailSearch.data?.length === 1);

  const volAFreshTok = await createSession(volA.id);
  const rProbe = await req(`/api/matches?personId=${volB.id}`, { token: volAFreshTok });
  assert('SEC-10: Vrijwilliger mag geen ?personId van ander lid opvragen in GET /api/matches (403)', rProbe.status === 403, String(rProbe.status));

  const rOwnMatches = await req(`/api/matches?personId=${volA.id}`, { token: volAFreshTok });
  assert('SEC-10: Vrijwilliger mag eigen ?personId wel opvragen (200)', rOwnMatches.status === 200, String(rOwnMatches.status));

  // SEC-11: Omgeving opschonen geblokkeerd in productie zonder ALLOW_ENV_RESET=true
  const rOpschonen = await req('/api/settings/opschonen', {
    method: 'POST',
    token: adminTok,
    body: { confirm: 'opschonen' },
  });
  assert('SEC-11: POST /api/settings/opschonen in productie zonder ALLOW_ENV_RESET=true geeft 403', rOpschonen.status === 403, String(rOpschonen.status));
} finally {
  server.close();
  await prisma.$disconnect().catch(() => {});
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    try {
      if (fs.existsSync(dbFile + suffix)) fs.unlinkSync(dbFile + suffix);
    } catch {}
  }
}

console.log(`
Security PR 1 checks: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
