/**
 * Startscript voor Render.
 * - Zet SQLite op DATA_DIR (vaste schijf) als die gezet is
 * - Back-upt de live database vóór schemawijzigingen
 * - Past alleen de additieve SQL-migraties voor toernooien en scheidsrechters toe
 * - Schema alleen via additieve SQL; geen tabellen herbouwen
 * - Laadt demo-data alleen als SEED_DEMO=true en de database leeg is
 */
import { execSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { ensureDataDir, sqliteUrlForDataDir } from '../src/backend/lib/dataDir.js';
import {
  applyNamedMigrationsOnce,
  backupDirFor,
  backupSqlite,
  pruneOldBackups,
  inspectMail,
  resolveLiveDbFile,
  writeDeployStatus,
  deployStateDir,
  TOURNAMENT_MIGRATION,
  REFEREE_MIGRATION,
  CALENDAR_MIGRATION,
  CHANTAL_MIGRATION,
  CHANTAL3_MIGRATION,
  CHANTAL5_MIGRATION,
  TEAM_DUTIES_MANUAL_MIGRATION,
} from '../src/backend/lib/liveDeploy.js';
import {
  repairAccidentalWeekendTeams,
  repairJoOYouthDuplicates,
  repairMoOWrongMerges,
  repairSeniorConditionTeamRules,
  unlinkGuardianCopiedTeam,
  deactivateDuplicateServices,
  deactivateOrphanAutoServices,
  removeStrayMidnightBarServices,
} from '../src/backend/lib/liveRepairs.js';
import { repairAccidentalActivityPlanningSync } from '../src/backend/lib/activityPlanningRepair.js';
import {
  repairUnpublishedAutoDraftFlags,
  repairUnpublishedAutoServices,
} from '../src/backend/lib/unpublishedAutoRepair.js';
import { repairOrphanNoShows } from '../src/backend/lib/orphanNoShowRepair.js';
import { repairPublishedPeriodDrafts } from '../src/backend/lib/publishedDraftRepair.js';
import {
  repairWeekdayTeamDuties,
  undoWeekdayTeamDutyStrip,
} from '../src/backend/lib/weekdayTeamDutyRepair.js';
import { trySyncPlanningFromMatches } from '../src/backend/lib/proposePlanning.js';
import { restoreMissingSecondPlanningServices } from '../src/backend/lib/restoreMissingSecondPlanning.js';
import { isRoundPublishedForVolunteers } from '../src/backend/lib/planningPeriod.js';
import { getActiveRound } from '../src/backend/lib/planningRounds.js';
import { toIsoDate } from '../src/backend/lib/dates.js';
import { ensureSaturdayKitchenLateRule, ensureStandardSaturdayBarRules } from '../src/backend/lib/clubDefaults.js';
import {
  compareBackupToLive,
  incidentBackupPath,
  publicServiceDiff,
  restoreProtectedServices,
  shouldAttemptIncidentRestore,
} from '../src/backend/lib/serviceDiff.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');

process.env.NODE_ENV = process.env.NODE_ENV || 'production';
process.env.SEED_DEMO = process.env.SEED_DEMO ?? 'false';
process.env.TRUST_PROXY = process.env.TRUST_PROXY ?? '1';

ensureDataDir();
if (process.env.DATA_DIR) {
  process.env.DATABASE_URL = sqliteUrlForDataDir();
} else if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL = 'file:./demo.db';
}

// Publieke URL voor mails/agenda (geen trailing slash).
const CANONICAL_APP_URL = 'https://planning.vvlekkerkerk.nl';
if (process.env.APP_URL) {
  process.env.APP_URL = process.env.APP_URL.replace(/\/$/, '');
} else {
  process.env.APP_URL = CANONICAL_APP_URL;
}

if (!process.env.CORS_ORIGIN && process.env.APP_URL) {
  process.env.CORS_ORIGIN = process.env.APP_URL;
}

// Demo mag een eenvoudig wachtwoord: voorkom crash van ensureAdmin
if (process.env.SEED_DEMO === 'true' && !process.env.ADMIN_PASSWORD) {
  process.env.ADMIN_PASSWORD = 'demo-test-2026';
}

console.log('[render-start] DATABASE_URL=', process.env.DATABASE_URL);
console.log('[render-start] SEED_DEMO=', process.env.SEED_DEMO);
console.log('[render-start] APP_URL=', process.env.APP_URL || '(niet gezet)');
console.log('[render-start] MAIL_SECRET=', process.env.MAIL_SECRET ? 'gezet' : 'ONTBREEKT');
console.log(
  '[render-start] SQL-migraties (geen db push):',
  TOURNAMENT_MIGRATION,
  REFEREE_MIGRATION,
  CALENDAR_MIGRATION,
  CHANTAL_MIGRATION,
  CHANTAL3_MIGRATION,
  CHANTAL5_MIGRATION,
  TEAM_DUTIES_MANUAL_MIGRATION,
);

const dbFile = resolveLiveDbFile(root);
if (process.env.DATA_DIR && (!dbFile || !fs.existsSync(dbFile))) {
  console.error('[render-start] Geen database op de schijf (%s). Stoppen om dataverlies te voorkomen.', dbFile);
  process.exit(1);
}

console.log('[render-start] prisma generate (geen db push)');
execSync('npx prisma generate --schema=src/backend/prisma/schema.prisma', {
  cwd: root,
  stdio: 'inherit',
  env: process.env,
});

const { default: prisma } = await import('../src/backend/lib/prisma.js');
const stateDir = deployStateDir(dbFile);

let backup = null;
if (dbFile && fs.existsSync(dbFile)) {
  backup = await backupSqlite(prisma, dbFile, backupDirFor(dbFile));
  console.log('[render-start] Backup: %s (%s bytes)', backup.path, backup.bytes);
  if (!fs.existsSync(backup.path)) {
    console.error('[render-start] Backupbestand ontbreekt na schrijven.');
    process.exit(1);
  }
  try {
    const prune = pruneOldBackups(backupDirFor(dbFile));
    console.log(
      '[render-start] Backup-retentie: %s bewaard, %s verwijderd (max %s stuks / %s dagen, min %s)',
      prune.kept,
      prune.deleted,
      prune.keepCount,
      prune.maxAgeDays,
      prune.minKeep,
    );
    if (prune.errors.length > 0) {
      console.warn('[render-start] Backup-retentie waarschuwingen:', JSON.stringify(prune.errors));
    }
  } catch (err) {
    console.warn('[render-start] Backup-retentie overgeslagen:', err.message);
  }
} else {
  console.warn('[render-start] Geen bestaand SQLite-bestand — backup overgeslagen');
}

const personsBefore = await prisma.person.count();
const servicesBefore = await prisma.service.count();
const enrollmentsBefore = await prisma.enrollment.count();
console.log(
  '[render-start] Voor migratie: %s diensten, %s personen, %s inschrijvingen',
  servicesBefore,
  personsBefore,
  enrollmentsBefore,
);

const migrations = await applyNamedMigrationsOnce(prisma, root, stateDir);
console.log('[render-start] Migraties:', JSON.stringify(migrations));

let weekendRepair = { merged: 0, teams: [] };
let childRepair = { unlinked: 0, people: [] };
let duplicateRepair = { deactivated: 0, items: [] };
let orphanRepair = { deactivated: 0, items: [] };
try {
  weekendRepair = await repairAccidentalWeekendTeams(prisma);
  console.log('[render-start] Weekend-teams hersteld:', JSON.stringify(weekendRepair));
} catch (err) {
  console.warn('[render-start] Weekend-teams herstel:', err.message);
}
let moOWrongMergeRepair = { repaired: 0, teams: [] };
try {
  // #59 aliaste MO per ongeluk naar O — eerst terugzetten vóór JO/O-merge.
  moOWrongMergeRepair = await repairMoOWrongMerges(prisma);
  console.log('[render-start] MO/O-foutmerge hersteld:', JSON.stringify(moOWrongMergeRepair));
} catch (err) {
  console.warn('[render-start] MO/O-foutmerge herstel:', err.message);
}
let joOYouthRepair = { merged: 0, teams: [] };
try {
  // Voor backfill: KNVB O15-1 ↔ app JO15-1 samenvoegen (nooit MO).
  joOYouthRepair = await repairJoOYouthDuplicates(prisma);
  console.log('[render-start] JO/O-jeugddubbels hersteld:', JSON.stringify(joOYouthRepair));
} catch (err) {
  console.warn('[render-start] JO/O-jeugddubbels herstel:', err.message);
}
let saturdayBarRules = { updated: 0, created: 0, retired: 0 };
try {
  // Alleen een ontbrekende zaterdagbar aanvullen. Bestaande clubregels blijven staan.
  saturdayBarRules = await ensureStandardSaturdayBarRules();
  console.log('[render-start] Zaterdag-barregels:', JSON.stringify(saturdayBarRules));
} catch (err) {
  console.warn('[render-start] Zaterdag-barregels:', err.message);
}
let kitchenLateRuleEnsure = { updated: 0, created: 0 };
try {
  // Alleen aanmaken als de keuken-laat-regel ontbreekt. Een bestaande regel niet overschrijven.
  kitchenLateRuleEnsure = await ensureSaturdayKitchenLateRule();
  console.log(
    '[render-start] Zaterdag keuken-laat-regel:',
    JSON.stringify(kitchenLateRuleEnsure),
  );
} catch (err) {
  console.warn('[render-start] Zaterdag keuken-laat-regel:', err.message);
}
let seniorConditionRepair = { updated: 0 };
try {
  seniorConditionRepair = await repairSeniorConditionTeamRules(prisma);
  console.log(
    '[render-start] Senior-voorwaardeteams hersteld:',
    JSON.stringify(seniorConditionRepair),
  );
} catch (err) {
  console.warn('[render-start] Senior-voorwaardeteams herstel:', err.message);
}
try {
  childRepair = await unlinkGuardianCopiedTeam(prisma);
  console.log('[render-start] Kinderen los van coordinator-team:', JSON.stringify(childRepair));
} catch (err) {
  console.warn('[render-start] Kinderen-herstel:', err.message);
}
try {
  duplicateRepair = await deactivateDuplicateServices(prisma);
  console.log('[render-start] Dubbele diensten inactief:', JSON.stringify(duplicateRepair));
} catch (err) {
  console.warn('[render-start] Dubbele-diensten herstel:', err.message);
}
try {
  orphanRepair = await deactivateOrphanAutoServices(prisma);
  console.log('[render-start] Wees-auto-diensten inactief:', JSON.stringify(orphanRepair));
} catch (err) {
  console.warn('[render-start] Wees-auto-diensten herstel:', err.message);
}

let activityPlanningRepair = { already: false };
try {
  activityPlanningRepair = await repairAccidentalActivityPlanningSync(prisma, { stateDir });
  console.log('[render-start] Jaarplanning-sync opruimen:', JSON.stringify(activityPlanningRepair));
} catch (err) {
  console.warn('[render-start] Jaarplanning-sync opruimen:', err.message);
}

let unpublishedAutoRepair = { already: false };
try {
  unpublishedAutoRepair = await repairUnpublishedAutoServices(prisma, { stateDir });
  console.log('[render-start] Ongepubliceerde AUTO-diensten opruimen:', JSON.stringify(unpublishedAutoRepair));
} catch (err) {
  console.warn('[render-start] Ongepubliceerde AUTO-diensten opruimen:', err.message);
}

let unpublishedAutoDraftRepair = { already: false };
try {
  unpublishedAutoDraftRepair = await repairUnpublishedAutoDraftFlags(prisma, { stateDir });
  console.log(
    '[render-start] Ongepubliceerde AUTO-diensten als concept:',
    JSON.stringify(unpublishedAutoDraftRepair),
  );
} catch (err) {
  console.warn('[render-start] Ongepubliceerde AUTO-conceptflag:', err.message);
}

let orphanNoShowRepair = { already: false };
try {
  orphanNoShowRepair = await repairOrphanNoShows(prisma, { stateDir });
  console.log('[render-start] Wees-no-shows opruimen:', JSON.stringify(orphanNoShowRepair));
} catch (err) {
  console.warn('[render-start] Wees-no-shows opruimen:', err.message);
}

let publishedDraftRepair = { already: false };
try {
  publishedDraftRepair = await repairPublishedPeriodDrafts(prisma, { stateDir });
  console.log(
    '[render-start] Gepubliceerde diensten uit concept:',
    JSON.stringify(publishedDraftRepair),
  );
} catch (err) {
  console.warn('[render-start] Gepubliceerde diensten uit concept:', err.message);
}

// #70 stripte per ongeluk weekdag-teamplekken; niet meer strippen, wél herstellen.
let weekdayTeamDutyRepair = { already: false };
try {
  weekdayTeamDutyRepair = await repairWeekdayTeamDuties(prisma, { stateDir });
  console.log(
    '[render-start] Weekdag-teamplek strip (uit):',
    JSON.stringify({
      already: weekdayTeamDutyRepair.already || false,
      removed: weekdayTeamDutyRepair.removed || 0,
      skipped: weekdayTeamDutyRepair.skipped || null,
    }),
  );
} catch (err) {
  console.warn('[render-start] Weekdag-teamplek strip:', err.message);
}
let weekdayTeamDutyUndo = { already: false };
try {
  weekdayTeamDutyUndo = await undoWeekdayTeamDutyStrip(prisma, { stateDir });
  console.log(
    '[render-start] Weekdag-teamplek herstel na #70:',
    JSON.stringify({
      already: weekdayTeamDutyUndo.already || false,
      restored: weekdayTeamDutyUndo.restored,
      skippedEnrolled: weekdayTeamDutyUndo.skippedEnrolled,
    }),
  );
} catch (err) {
  console.warn('[render-start] Weekdag-teamplek herstel:', err.message);
}

let publishedPeriodBackfill = { skipped: true };
try {
  const round = await getActiveRound(prisma);
  if (isRoundPublishedForVolunteers(round)) {
    // Expliciete from/to: maakt ontbrekende AUTO-diensten aan; MANUAL/inschrijvingen blijven.
    publishedPeriodBackfill = await trySyncPlanningFromMatches({
      from: toIsoDate(round.fromDate),
      to: toIsoDate(round.toDate),
    });
    console.log(
      '[render-start] Gepubliceerde periode bijwerken:',
      JSON.stringify({
        created: publishedPeriodBackfill.created,
        updated: publishedPeriodBackfill.updated,
        removed: publishedPeriodBackfill.removed,
        fixedEnrolled: publishedPeriodBackfill.fixedEnrolled,
        skipped: publishedPeriodBackfill.skipped,
        skippedNotPublished: publishedPeriodBackfill.skippedNotPublished,
      }),
    );
  } else {
    console.log('[render-start] Geen gepubliceerde periode — geen backfill-sync');
  }
} catch (err) {
  console.warn('[render-start] Gepubliceerde periode bijwerken:', err.message);
  publishedPeriodBackfill = { error: err.message };
}

let strayMidnightBars = { removed: 0 };
try {
  strayMidnightBars = await removeStrayMidnightBarServices(prisma);
  console.log(
    '[render-start] Losse bar 19:30–00:00 verwijderd:',
    JSON.stringify(strayMidnightBars),
  );
} catch (err) {
  console.warn('[render-start] Losse bar 19:30–00:00:', err.message);
  strayMidnightBars = { error: err.message };
}

let secondPlanningRestore = { already: false };
try {
  secondPlanningRestore = await restoreMissingSecondPlanningServices(prisma, { stateDir });
  console.log(
    '[render-start] Herstel ontbrekende diensten uit #82-backup:',
    JSON.stringify({
      already: secondPlanningRestore.already || false,
      skipped: secondPlanningRestore.skipped || false,
      reason: secondPlanningRestore.reason || null,
      restored: secondPlanningRestore.restored || 0,
      enrollments: secondPlanningRestore.enrollments || 0,
      backup: secondPlanningRestore.backup ? String(secondPlanningRestore.backup).split(/[\\/]/).pop() : null,
    }),
  );
} catch (err) {
  console.warn('[render-start] Herstel uit #82-backup:', err.message);
  secondPlanningRestore = { error: err.message };
}

const personsAfter = await prisma.person.count();
const servicesAfter = await prisma.service.count();
const enrollmentsAfter = await prisma.enrollment.count();
console.log(
  '[render-start] Na migratie: %s diensten, %s personen, %s inschrijvingen',
  servicesAfter,
  personsAfter,
  enrollmentsAfter,
);

let flags = { tournamentsEnabled: false, refereesEnabled: false, calendarEnabled: false };
try {
  const club = await prisma.clubSettings.findUnique({ where: { id: 1 } });
  flags = {
    tournamentsEnabled: Boolean(club?.tournamentsEnabled),
    refereesEnabled: Boolean(club?.refereesEnabled),
    calendarEnabled: Boolean(club?.calendarEnabled),
  };
} catch (err) {
  console.warn('[render-start] ClubSettings flags:', err.message);
}

const mail = await inspectMail(prisma);
console.log(
  '[render-start] Mail: secret=%s smtp=%s sealed=%s decrypts=%s',
  mail.secretSet ? 'ja' : 'nee',
  mail.smtpPresent ? 'ja' : 'nee',
  mail.smtpSealed ? 'ja' : 'nee',
  mail.smtpDecrypts === null ? 'n.v.t.' : mail.smtpDecrypts ? 'ja' : 'NEE',
);

const namedBackup = incidentBackupPath(stateDir);
let serviceDiff = null;
let restoreResult = { restored: [], skipped: 0 };
if (fs.existsSync(namedBackup)) {
  serviceDiff = await compareBackupToLive(prisma, namedBackup);
  console.log(
    '[render-start] Dienst-diff: backup=%s live=%s ontbreekt=%s personen=%s handmatig=%s leeg-auto=%s',
    serviceDiff.backupCount,
    serviceDiff.liveCount,
    serviceDiff.missing?.length || 0,
    serviceDiff.withPerson,
    serviceDiff.manual,
    serviceDiff.emptyAuto,
  );
  if (shouldAttemptIncidentRestore(serviceDiff)) {
    try {
      restoreResult = await restoreProtectedServices(prisma, namedBackup, serviceDiff);
      console.log('[render-start] Hersteld: %s', restoreResult.restored.join(','));
      if (restoreResult.skippedFk?.length) {
        console.warn('[render-start] Overgeslagen FK:', JSON.stringify(restoreResult.skippedFk));
      }
    } catch (err) {
      console.warn('[render-start] Dienst-herstel niet fataal:', err.message);
      restoreResult = {
        restored: [],
        skipped: serviceDiff.missing?.length || 0,
        error: err.message,
      };
    }
  } else {
    console.log(
      '[render-start] Geen massaal incident-herstel (live=%s backup=%s personen=%s handmatig=%s)',
      serviceDiff.liveCount,
      serviceDiff.backupCount,
      serviceDiff.withPerson,
      serviceDiff.manual,
    );
  }
} else {
  console.warn('[render-start] Incident-backup ontbreekt:', namedBackup);
}

const publicDiff = publicServiceDiff(serviceDiff, restoreResult);
if (publicDiff) {
  const reportJson = JSON.stringify(publicDiff, null, 2);
  fs.writeFileSync(path.join(stateDir, 'service-diff-report.json'), reportJson);
  const incidentReport = path.join(stateDir, 'service-diff-incident.json');
  if (!fs.existsSync(incidentReport)) fs.writeFileSync(incidentReport, reportJson);
}

const statusFile = writeDeployStatus(stateDir, {
  at: new Date().toISOString(),
  backupExists: Boolean(backup?.exists),
  backupBytes: backup?.bytes ?? null,
  backupFile: backup?.path ? path.basename(backup.path) : null,
  counts: {
    personsBefore,
    servicesBefore,
    enrollmentsBefore,
    personsAfter,
    servicesAfter,
    enrollmentsAfter,
    personsNow: await prisma.person.count(),
    servicesNow: await prisma.service.count(),
    enrollmentsNow: await prisma.enrollment.count(),
  },
  migrations,
  repairs: {
    weekendTeams: weekendRepair,
    moOWrongMerges: moOWrongMergeRepair,
    joOYouthTeams: joOYouthRepair,
    saturdayBarRules,
    kitchenLateRule: kitchenLateRuleEnsure,
    strayMidnightBars,
    seniorConditionTeams: seniorConditionRepair,
    guardianChildren: childRepair,
    duplicateServices: duplicateRepair,
    orphanAutoServices: orphanRepair,
    activityPlanningSync: activityPlanningRepair,
    unpublishedAutoServices: unpublishedAutoRepair,
    unpublishedAutoDraftFlags: unpublishedAutoDraftRepair,
    orphanNoShows: orphanNoShowRepair,
    publishedPeriodDrafts: publishedDraftRepair,
    publishedPeriodBackfill: {
      created: publishedPeriodBackfill?.created ?? 0,
      updated: publishedPeriodBackfill?.updated ?? 0,
      removed: publishedPeriodBackfill?.removed ?? 0,
      fixedEnrolled: publishedPeriodBackfill?.fixedEnrolled ?? 0,
      skipped: publishedPeriodBackfill?.skipped ?? 0,
      error: publishedPeriodBackfill?.error || null,
    },
  },
  flags,
  mail: {
    secretSet: mail.secretSet,
    smtpPresent: mail.smtpPresent,
    smtpSealed: mail.smtpSealed,
    smtpDecrypts: mail.smtpDecrypts,
    enabled: mail.enabled,
  },
  serviceDiff: publicDiff,
});
console.log('[render-start] Status:', statusFile);

if (process.env.SEED_DEMO === 'true' && (servicesAfter === 0 || personsAfter <= 1)) {
  console.log('[render-start] Lege DB — demo-data laden…');
  execSync('node scripts/seed-mock.js', {
    cwd: root,
    stdio: 'inherit',
    env: process.env,
  });
} else {
  console.log(
    '[render-start] Bestaande data behouden (%s diensten, %s personen, %s inschrijvingen)',
    servicesAfter,
    personsAfter,
    enrollmentsAfter,
  );
}

console.log('[render-start] Server starten…');
await import('../src/backend/server.js');
