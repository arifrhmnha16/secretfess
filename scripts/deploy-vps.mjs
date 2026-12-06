/**
 * One-command deploy script for Se.Cretfess VPS (aml-s9xx-box)
 * Builds dist/ locally (keeps VPS eMMC lean), syncs code + dist/ over SSH/SCP,
 * restarts systemd secretfess.service, and verifies live health.
 *
 * Usage:
 *   npm run deploy:vps                  (deploy code + dist/)
 *   npm run deploy:vps -- --sync-env    (also upload local .env -> /var/www/secretfess/.env)
 *
 * Optional env overrides:
 *   VPS_HOST=100.113.254.35 VPS_USER=root VPS_DIR=/var/www/secretfess
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const VPS_HOST = process.env.VPS_HOST || '100.113.254.35';
const VPS_USER = process.env.VPS_USER || 'root';
const VPS_DIR = process.env.VPS_DIR || '/var/www/secretfess';
const TARGET = `${VPS_USER}@${VPS_HOST}`;
const SYNC_ENV = process.argv.includes('--sync-env');

function run(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, {
    stdio: 'inherit',
    shell: process.platform === 'win32' && (cmd === 'npm' || cmd === 'npx'),
    ...opts,
  });
  if (res.status !== 0) {
    throw new Error(`Command failed (${res.status}): ${cmd} ${args.join(' ')}`);
  }
}

const tarPath = path.join(os.tmpdir(), `secretfess-dist-${Date.now()}.tar.gz`);

try {
  console.log('[1/5] Building production dist/ locally...');
  run('npm', ['run', 'build']);

  console.log('[2/5] Packing dist/ archive...');
  run('tar', ['-czf', tarPath, 'dist']);

  console.log(`[3/5] Uploading dist/ to ${TARGET}...`);
  run('scp', ['-o', 'StrictHostKeyChecking=accept-new', tarPath, `${TARGET}:/tmp/secretfess-dist.tar.gz`]);

  if (SYNC_ENV) {
    if (!fs.existsSync('.env')) {
      throw new Error('File .env lokal tidak ditemukan untuk --sync-env.');
    }
    console.log(`[3b/5] Syncing .env to ${TARGET}:${VPS_DIR}/.env...`);
    run('scp', ['-o', 'StrictHostKeyChecking=accept-new', '.env', `${TARGET}:${VPS_DIR}/.env`]);
  }

  console.log(`[4/5] Updating repo, extracting dist/, and restarting secretfess.service...`);
  const remoteCmd = [
    `set -e`,
    `cd "${VPS_DIR}"`,
    `git fetch --depth 1 origin main`,
    `git reset --hard origin/main`,
    `rm -rf "${VPS_DIR}/dist"`,
    `tar -xzf /tmp/secretfess-dist.tar.gz -C "${VPS_DIR}"`,
    `rm -f /tmp/secretfess-dist.tar.gz`,
    `chmod 600 "${VPS_DIR}/.env"`,
    `systemctl restart secretfess.service`,
    `sleep 2`,
    `systemctl is-active secretfess.service`,
    `df -h / | tail -n 1`,
  ].join(' && ');
  run('ssh', ['-o', 'StrictHostKeyChecking=accept-new', TARGET, remoteCmd]);

  console.log('[5/5] Verifying live production endpoint...');
  const res = await fetch('https://secretfess.my.id/');
  console.log(
    `LIVE CHECK: HTTP ${res.status} | X-Served-By: ${res.headers.get('x-served-by') || 'unknown'}`
  );
  if (!res.ok) {
    throw new Error(`Unexpected live status: ${res.status}`);
  }
  console.log('Deploy ke VPS selesai.');
} finally {
  if (fs.existsSync(tarPath)) {
    fs.unlinkSync(tarPath);
  }
}
