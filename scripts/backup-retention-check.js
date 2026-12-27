/**
 * Unit-tests voor AVG-06 back-upretentie (pruneOldBackups in src/backend/lib/liveDeploy.js).
 * Werkt volledig geïsoleerd in een tijdelijke map in os.tmpdir() die altijd wordt opgeruimd.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  BACKUP_FILE_PATTERN,
  DEFAULT_BACKUP_KEEP_COUNT,
  DEFAULT_BACKUP_MAX_AGE_DAYS,
  DEFAULT_BACKUP_MIN_KEEP,
  pruneOldBackups,
} from '../src/backend/lib/liveDeploy.js';

let pass = 0;
let fail = 0;

function assert(name, ok, detail = '') {
  if (ok) {
    pass += 1;
    console.log(`PASS  ${name}`);
  } else {
    fail += 1;
    console.error(`FAIL  ${name}${detail ? ': ' + detail : ''}`);
  }
}

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 27, 12, 0, 0);

function makeBackupFile(dir, isoStamp, ageDays, { withWal = false } = {}) {
  const name = `vvl-${isoStamp}.db`;
  const full = path.join(dir, name);
  fs.writeFileSync(full, 'sqlite-dummy');
  const t = new Date(NOW - ageDays * DAY_MS);
  fs.utimesSync(full, t, t);
  if (withWal) {
    fs.writeFileSync(full + '-wal', 'wal-dummy');
    fs.writeFileSync(full + '-shm', 'shm-dummy');
    fs.utimesSync(full + '-wal', t, t);
    fs.utimesSync(full + '-shm', t, t);
  }
  return name;
}

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vvl-backup-ret-'));

try {
  // 1. Bestandsnaampatroon herkent echte backups en negeert andere bestanden
  assert(
    'patroon matcht standaard backupnaam met ms + Z',
    BACKUP_FILE_PATTERN.test('vvl-2026-12-27T12-00-00-000Z.db'),
  );
  assert(
    'patroon negeert willekeurige .db-bestanden',
    !BACKUP_FILE_PATTERN.test('demo.db') && !BACKUP_FILE_PATTERN.test('other-2026-12-27.db'),
  );
  assert(
    'patroon negeert sidecar-bestanden direct',
    !BACKUP_FILE_PATTERN.test('vvl-2026-12-27T12-00-00-000Z.db-wal'),
  );

  // 2. Niet-bestaande map faalt netjes zonder crash
  const missingRes = pruneOldBackups(path.join(tmpRoot, 'bestaat-niet'), { nowMs: NOW });
  assert(
    'niet-bestaande backup-map geeft 0/0 zonder fout',
    missingRes.kept === 0 && missingRes.deleted === 0 && missingRes.errors.length === 0,
  );

  // 3. Aantallimiet: 18 recente backups -> nieuwste 14 bewaard, oudste 4 verwijderd (+ wal/shm)
  const dirCount = path.join(tmpRoot, 'count');
  fs.mkdirSync(dirCount);
  for (let i = 0; i < 18; i += 1) {
    const day = String(10 + i).padStart(2, '0');
    makeBackupFile(dirCount, `2026-12-${day}T08-00-00-000Z`, 18 - i, { withWal: i === 0 });
  }
  const resCount = pruneOldBackups(dirCount, { nowMs: NOW });
  assert(
    'standaard keepCount (14) bewaart 14 en verwijdert 4 oudste',
    resCount.kept === DEFAULT_BACKUP_KEEP_COUNT &&
      resCount.deleted === 4 &&
      resCount.errors.length === 0,
    JSON.stringify(resCount),
  );
  assert(
    'wal/shm sidecar-bestanden van verwijderde backup worden mee opgeruimd',
    !fs.existsSync(path.join(dirCount, 'vvl-2026-12-10T08-00-00-000Z.db-wal')) &&
      !fs.existsSync(path.join(dirCount, 'vvl-2026-12-10T08-00-00-000Z.db-shm')),
  );

  // 4. Leeftijdslimiet (>30 dagen): 4 recente + 6 oude -> 4 recente bewaard, 6 oude verwijderd
  const dirAge = path.join(tmpRoot, 'age');
  fs.mkdirSync(dirAge);
  for (let i = 1; i <= 4; i += 1) {
    makeBackupFile(dirAge, `2026-12-2${i}T08-00-00-000Z`, 5 - i);
  }
  for (let i = 1; i <= 6; i += 1) {
    makeBackupFile(dirAge, `2026-10-0${i}T08-00-00-000Z`, 60 - i);
  }
  const resAge = pruneOldBackups(dirAge, { nowMs: NOW });
  assert(
    'backups ouder dan 30 dagen worden verwijderd terwijl recente behouden blijven',
    resAge.kept === 4 && resAge.deleted === 6 && resAge.maxAgeDays === DEFAULT_BACKUP_MAX_AGE_DAYS,
    JSON.stringify(resAge),
  );

  // 5. Ondergrens (minKeep = 3): als ALLE 5 backups >30 dagen oud zijn, blijven de nieuwste 3 staan
  const dirFloor = path.join(tmpRoot, 'floor');
  fs.mkdirSync(dirFloor);
  for (let i = 1; i <= 5; i += 1) {
    makeBackupFile(dirFloor, `2026-09-0${i}T08-00-00-000Z`, 90 - i);
  }
  const resFloor = pruneOldBackups(dirFloor, { nowMs: NOW });
  assert(
    'bewaart ALTIJD minstens 3 nieuwste backups ook als alles ouder dan 30 dagen is',
    resFloor.kept === DEFAULT_BACKUP_MIN_KEEP && resFloor.deleted === 2,
    JSON.stringify(resFloor),
  );
  assert(
    'de 3 nieuwste backups bestaan nog op schijf',
    fs.existsSync(path.join(dirFloor, 'vvl-2026-09-05T08-00-00-000Z.db')) &&
      fs.existsSync(path.join(dirFloor, 'vvl-2026-09-04T08-00-00-000Z.db')) &&
      fs.existsSync(path.join(dirFloor, 'vvl-2026-09-03T08-00-00-000Z.db')) &&
      !fs.existsSync(path.join(dirFloor, 'vvl-2026-09-01T08-00-00-000Z.db')),
  );

  // 6. Niet-gerelateerde bestanden en mappen worden NOOIT aangeraakt
  const dirSafe = path.join(tmpRoot, 'safe');
  fs.mkdirSync(dirSafe);
  fs.writeFileSync(path.join(dirSafe, 'notes.txt'), 'blijft staan');
  fs.writeFileSync(path.join(dirSafe, 'manual-backup.db'), 'blijft staan');
  fs.mkdirSync(path.join(dirSafe, 'vvl-2020-01-01T00-00-00-000Z.db')); // map met backupnaam
  for (let i = 1; i <= 5; i += 1) {
    makeBackupFile(dirSafe, `2026-08-0${i}T08-00-00-000Z`, 120 - i);
  }
  const resSafe = pruneOldBackups(dirSafe, { nowMs: NOW });
  assert(
    'laat niet-backupbestanden en mappen volledig ongemoeid',
    resSafe.deleted === 2 &&
      fs.existsSync(path.join(dirSafe, 'notes.txt')) &&
      fs.existsSync(path.join(dirSafe, 'manual-backup.db')) &&
      fs.statSync(path.join(dirSafe, 'vvl-2020-01-01T00-00-00-000Z.db')).isDirectory(),
  );

  // 7. Configuratie via omgevingsvariabelen BACKUP_KEEP_COUNT en BACKUP_MAX_AGE_DAYS
  const dirEnv = path.join(tmpRoot, 'env');
  fs.mkdirSync(dirEnv);
  for (let i = 1; i <= 8; i += 1) {
    makeBackupFile(dirEnv, `2026-12-0${i}T08-00-00-000Z`, 20 - i);
  }
  const prevKeep = process.env.BACKUP_KEEP_COUNT;
  const prevAge = process.env.BACKUP_MAX_AGE_DAYS;
  try {
    process.env.BACKUP_KEEP_COUNT = '5';
    process.env.BACKUP_MAX_AGE_DAYS = '15';
    const resEnv = pruneOldBackups(dirEnv, { nowMs: NOW });
    assert(
      'respecteert BACKUP_KEEP_COUNT en BACKUP_MAX_AGE_DAYS uit env',
      resEnv.keepCount === 5 && resEnv.maxAgeDays === 15 && resEnv.kept === 4 && resEnv.deleted === 4,
      JSON.stringify(resEnv),
    );
  } finally {
    if (prevKeep === undefined) delete process.env.BACKUP_KEEP_COUNT;
    else process.env.BACKUP_KEEP_COUNT = prevKeep;
    if (prevAge === undefined) delete process.env.BACKUP_MAX_AGE_DAYS;
    else process.env.BACKUP_MAX_AGE_DAYS = prevAge;
  }
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}

console.log(`\nbackup-retention-check: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
