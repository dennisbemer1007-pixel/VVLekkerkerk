import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import multer from 'multer';
import { resolveDataDir } from './dataDir.js';
import { requireAuth } from './auth.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDir = resolveDataDir();
export const UPLOADS_DIR = dataDir
  ? path.join(dataDir, 'uploads')
  : path.join(__dirname, '../../../uploads');
export const PHOTOS_DIR = path.join(UPLOADS_DIR, 'photos');

export function ensureUploadDirs() {
  fs.mkdirSync(PHOTOS_DIR, { recursive: true });
}

const ALLOWED_EXT = ['.jpg', '.jpeg', '.png', '.webp'];

const storage = multer.diskStorage({
  destination: (_req, file, cb) => {
    ensureUploadDirs();
    cb(null, PHOTOS_DIR);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase() || '.jpg';
    const safe = ALLOWED_EXT.includes(ext) ? ext : '.jpg';
    const rand = crypto.randomBytes(16).toString('hex');
    cb(null, `p-${rand}${safe}`);
  },
});

function fileFilter(_req, file, cb) {
  const ext = path.extname(file.originalname).toLowerCase();
  if (!file.mimetype.startsWith('image/') || !ALLOWED_EXT.includes(ext)) {
    return cb(new Error('Alleen JPG, PNG of WebP zijn toegestaan'));
  }
  cb(null, true);
}

export const photoUpload = multer({
  storage,
  fileFilter,
  limits: { fileSize: 3 * 1024 * 1024 },
});

export function publicPhotoPath(filename) {
  return `/uploads/photos/${filename}`;
}

/** Database-back-ups en andere niet-foto's horen niet via /uploads bereikbaar te zijn. */
const UNSAFE_UPLOAD = /\.(db|sqlite|sqlite3|env|bak|sql|log|json|zip)($|\?)/i;

export function isUnsafeUploadPath(urlPath) {
  const value = String(urlPath || '');
  if (value.includes('..') || value.includes('\\') || value.includes('\0')) return true;
  return UNSAFE_UPLOAD.test(value);
}

/** Controleer echte bestandsbytes (niet alleen de extensie). */
export function assertImageMagic(filePath) {
  const fd = fs.openSync(filePath, 'r');
  const buf = Buffer.alloc(16);
  try {
    fs.readSync(fd, buf, 0, 16, 0);
  } finally {
    fs.closeSync(fd);
  }
  const jpeg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  const png =
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  const webp =
    buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP';
  if (!jpeg && !png && !webp) {
    const err = new Error('Bestand is geen geldige JPG, PNG of WebP');
    err.status = 400;
    throw err;
  }
}

const SAFE_PHOTO_FILENAME = /^[a-zA-Z0-9_-]+\.(jpg|jpeg|png|webp)$/i;

/** Alleen veilige afbeeldingsnamen zonder pad-scheidingstekens of traversal. */
export function isSafePhotoFilename(filename) {
  const value = String(filename || '');
  if (!value || value !== path.basename(value)) return false;
  if (value.includes('..') || value.includes('/') || value.includes('\\') || value.includes('\0')) {
    return false;
  }
  return SAFE_PHOTO_FILENAME.test(value);
}

/** Los een pasfoto veilig op binnen PHOTOS_DIR; geeft null terug bij ongeldig pad. */
export function resolvePhotoPath(filename) {
  if (!isSafePhotoFilename(filename)) return null;
  const baseDir = path.resolve(PHOTOS_DIR);
  const resolved = path.resolve(baseDir, filename);
  if (!resolved.startsWith(`${baseDir}${path.sep}`)) return null;
  return resolved;
}

/**
 * SEC-04: Pasfoto's alleen serveren aan ingelogde gebruikers, zonder publieke cache
 * en met strikte path-traversal-beveiliging.
 */
export function createAuthenticatedPhotoHandler() {
  return requireAuth(async (req, res) => {
    const filePath = resolvePhotoPath(req.params.filename);
    if (!filePath) return res.status(404).end();
    try {
      const stat = fs.statSync(filePath);
      if (!stat.isFile()) return res.status(404).end();
    } catch {
      return res.status(404).end();
    }
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.sendFile(filePath);
  });
}
