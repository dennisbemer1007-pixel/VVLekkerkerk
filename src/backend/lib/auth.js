import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import prisma from './prisma.js';
import { canonicalAccessRole, publicPerson } from './roles.js';

const SESSION_DAYS = 30;
const INVITE_DAYS = 14;
export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_LENGTH = 72;

export function passwordValidationError(password) {
  const s = typeof password === 'string' ? password : String(password || '');
  if (!s || s.length < MIN_PASSWORD_LENGTH) {
    return 'Kies een wachtwoord van minstens 8 tekens';
  }
  if (Buffer.byteLength(s, 'utf8') > MAX_PASSWORD_LENGTH) {
    return 'Wachtwoord mag maximaal 72 tekens zijn';
  }
  return null;
}

export const SESSION_COOKIE_NAME = 'vvl_session';
const TOKEN_HASH_PREFIX = 'sha256:';
const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function isHashedToken(value) {
  return (
    typeof value === 'string' &&
    value.startsWith(TOKEN_HASH_PREFIX) &&
    value.length === TOKEN_HASH_PREFIX.length + 64
  );
}

export function hashToken(rawToken) {
  if (!rawToken || typeof rawToken !== 'string') return '';
  const digest = crypto.createHash('sha256').update(rawToken).digest('hex');
  return `${TOKEN_HASH_PREFIX}${digest}`;
}

export function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (!key) continue;
    const rawVal = part.slice(idx + 1).trim();
    try {
      out[key] = decodeURIComponent(rawVal);
    } catch {
      out[key] = rawVal;
    }
  }
  return out;
}

export function isSecureRequest(req) {
  if (process.env.NODE_ENV === 'production') return true;
  if (req?.secure) return true;
  const xfProto = String(req?.headers?.['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  return xfProto === 'https';
}

export function setSessionCookie(req, res, rawToken) {
  if (!rawToken || !res) return;
  const maxAge = SESSION_DAYS * 24 * 60 * 60;
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(rawToken)}`,
    'Path=/',
    `Max-Age=${maxAge}`,
    'HttpOnly',
    'SameSite=Lax',
  ];
  if (isSecureRequest(req)) parts.push('Secure');
  res.append('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(req, res) {
  if (!res) return;
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'Max-Age=0',
    'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
    'HttpOnly',
    'SameSite=Lax',
  ];
  if (isSecureRequest(req)) parts.push('Secure');
  res.append('Set-Cookie', parts.join('; '));
}

export function extractSessionToken(req) {
  const cookies = parseCookies(req?.headers?.cookie);
  const cookieToken = cookies[SESSION_COOKIE_NAME];
  if (cookieToken) return { token: cookieToken, source: 'cookie' };
  const header = req?.headers?.authorization || '';
  if (header.startsWith('Bearer ')) {
    const bearerToken = header.slice(7).trim();
    if (bearerToken) return { token: bearerToken, source: 'bearer' };
  }
  return { token: null, source: null };
}

function normalizeOrigin(value) {
  if (!value || typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed === 'null') return null;
  try {
    return new URL(trimmed).origin.toLowerCase();
  } catch {
    return null;
  }
}

function allowedOriginsForRequest(req) {
  const allowed = new Set();
  const hostHeader = String(req?.headers?.['x-forwarded-host'] || req?.headers?.host || '')
    .split(',')[0]
    .trim();
  if (hostHeader) {
    allowed.add(`http://${hostHeader.toLowerCase()}`);
    allowed.add(`https://${hostHeader.toLowerCase()}`);
  }
  const configured = [
    ...(process.env.CORS_ORIGIN ? process.env.CORS_ORIGIN.split(',') : []),
    process.env.APP_URL || '',
  ];
  for (const entry of configured) {
    const origin = normalizeOrigin(entry);
    if (origin) allowed.add(origin);
  }
  if (process.env.NODE_ENV !== 'production') {
    allowed.add('http://localhost:5173');
    allowed.add('http://127.0.0.1:5173');
  }
  return allowed;
}

/**
 * CSRF-bescherming voor cookie-geauthenticeerde schrijfverzoeken.
 * SameSite=Lax blokkeert cross-site POST-formulieren al; deze Origin/Referer-check
 * sluit overige cross-origin mutaties af zonder Bearer-API-clients of file uploads te breken.
 */
export function csrfProtection(req, res, next) {
  if (!MUTATING_METHODS.has(req.method)) return next();
  const cookies = parseCookies(req?.headers?.cookie);
  if (!cookies[SESSION_COOKIE_NAME]) return next();

  const allowed = allowedOriginsForRequest(req);
  const rawOrigin = req.headers.origin;
  if (rawOrigin !== undefined) {
    const origin = normalizeOrigin(rawOrigin);
    if (!origin || !allowed.has(origin)) {
      return res.status(403).json({ error: 'Ongeldige herkomst van verzoek (CSRF-bescherming)' });
    }
    return next();
  }

  const rawReferer = req.headers.referer;
  if (rawReferer !== undefined) {
    const refOrigin = normalizeOrigin(rawReferer);
    if (!refOrigin || !allowed.has(refOrigin)) {
      return res.status(403).json({ error: 'Ongeldige herkomst van verzoek (CSRF-bescherming)' });
    }
    return next();
  }

  if (process.env.NODE_ENV === 'production' && !req.headers['x-requested-with']) {
    return res.status(403).json({ error: 'Herkomst van verzoek ontbreekt (CSRF-bescherming)' });
  }
  return next();
}

export function createInviteToken() {
  return crypto.randomBytes(24).toString('hex');
}

export function createSessionToken() {
  return crypto.randomBytes(32).toString('hex');
}

export function inviteExpiry() {
  const d = new Date();
  d.setDate(d.getDate() + INVITE_DAYS);
  return d;
}

export function sessionExpiry() {
  const d = new Date();
  d.setDate(d.getDate() + SESSION_DAYS);
  return d;
}

export async function hashPassword(password) {
  return bcrypt.hash(password, 10);
}

export async function verifyPassword(password, hash) {
  return bcrypt.compare(password, hash);
}

let dummyPasswordHash;
async function dummyHash() {
  if (!dummyPasswordHash) {
    dummyPasswordHash = await hashPassword('timing-dummy');
  }
  return dummyPasswordHash;
}

/** Altijd bcrypt-vergelijking (geen timing-leak of e-mail bestaat wel/niet). */
export async function passwordMatches(password, person) {
  const hash =
    person?.active && person.passwordHash ? person.passwordHash : await dummyHash();
  const ok = await verifyPassword(password, hash);
  return Boolean(ok && person?.active && person.passwordHash);
}

export function inviteLink(token, baseUrl) {
  const base = (baseUrl || process.env.APP_URL || 'http://localhost:5173').replace(/\/$/, '');
  return `${base}/uitnodiging/${token}`;
}

export async function createSession(personId) {
  const token = createSessionToken();
  await prisma.session.create({
    data: {
      token: hashToken(token),
      personId,
      expiresAt: sessionExpiry(),
    },
  });
  return token;
}

export async function findSessionByToken(rawToken) {
  if (!rawToken || typeof rawToken !== 'string' || isHashedToken(rawToken)) {
    return null;
  }
  const hashed = hashToken(rawToken);
  const hashedSession = await prisma.session.findUnique({
    where: { token: hashed },
    include: { person: { include: { team: true } } },
  });
  if (hashedSession) {
    return { session: hashedSession, wasLegacy: false };
  }

  // Graceful dual-read voor bestaande plaintext sessies van vóór deploy
  const legacySession = await prisma.session.findUnique({
    where: { token: rawToken },
    include: { person: { include: { team: true } } },
  });
  if (!legacySession) return null;

  if (legacySession.expiresAt >= new Date() && legacySession.person?.active) {
    await prisma.session
      .update({
        where: { id: legacySession.id },
        data: { token: hashed },
      })
      .catch(() => {});
    legacySession.token = hashed;
  }

  return { session: legacySession, wasLegacy: true };
}

export async function findPersonByResetToken(rawToken) {
  if (!rawToken || typeof rawToken !== 'string' || isHashedToken(rawToken)) {
    return null;
  }
  const byHash = await prisma.person.findUnique({
    where: { passwordResetToken: hashToken(rawToken) },
  });
  if (byHash) return byHash;
  return prisma.person.findUnique({
    where: { passwordResetToken: rawToken },
  });
}

export async function findPersonByInviteToken(rawToken) {
  if (!rawToken || typeof rawToken !== 'string' || isHashedToken(rawToken)) {
    return null;
  }
  const byHash = await prisma.person.findUnique({
    where: { inviteToken: hashToken(rawToken) },
  });
  if (byHash) return byHash;
  return prisma.person.findUnique({
    where: { inviteToken: rawToken },
  });
}

export async function getSessionFromRequest(req) {
  const { token, source } = extractSessionToken(req);
  if (!token) return null;

  const found = await findSessionByToken(token);
  const session = found?.session;
  if (!session || session.expiresAt < new Date()) {
    if (session) await prisma.session.delete({ where: { id: session.id } }).catch(() => {});
    return null;
  }
  if (!session.person.active) return null;
  return {
    session,
    person: session.person,
    source,
    rawToken: token,
    wasLegacy: Boolean(found?.wasLegacy),
  };
}

export async function getPersonFromRequest(req) {
  const auth = await getSessionFromRequest(req);
  return auth?.person ?? null;
}

export function requireAuth(handler) {
  return async (req, res, next) => {
    try {
      const auth = await getSessionFromRequest(req);
      if (!auth) {
        return res.status(401).json({ error: 'Je bent niet ingelogd' });
      }
      req.person = auth.person;
      req.sessionId = auth.session.id;
      req.authSource = auth.source;
      req.rawSessionToken = auth.rawToken;
      return handler(req, res, next);
    } catch (err) {
      next(err);
    }
  };
}

export function requireRole(...roles) {
  return (handler) =>
    requireAuth(async (req, res, next) => {
      const personRole = canonicalAccessRole(req.person.role);
      const allowed = new Set(roles.map(canonicalAccessRole));
      if (!allowed.has(personRole)) {
        return res.status(403).json({ error: 'Je hebt hier geen toegang toe' });
      }
      return handler(req, res, next);
    });
}

export { publicPerson };
