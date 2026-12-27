/**
 * Tijdelijke geïsoleerde SQLite-database in os.tmpdir() voor API- en regressietests.
 * Raakt nooit een lokale dev.db of productiedatabase.
 */
import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export function removeSqliteFiles(dbPath) {
  for (const ext of ['', '-wal', '-shm', '-journal']) {
    const file = dbPath + ext;
    try {
      if (fs.existsSync(file)) fs.unlinkSync(file);
    } catch {
      /* opruimen best-effort */
    }
  }
}

export function createTempTestDb(prefix = 'test') {
  const dbPath = path.join(
    os.tmpdir(),
    `vvl-${prefix}-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.db`,
  );
  const databaseUrl = `file:${dbPath}`;
  const env = {
    ...process.env,
    DATABASE_URL: databaseUrl,
    DATA_DIR: '',
    NODE_ENV: 'test',
  };
  const push = spawnSync(
    process.execPath,
    [
      path.join(root, 'node_modules/prisma/build/index.js'),
      'db',
      'push',
      '--schema=src/backend/prisma/schema.prisma',
      '--skip-generate',
      '--accept-data-loss',
    ],
    { cwd: root, env, encoding: 'utf8' },
  );
  if (push.status !== 0) {
    removeSqliteFiles(dbPath);
    throw new Error(`Prisma schema init voor test-DB mislukt:\n${push.stdout}\n${push.stderr}`);
  }
  return {
    dbPath,
    databaseUrl,
    cleanup() {
      removeSqliteFiles(dbPath);
    },
  };
}
