/**
 * Local Firebase Admin SDK utility for setting custom claims and seeding Firestore.
 *
 * IMPORTANT:
 * - Run this script ONLY on your local machine — never commit service account keys.
 * - Export GOOGLE_APPLICATION_CREDENTIALS pointing to a key file stored OUTSIDE this repo.
 * - Install firebase-admin locally outside package.json (or via --no-save):
 *     npm install --no-save firebase-admin
 *
 * Examples:
 *   # Grant admin=true to an existing Firebase Auth user:
 *   npx tsx scripts/admin-claims-and-seed.ts set-admin --email admin@example.com
 *
 *   # Grant meterId claim to a consumer (optionally creating the user):
 *   npx tsx scripts/admin-claims-and-seed.ts set-consumer --email home1@example.com --meterId US-ATX-101
 *   npx tsx scripts/admin-claims-and-seed.ts set-consumer --email home1@example.com --meterId US-ATX-101 --create --password "StrongPassword123!"
 *
 *   # Remove all custom claims for a user:
 *   npx tsx scripts/admin-claims-and-seed.ts clear-claims --email user@example.com
 *
 *   # Seed a Firestore dataset (us_cities | sgcc | default):
 *   npx tsx scripts/admin-claims-and-seed.ts seed --dataset us_cities
 */

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import {
  INITIAL_METERS,
  INITIAL_TRANSFORMERS,
  INITIAL_INCIDENTS,
  US_CITIES_METERS,
  US_CITIES_TRANSFORMERS,
  US_CITIES_INCIDENTS,
  SGCC_METERS,
  SGCC_TRANSFORMERS,
  SGCC_INCIDENTS,
} from '../src/services/gridSimulation';

const VALID_ID = /^[a-zA-Z0-9_-]{1,128}$/;

function parseArgs(argv: string[]) {
  const command = argv[0];
  const flags: Record<string, string | boolean> = {};
  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('--')) {
      const key = arg.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        flags[key] = true;
      } else {
        flags[key] = next;
        i++;
      }
    }
  }
  return { command, flags };
}

function loadFirebaseConfig() {
  const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  if (!fs.existsSync(cfgPath)) {
    throw new Error(`Missing ${cfgPath}`);
  }
  return JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as {
    projectId: string;
    firestoreDatabaseId?: string;
  };
}

function initAdmin(projectId: string) {
  if (!process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    throw new Error(
      'GOOGLE_APPLICATION_CREDENTIALS is not set. Point it to your local service account JSON stored outside this repository.'
    );
  }
  const keyPath = path.resolve(process.env.GOOGLE_APPLICATION_CREDENTIALS);
  const repoRoot = path.resolve(process.cwd()) + path.sep;
  if (keyPath.startsWith(repoRoot)) {
    throw new Error(
      'Refusing to load a service account key located inside the repository. Move it outside this folder.'
    );
  }
  if (!fs.existsSync(keyPath)) {
    throw new Error(`Service account key file not found: ${keyPath}`);
  }

  // Loaded dynamically so firebase-admin is never bundled into the web app.
  const require = createRequire(import.meta.url);
  const adminApp = require('firebase-admin/app') as {
    initializeApp: (opts: { credential: unknown; projectId: string }) => unknown;
    getApps: () => unknown[];
    getApp: () => unknown;
    applicationDefault: () => unknown;
  };
  const adminAuth = require('firebase-admin/auth') as {
    getAuth: (app: unknown) => {
      getUserByEmail: (email: string) => Promise<{ uid: string; email?: string; customClaims?: Record<string, unknown> }>;
      createUser: (data: { email: string; password: string; emailVerified?: boolean }) => Promise<{ uid: string; email?: string }>;
      setCustomUserClaims: (uid: string, claims: Record<string, unknown> | null) => Promise<void>;
      revokeRefreshTokens: (uid: string) => Promise<void>;
    };
  };
  const adminFirestore = require('firebase-admin/firestore') as {
    getFirestore: (app: unknown, databaseId?: string) => {
      collection: (name: string) => {
        get: () => Promise<{ docs: Array<{ ref: unknown }> }>;
        doc: (id: string) => unknown;
      };
      batch: () => {
        set: (ref: unknown, data: unknown) => void;
        delete: (ref: unknown) => void;
        commit: () => Promise<void>;
      };
    };
  };

  const app = adminApp.getApps().length
    ? adminApp.getApp()
    : adminApp.initializeApp({
        credential: adminApp.applicationDefault(),
        projectId,
      });

  return { app, adminAuth, adminFirestore };
}

async function seedDataset(
  db: ReturnType<ReturnType<typeof initAdmin>['adminFirestore']['getFirestore']>,
  dataset: string
) {
  let meters = US_CITIES_METERS;
  let transformers = US_CITIES_TRANSFORMERS;
  let incidents = US_CITIES_INCIDENTS;

  if (dataset === 'sgcc') {
    meters = SGCC_METERS;
    transformers = SGCC_TRANSFORMERS;
    incidents = SGCC_INCIDENTS;
  } else if (dataset === 'default') {
    meters = INITIAL_METERS;
    transformers = INITIAL_TRANSFORMERS;
    incidents = INITIAL_INCIDENTS;
  } else if (dataset !== 'us_cities') {
    throw new Error(`Unknown dataset "${dataset}". Use us_cities, sgcc, or default.`);
  }

  // Delete existing docs in batches
  for (const colName of ['meters', 'transformers', 'incidents']) {
    const snap = await db.collection(colName).get();
    if (snap.docs.length > 0) {
      const delBatch = db.batch();
      for (const docSnap of snap.docs) {
        delBatch.delete(docSnap.ref);
      }
      await delBatch.commit();
      console.log(`Cleared ${snap.docs.length} docs from ${colName}`);
    }
  }

  const writeBatch = db.batch();
  for (const tx of transformers) {
    writeBatch.set(db.collection('transformers').doc(tx.id), tx);
  }
  for (const mtr of meters) {
    const { history, ...sanitized } = mtr;
    writeBatch.set(db.collection('meters').doc(mtr.id), sanitized);
  }
  for (const inc of incidents) {
    writeBatch.set(db.collection('incidents').doc(inc.id), inc);
  }
  await writeBatch.commit();

  console.log(
    `Seeded dataset "${dataset}": ${transformers.length} transformers, ${meters.length} meters, ${incidents.length} incidents.`
  );
}

async function main() {
  const { command, flags } = parseArgs(process.argv.slice(2));
  if (!command || command === 'help' || command === '--help' || command === '-h' || flags.help) {
    console.log(
      [
        'Usage:',
        '  npx tsx scripts/admin-claims-and-seed.ts set-admin --email <email>',
        '  npx tsx scripts/admin-claims-and-seed.ts set-consumer --email <email> --meterId <id> [--create --password <pw>]',
        '  npx tsx scripts/admin-claims-and-seed.ts clear-claims --email <email>',
        '  npx tsx scripts/admin-claims-and-seed.ts seed --dataset <us_cities|sgcc|default>',
      ].join('\n')
    );
    process.exit(command ? 0 : 1);
  }

  const cfg = loadFirebaseConfig();
  const { app, adminAuth, adminFirestore } = initAdmin(cfg.projectId);
  const auth = adminAuth.getAuth(app);

  if (command === 'set-admin') {
    const email = String(flags.email || '').trim().toLowerCase();
    if (!email) throw new Error('--email is required.');
    const user = await auth.getUserByEmail(email);
    await auth.setCustomUserClaims(user.uid, { admin: true });
    await auth.revokeRefreshTokens(user.uid);
    console.log(`Granted { admin: true } to ${email} (uid=${user.uid}). User must sign in again.`);
    return;
  }

  if (command === 'set-consumer') {
    const email = String(flags.email || '').trim().toLowerCase();
    const meterId = String(flags.meterId || '').trim();
    if (!email) throw new Error('--email is required.');
    if (!VALID_ID.test(meterId)) {
      throw new Error('--meterId must match ^[a-zA-Z0-9_-]{1,128}$.');
    }

    let user: { uid: string; email?: string };
    try {
      user = await auth.getUserByEmail(email);
    } catch (err) {
      if (flags.create) {
        const password = String(flags.password || '');
        if (password.length < 8) {
          throw new Error('--password (min 8 chars) is required when using --create.');
        }
        user = await auth.createUser({ email, password, emailVerified: true });
        console.log(`Created consumer account ${email} (uid=${user.uid}).`);
      } else {
        throw err;
      }
    }

    await auth.setCustomUserClaims(user.uid, { meterId });
    await auth.revokeRefreshTokens(user.uid);
    console.log(`Granted { meterId: "${meterId}" } to ${email} (uid=${user.uid}).`);
    return;
  }

  if (command === 'clear-claims') {
    const email = String(flags.email || '').trim().toLowerCase();
    if (!email) throw new Error('--email is required.');
    const user = await auth.getUserByEmail(email);
    await auth.setCustomUserClaims(user.uid, null);
    await auth.revokeRefreshTokens(user.uid);
    console.log(`Cleared custom claims for ${email} (uid=${user.uid}).`);
    return;
  }

  if (command === 'seed') {
    const dataset = String(flags.dataset || 'us_cities');
    const databaseId =
      cfg.firestoreDatabaseId && cfg.firestoreDatabaseId !== '(default)'
        ? cfg.firestoreDatabaseId
        : undefined;
    const db = adminFirestore.getFirestore(app, databaseId);
    await seedDataset(db, dataset);
    return;
  }

  throw new Error(`Unknown command "${command}". Run with --help for usage.`);
}

main().catch((err) => {
  console.error('Error:', err instanceof Error ? err.message : err);
  process.exit(1);
});
