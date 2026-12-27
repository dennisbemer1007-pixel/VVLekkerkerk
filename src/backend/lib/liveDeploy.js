import fs from 'fs';
import path from 'path';
import { sqliteFilePathFromUrl, resolveDataDir } from './dataDir.js';
import { unsealSecret } from './secrets.js';

export const TOURNAMENT_MIGRATION = '20261003160000_tournaments';
export const REFEREE_MIGRATION = '20261003180000_referees';
export const CALENDAR_MIGRATION = '20261004120000_calendar';
export const CHANTAL_MIGRATION = '20261004150000_chantal_tester';
export const CHANTAL3_MIGRATION = '20261006100000_chantal_ronde3';
export const CHANTAL5_MIGRATION = '20261009120000_chantal_herinnering_o19';
export const TEAM_DUTIES_MANUAL_MIGRATION = '20261018200000_team_duties_manual';

export const LIVE_MIGRATIONS = [
  TOURNAMENT_MIGRATION,
  REFEREE_MIGRATION,
  CALENDAR_MIGRATION,
  CHANTAL_MIGRATION,
  CHANTAL3_MIGRATION,
  CHANTAL5_MIGRATION,
  TEAM_DUTIES_MANUAL_MIGRATION,
];

export function deployStateDir(dbFile) {
  return resolveDataDir() || (dbFile ? path.dirname(dbFile) : process.cwd());
}

export function deployStatusPath(stateDir) {
  return path.join(stateDir, 'deploy-status.json');
}

export function appliedMigrationsPath(stateDir) {
  return path.join(stateDir, 'applied-migrations.json');
}

export function backupDirFor(dbFile) {
  const base = resolveDataDir() || (dbFile ? path.dirname(dbFile) : process.cwd());
  return path.join(base, 'backups');
}

export function splitSqlStatements(sql) {
  return String(sql || '')
    .split('\n')
    .filter((line) => !/^\s*--/.test(line))
    .join('\n')
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean);
}

export function isIgnorableMigrationError(message) {
  const text = String(message || '').toLowerCase();
  return (
    text.includes('duplicate column') ||
    text.includes('already exists') ||
    text.includes('duplicate column name')
  );
}

export function migrationSqlPath(root, name) {
  return path.join(root, 'src/backend/prisma/migrations', name, 'migration.sql');
}

export function resolveLiveDbFile(root, url = process.env.DATABASE_URL) {
  let dbFile = sqliteFilePathFromUrl(url);
  if (dbFile && !path.isAbsolute(dbFile)) {
    dbFile = path.join(root, dbFile.replace(/^\.\//, ''));
  }
  return dbFile || null;
}

export function readDeployStatus(stateDir) {
  const file = deployStatusPath(stateDir);
  if (!file || !fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

export function writeDeployStatus(stateDir, payload) {
  fs.mkdirSync(stateDir, { recursive: true });
  const file = deployStatusPath(stateDir);
  fs.writeFileSync(file, JSON.stringify(payload, null, 2));
  return file;
}

export async function backupSqlite(prisma, dbFile, destDir) {
  if (!dbFile || !fs.existsSync(dbFile)) {
    throw new Error('Geen SQLite-bestand om te back-uppen');
  }
  fs.mkdirSync(destDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dest = path.join(destDir, `vvl-${stamp}.db`);
  const escaped = dest.replace(/'/g, "''");
  try {
    await prisma.$executeRawUnsafe(`VACUUM INTO '${escaped}'`);
  } catch (err) {
    console.warn('[live-deploy] VACUUM INTO mislukt, kopie:', err.message);
    try {
      await prisma.$queryRawUnsafe('PRAGMA wal_checkpoint(FULL)');
    } catch {
      /* live bestand kan gelockt zijn; de kopie is dan de terugval */
    }
    fs.copyFileSync(dbFile, dest);
    for (const ext of ['-wal', '-shm']) {
      if (fs.existsSync(dbFile + ext)) fs.copyFileSync(dbFile + ext, dest + ext);
    }
  }
  if (!fs.existsSync(dest) || fs.statSync(dest).size === 0) {
    throw new Error(`Backup ontbreekt of is leeg: ${dest}`);
  }
  return {
    path: dest,
    exists: true,
    bytes: fs.statSync(dest).size,
    at: new Date().toISOString(),
  };
}

export const BACKUP_FILE_PATTERN = /^vvl-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}(?:-\d{3}Z)?\.db$/;
export const DEFAULT_BACKUP_KEEP_COUNT = 14;
export const DEFAULT_BACKUP_MAX_AGE_DAYS = 30;
export const DEFAULT_BACKUP_MIN_KEEP = 3;

function parsePositiveInt(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  const parsed = Number.parseInt(String(value), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/**
 * AVG-06: Beperk bewaartermijn van SQLite-backups.
 * - Raakt uitsluitend bestanden die matchen met BACKUP_FILE_PATTERN (nooit andere bestanden of mappen).
 * - Bewaart maximaal `keepCount` (standaard 14) meest recente backups.
 * - Verwijdert backups ouder dan `maxAgeDays` (standaard 30) dagen.
 * - Bewaart ALTIJD minstens `minKeep` (standaard 3) meest recente backups zodat er nooit 0 backups overblijven.
 * - Faalt nooit hard op I/O-fouten; rapporteert fouten in `errors`.
 */
export function pruneOldBackups(backupDir, options = {}) {
  const keepCount = parsePositiveInt(
    options.keepCount ?? process.env.BACKUP_KEEP_COUNT,
    DEFAULT_BACKUP_KEEP_COUNT,
  );
  const maxAgeDays = parsePositiveInt(
    options.maxAgeDays ?? process.env.BACKUP_MAX_AGE_DAYS,
    DEFAULT_BACKUP_MAX_AGE_DAYS,
  );
  const minKeep = Math.max(
    1,
    parsePositiveInt(options.minKeep, DEFAULT_BACKUP_MIN_KEEP),
  );
  const nowMs = typeof options.nowMs === 'number' && Number.isFinite(options.nowMs)
    ? options.nowMs
    : Date.now();
  const maxAgeMs = maxAgeDays * 24 * 60 * 60 * 1000;

  const result = {
    keepCount,
    maxAgeDays,
    minKeep,
    kept: 0,
    deleted: 0,
    deletedFiles: [],
    errors: [],
  };

  if (!backupDir || !fs.existsSync(backupDir)) {
    return result;
  }

  let dirEntries;
  try {
    dirEntries = fs.readdirSync(backupDir, { withFileTypes: true });
  } catch (err) {
    result.errors.push({ file: backupDir, message: err.message });
    return result;
  }

  const backups = [];
  for (const entry of dirEntries) {
    if (!entry.isFile()) continue;
    if (!BACKUP_FILE_PATTERN.test(entry.name)) continue;
    const fullPath = path.join(backupDir, entry.name);
    try {
      const stat = fs.statSync(fullPath);
      backups.push({ name: entry.name, path: fullPath, mtimeMs: stat.mtimeMs });
    } catch (err) {
      result.errors.push({ file: entry.name, message: err.message });
    }
  }

  // Nieuwste eerst (op mtimeMs, bij gelijke mtime op bestandsnaam aflopend)
  backups.sort((a, b) => {
    if (b.mtimeMs !== a.mtimeMs) return b.mtimeMs - a.mtimeMs;
    return b.name.localeCompare(a.name);
  });

  const effectiveKeepCount = Math.max(minKeep, keepCount);

  for (let i = 0; i < backups.length; i += 1) {
    const item = backups[i];
    const withinFloor = i < minKeep;
    const exceedsCount = i >= effectiveKeepCount;
    const tooOld = nowMs - item.mtimeMs > maxAgeMs;

    if (withinFloor || (!exceedsCount && !tooOld)) {
      result.kept += 1;
      continue;
    }

    try {
      fs.unlinkSync(item.path);
      // Eventuele -wal/-shm sidecar-bestanden uit de kopie-fallback ook opruimen
      for (const ext of ['-wal', '-shm']) {
        const sidecar = item.path + ext;
        if (fs.existsSync(sidecar)) {
          try {
            fs.unlinkSync(sidecar);
          } catch (sideErr) {
            result.errors.push({ file: item.name + ext, message: sideErr.message });
          }
        }
      }
      result.deleted += 1;
      result.deletedFiles.push(item.name);
    } catch (err) {
      result.kept += 1;
      result.errors.push({ file: item.name, message: err.message });
    }
  }

  return result;
}


export async function applySqlFile(prisma, filePath) {
  const sql = fs.readFileSync(filePath, 'utf8');
  const statements = splitSqlStatements(sql);
  let applied = 0;
  let skipped = 0;
  for (const statement of statements) {
    try {
      await prisma.$executeRawUnsafe(statement);
      applied += 1;
    } catch (err) {
      if (isIgnorableMigrationError(err.message)) {
        skipped += 1;
        continue;
      }
      throw err;
    }
  }
  return { applied, skipped, statements: statements.length };
}

export async function applyNamedMigrationsOnce(prisma, root, stateDir) {
  const stateFile = appliedMigrationsPath(stateDir);
  let state = { applied: [] };
  if (fs.existsSync(stateFile)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
      if (Array.isArray(parsed?.applied)) state = parsed;
    } catch {
      state = { applied: [] };
    }
  }
  const results = {};
  for (const name of LIVE_MIGRATIONS) {
    if (state.applied.includes(name)) {
      results[name] = { already: true };
      continue;
    }
    const file = migrationSqlPath(root, name);
    if (!fs.existsSync(file)) {
      throw new Error(`Migratie ontbreekt: ${file}`);
    }
    results[name] = await applySqlFile(prisma, file);
    state.applied.push(name);
  }
  fs.mkdirSync(stateDir, { recursive: true });
  fs.writeFileSync(
    stateFile,
    JSON.stringify({ applied: state.applied, at: new Date().toISOString() }, null, 2),
  );
  return results;
}

/** Draai de additieve SQL nog een keer. Bestaande kolommen en tabellen blijven staan. */
export async function applyLiveMigrations(prisma, root) {
  const results = {};
  for (const name of LIVE_MIGRATIONS) {
    const file = migrationSqlPath(root, name);
    if (!fs.existsSync(file)) {
      throw new Error(`Migratie ontbreekt: ${file}`);
    }
    results[name] = await applySqlFile(prisma, file);
  }
  return results;
}

export async function inspectMail(prisma) {
  const secretSet = Boolean(process.env.MAIL_SECRET);
  let row = null;
  try {
    row = await prisma.mailSettings.findUnique({ where: { id: 1 } });
  } catch {
    return {
      secretSet,
      smtpPresent: false,
      smtpSealed: false,
      smtpDecrypts: null,
      fromEmail: '',
      user: '',
      enabled: false,
    };
  }
  const stored = row?.password || '';
  const smtpPresent = Boolean(stored);
  const smtpSealed = stored.startsWith('enc:v1:');
  let smtpDecrypts = null;
  if (smtpPresent) {
    try {
      const plain = unsealSecret(stored);
      smtpDecrypts = smtpSealed ? Boolean(plain) : true;
    } catch {
      smtpDecrypts = false;
    }
  }
  return {
    secretSet,
    smtpPresent,
    smtpSealed,
    smtpDecrypts,
    fromEmail: row?.fromEmail || '',
    user: row?.user || '',
    enabled: Boolean(row?.enabled),
  };
}
