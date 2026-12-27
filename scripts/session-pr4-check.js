/**
 * Regressietest voor PR 4: Sessie- en tokenhardening (SEC-03).
 * Draait volledig zelfstandig op een tijdelijke SQLite-database in os.tmpdir().
 *
 * Run: node scripts/session-pr4-check.js
 * Ook via: npm test / scripts/unit-checks.js
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import express from 'express';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dbFile = path.join(os.tmpdir(), `vvl-session-pr4-${process.pid}-${Date.now()}.db`);
process.env.DATABASE_URL = `file:${dbFile}`;
process.env.DATA_DIR = '';
process.env.APP_URL = 'https://planning.vvlekkerkerk.nl';
process.env.SEED_DEMO = '';

let passed = 0;
let failed = 0;

function assert(name, cond, detail = '') {
  if (!cond) {
    failed += 1;
    console.error(`FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  } else {
    passed += 1;
    console.log(`ok   ${name}`);
  }
}

function cleanupDb() {
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    const f = dbFile + suffix;
    if (fs.existsSync(f)) {
      try {
        fs.unlinkSync(f);
      } catch {
        /* ignore */
      }
    }
  }
}

// Genereer SQL-schema zonder prisma db push (additief op lege temp-DB)
const diff = spawnSync(
  process.execPath,
  [
    path.join(root, 'node_modules/prisma/build/index.js'),
    'migrate',
    'diff',
    '--from-empty',
    '--to-schema-datamodel',
    'src/backend/prisma/schema.prisma',
    '--script',
  ],
  { cwd: root, env: process.env, encoding: 'utf8' },
);
if (diff.status !== 0 || !diff.stdout.trim()) {
  console.error('FAIL prisma migrate diff:', diff.stderr || diff.stdout);
  cleanupDb();
  process.exit(1);
}

const { default: prisma } = await import('../src/backend/lib/prisma.js');

const statements = diff.stdout
  .split(/;\s*\n/)
  .map((stmt) =>
    stmt
      .split('\n')
      .filter((line) => !line.trim().startsWith('--'))
      .join('\n')
      .trim(),
  )
  .filter(Boolean);
for (const stmt of statements) {
  await prisma.$executeRawUnsafe(stmt);
}

const {
  SESSION_COOKIE_NAME,
  csrfProtection,
  hashPassword,
  hashToken,
  isHashedToken,
} = await import('../src/backend/lib/auth.js');
const { default: authRouter } = await import('../src/backend/routes/auth.js');
const { default: personsRouter } = await import('../src/backend/routes/persons.js');
const { importPersonRows } = await import('../src/backend/lib/personImport.js');
const { createAuthenticatedPhotoHandler, ensureUploadDirs, PHOTOS_DIR } = await import('../src/backend/lib/uploads.js');

function extractSetCookie(res) {
  if (typeof res.headers.getSetCookie === 'function') {
    return res.headers.getSetCookie();
  }
  const single = res.headers.get('set-cookie');
  return single ? [single] : [];
}

function cookiePairFromSetCookies(setCookies, name = SESSION_COOKIE_NAME) {
  for (const sc of setCookies) {
    const first = sc.split(';')[0] || '';
    if (first.startsWith(`${name}=`)) return first;
  }
  return '';
}

const app = express();
app.use(express.json());
app.use('/api', csrfProtection);
app.use('/api/auth', authRouter);
app.use('/api/persons', personsRouter);
app.get('/uploads/photos/:filename', createAuthenticatedPhotoHandler());

const server = await new Promise((resolve) => {
  const s = app.listen(0, '127.0.0.1', () => resolve(s));
});
const { port } = server.address();
const baseUrl = `http://127.0.0.1:${port}`;

try {
  const password = 'StrakWachtwoord2026!';
  const pwHash = await hashPassword(password);

  const admin = await prisma.person.create({
    data: {
      name: 'Admin Test',
      email: 'admin-pr4@vvl.test',
      role: 'Admin',
      passwordHash: pwHash,
      active: true,
    },
  });

  // 1. Login zet HttpOnly; SameSite=Lax cookie (+ Secure bij HTTPS) en slaat SHA-256 hash op
  const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Forwarded-Proto': 'https',
    },
    body: JSON.stringify({ email: admin.email, password }),
  });
  const loginBody = await loginRes.json();
  const loginCookies = extractSetCookie(loginRes);
  const sessionCookieHeader = loginCookies.find((c) => c.startsWith(`${SESSION_COOKIE_NAME}=`)) || '';
  const cookiePair = cookiePairFromSetCookies(loginCookies);

  assert('login geeft 200', loginRes.status === 200);
  assert(
    'login zet HttpOnly, SameSite=Lax en Secure (bij HTTPS) cookie',
    sessionCookieHeader.includes('HttpOnly') &&
      sessionCookieHeader.includes('SameSite=Lax') &&
      sessionCookieHeader.includes('Secure') &&
      sessionCookieHeader.includes('Path=/'),
    sessionCookieHeader,
  );

  const dbSessions = await prisma.session.findMany({ where: { personId: admin.id } });
  assert('sessie opgeslagen als SHA-256 hash (nooit plaintext)',
    dbSessions.length === 1 &&
      isHashedToken(dbSessions[0].token) &&
      dbSessions[0].token === hashToken(loginBody.token) &&
      dbSessions[0].token !== loginBody.token,
  );

  // 2. DB-hash direct meesturen als token wordt geweigerd
  const hashAsTokenRes = await fetch(`${baseUrl}/api/auth/me`, {
    headers: { Authorization: `Bearer ${dbSessions[0].token}` },
  });
  assert('hash-string zelf kan niet als Bearer-token worden gebruikt (401)', hashAsTokenRes.status === 401);

  // 3. Cookie-geauthenticeerd verzoek werkt
  const meCookieRes = await fetch(`${baseUrl}/api/auth/me`, {
    headers: { Cookie: cookiePair },
  });
  const meCookieBody = await meCookieRes.json();
  assert('GET /api/auth/me werkt via HttpOnly cookie', meCookieRes.status === 200 && meCookieBody.id === admin.id);

  // 4. CSRF-bescherming: cross-origin mutatie met cookie wordt geweigerd (403)
  const csrfEvilOrigin = await fetch(`${baseUrl}/api/auth/logout`, {
    method: 'POST',
    headers: {
      Cookie: cookiePair,
      Origin: 'https://evil.example',
    },
  });
  assert('CSRF: cross-origin POST met cookie geweigerd (403)', csrfEvilOrigin.status === 403);

  const csrfNullOrigin = await fetch(`${baseUrl}/api/auth/logout`, {
    method: 'POST',
    headers: {
      Cookie: cookiePair,
      Origin: 'null',
    },
  });
  assert('CSRF: Origin: null POST met cookie geweigerd (403)', csrfNullOrigin.status === 403);

  const csrfEvilReferer = await fetch(`${baseUrl}/api/auth/logout`, {
    method: 'POST',
    headers: {
      Cookie: cookiePair,
      Referer: 'https://evil.example/form',
    },
  });
  assert('CSRF: vreemde Referer POST met cookie geweigerd (403)', csrfEvilReferer.status === 403);

  // 5. PUT /api/auth/password via cookie (same-origin) behoudt huidige sessie en wist andere
  const secondSession = await prisma.session.create({
    data: {
      token: hashToken('tweede-apparaat-token-abc'),
      personId: admin.id,
      expiresAt: new Date(Date.now() + 86400000),
    },
  });
  const newPassword = 'NieuwStrakWachtwoord2026!';
  const pwRes = await fetch(`${baseUrl}/api/auth/password`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Cookie: cookiePair,
      Origin: baseUrl,
    },
    body: JSON.stringify({ currentPassword: password, newPassword }),
  });
  assert('PUT /api/auth/password werkt via same-origin cookie', pwRes.status === 200);
  const remainingSessions = await prisma.session.findMany({ where: { personId: admin.id } });
  assert(
    'PUT /api/auth/password behoudt huidige cookie-sessie en verwijdert overige sessies',
    remainingSessions.length === 1 && remainingSessions[0].id !== secondSession.id,
  );

  // 6. Logout via same-origin cookie wist cookie (Max-Age=0) en verwijdert DB-sessie
  const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
    method: 'POST',
    headers: {
      Cookie: cookiePair,
      Origin: baseUrl,
    },
  });
  const logoutCookies = extractSetCookie(logoutRes);
  const clearedCookie = logoutCookies.find((c) => c.startsWith(`${SESSION_COOKIE_NAME}=`)) || '';
  assert('POST /api/auth/logout geeft 204', logoutRes.status === 204);
  assert(
    'logout wist session cookie (Max-Age=0)',
    clearedCookie.includes('Max-Age=0') && clearedCookie.includes('HttpOnly'),
    clearedCookie,
  );
  const afterLogoutMe = await fetch(`${baseUrl}/api/auth/me`, {
    headers: { Cookie: cookiePair },
  });
  assert('oude cookie na logout ongeldig (401)', afterLogoutMe.status === 401);

  // 7. Invite-flow: inviteToken gehasht in DB, niet in publicPerson, werkt end-to-end
  const reLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: admin.email, password: newPassword }),
  });
  const adminCookie = cookiePairFromSetCookies(extractSetCookie(reLoginRes));

  const inviteRes = await fetch(`${baseUrl}/api/auth/invite`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: adminCookie,
      Origin: baseUrl,
    },
    body: JSON.stringify({
      name: 'Nieuwe Vrijwilliger',
      email: 'nieuw-pr4@vvl.test',
      role: 'Vrijwilliger',
    }),
  });
  const inviteBody = await inviteRes.json();
  assert('POST /api/auth/invite geeft 201 met inviteLink', inviteRes.status === 201 && Boolean(inviteBody.inviteLink));
  assert('publicPerson lekt nooit inviteToken', inviteBody.person?.inviteToken == null && inviteBody.person?.invitePending === true);

  const rawInviteToken = inviteBody.inviteLink.split('/uitnodiging/')[1];
  const invitedDb = await prisma.person.findUnique({ where: { email: 'nieuw-pr4@vvl.test' } });
  assert(
    'inviteToken opgeslagen als SHA-256 hash (nooit plaintext)',
    Boolean(invitedDb?.inviteToken) &&
      isHashedToken(invitedDb.inviteToken) &&
      invitedDb.inviteToken === hashToken(rawInviteToken) &&
      invitedDb.inviteToken !== rawInviteToken,
  );

  const getInviteRes = await fetch(`${baseUrl}/api/auth/invite/${rawInviteToken}`);
  assert('GET /api/auth/invite/:token werkt met raw token tegen gehashte DB-kolom', getInviteRes.status === 200);

  const acceptRes = await fetch(`${baseUrl}/api/auth/invite/${rawInviteToken}/accept`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'Vrijwilliger2026!' }),
  });
  const acceptCookie = cookiePairFromSetCookies(extractSetCookie(acceptRes));
  assert('POST /api/auth/invite/:token/accept geeft 201 en zet HttpOnly cookie', acceptRes.status === 201 && Boolean(acceptCookie));

  // 8. Password reset-flow: passwordResetToken gehasht in DB en werkt end-to-end
  const forgotRes = await fetch(`${baseUrl}/api/auth/forgot-password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'nieuw-pr4@vvl.test' }),
  });
  assert('POST /api/auth/forgot-password geeft 200', forgotRes.status === 200);
  const resetDb = await prisma.person.findUnique({ where: { email: 'nieuw-pr4@vvl.test' } });
  assert(
    'passwordResetToken opgeslagen als SHA-256 hash',
    Boolean(resetDb?.passwordResetToken) && isHashedToken(resetDb.passwordResetToken),
  );

  // Test end-to-end met bekende raw reset token gehasht opgeslagen
  const knownResetRaw = 'reset-raw-token-hashed-check-123456';
  await prisma.person.update({
    where: { id: invitedDb.id },
    data: {
      passwordResetToken: hashToken(knownResetRaw),
      passwordResetExpiresAt: new Date(Date.now() + 3600000),
    },
  });
  const getResetRes = await fetch(`${baseUrl}/api/auth/reset/${knownResetRaw}`);
  assert('GET /api/auth/reset/:token werkt tegen gehashte resetToken', getResetRes.status === 200);
  const postResetRes = await fetch(`${baseUrl}/api/auth/reset/${knownResetRaw}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'GeresetWachtwoord2026!' }),
  });
  assert('POST /api/auth/reset/:token werkt en reset wachtwoord', postResetRes.status === 200);

  // 9. Bulk-invite en importPersonRows slaan inviteToken ook gehasht op
  const bulkPerson = await prisma.person.create({
    data: {
      name: 'Bulk Persoon',
      email: 'bulk-pr4@vvl.test',
      role: 'Vrijwilliger',
      active: true,
    },
  });
  const bulkRes = await fetch(`${baseUrl}/api/persons/bulk-invite`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: adminCookie,
      Origin: baseUrl,
    },
    body: JSON.stringify({ personIds: [bulkPerson.id] }),
  });
  assert('POST /api/persons/bulk-invite geeft 200', bulkRes.status === 200);
  const bulkDb = await prisma.person.findUnique({ where: { id: bulkPerson.id } });
  assert('bulk-invite slaat inviteToken als SHA-256 hash op', isHashedToken(bulkDb?.inviteToken));

  await importPersonRows({
    rows: [
      {
        name: 'Import Persoon',
        email: 'import-pr4@vvl.test',
        phone: null,
        role: 'Vrijwilliger',
        obligation: 'NONE',
        teamId: null,
      },
    ],
    sendInvites: true,
    actorId: admin.id,
    appUrl: 'https://planning.vvlekkerkerk.nl',
  });
  const importDb = await prisma.person.findUnique({ where: { email: 'import-pr4@vvl.test' } });
  assert('importPersonRows slaat inviteToken als SHA-256 hash op', isHashedToken(importDb?.inviteToken));

  // 10. Graceful dual-read: legacy plaintext sessie upgradet in-place naar hash + zet cookie!
  const legacySessionRaw = 'legacy-plaintext-session-token-voor-deploy-123456';
  const legacySessionRow = await prisma.session.create({
    data: {
      token: legacySessionRaw,
      personId: admin.id,
      expiresAt: new Date(Date.now() + 86400000),
    },
  });
  const legacyMeRes = await fetch(`${baseUrl}/api/auth/me`, {
    headers: { Authorization: `Bearer ${legacySessionRaw}` },
  });
  const legacyMeCookies = extractSetCookie(legacyMeRes);
  const migratedCookie = cookiePairFromSetCookies(legacyMeCookies);
  const upgradedRow = await prisma.session.findUnique({ where: { id: legacySessionRow.id } });
  assert('legacy plaintext Bearer-sessie blijft werken (200)', legacyMeRes.status === 200);
  assert(
    'legacy plaintext sessie wordt transparant in-place gemigreerd naar SHA-256 hash',
    upgradedRow?.token === hashToken(legacySessionRaw),
  );
  assert(
    'GET /api/auth/me zet HttpOnly cookie voor legacy Bearer-client (naadloze migratie)',
    Boolean(migratedCookie),
  );

  // Vervolgverzoek via de nieuw gezette cookie werkt zonder opnieuw in te loggen
  const postMigrateMe = await fetch(`${baseUrl}/api/auth/me`, {
    headers: { Cookie: migratedCookie },
  });
  assert('gemigreerde sessie werkt direct met nieuwe HttpOnly cookie', postMigrateMe.status === 200);

  // 11. Graceful dual-read: legacy plaintext inviteToken & passwordResetToken blijven werken
  const legacyInviteRaw = 'legacy-plaintext-invite-token-987654';
  const legacyResetRaw = 'legacy-plaintext-reset-token-987654';
  await prisma.person.create({
    data: {
      name: 'Legacy Uitgenodigd',
      email: 'legacy-invite@vvl.test',
      role: 'Vrijwilliger',
      inviteToken: legacyInviteRaw,
      inviteExpiresAt: new Date(Date.now() + 86400000),
      active: true,
    },
  });
  await prisma.person.update({
    where: { id: invitedDb.id },
    data: {
      passwordResetToken: legacyResetRaw,
      passwordResetExpiresAt: new Date(Date.now() + 86400000),
    },
  });
  const legacyInviteRes = await fetch(`${baseUrl}/api/auth/invite/${legacyInviteRaw}`);
  const legacyResetRes = await fetch(`${baseUrl}/api/auth/reset/${legacyResetRaw}`);
  assert('legacy plaintext inviteToken blijft werken (dual-read)', legacyInviteRes.status === 200);
  assert('legacy plaintext passwordResetToken blijft werken (dual-read)', legacyResetRes.status === 200);

  // 12. Beveiligde pasfoto's werken met HttpOnly-cookie en weigeren anonieme verzoeken
  ensureUploadDirs();
  const testPhotoName = `pr4-cookie-test-${process.pid}-${Date.now()}.png`;
  const testPhotoPath = path.join(PHOTOS_DIR, testPhotoName);
  fs.writeFileSync(
    testPhotoPath,
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x00]),
  );
  try {
    const unauthPhotoRes = await fetch(`${baseUrl}/uploads/photos/${testPhotoName}`);
    assert('GET /uploads/photos/:filename zonder sessie geeft 401', unauthPhotoRes.status === 401);
    const cookiePhotoRes = await fetch(`${baseUrl}/uploads/photos/${testPhotoName}`, {
      headers: { Cookie: adminCookie },
    });
    assert('GET /uploads/photos/:filename met HttpOnly-cookie geeft 200', cookiePhotoRes.status === 200);
  } finally {
    if (fs.existsSync(testPhotoPath)) fs.unlinkSync(testPhotoPath);
  }
} finally {
  server.close();
  await prisma.$disconnect();
  cleanupDb();
}

console.log(`\nPR4 session-check: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
