/**
 * Arayüz testlerinin çalıştırıcısı (npm run test:ui).
 *
 * 1. Güvenlik: test portu boş değilse (ör. geliştirme sunucusu açıksa) veya
 *    veritabanı dev.db'yi gösteriyorsa hiç başlamaz (bkz. test-safety.ts).
 * 2. prisma/test-ui.db'yi migration'larla sıfırdan oluşturur.
 * 3. Derlenmiş backend'i (dist/main) bu port ve veritabanıyla başlatır.
 * 4. test/ui/*.test.mjs dosyalarını sırayla çalıştırır (jsdom, gerçek API).
 * 5. Sunucuyu kapatır; herhangi bir test başarısızsa çıkış kodu 1 olur.
 *
 * Port: UI_TEST_PORT (varsayılan 4100). Tek dosya: npm run test:ui -- tasks
 */
import { ChildProcess, execSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { TEST_ENV } from '../test-env';
import { assertPortFree, assertSafeTestDatabase } from '../test-safety';

const BACKEND_DIR = join(__dirname, '..', '..');
const UI_DIR = __dirname;
const PORT = Number(process.env.UI_TEST_PORT ?? 4100);
const DATABASE_URL = 'file:./test-ui.db';
const API = `http://localhost:${PORT}/api`;

const serverEnv = {
  ...process.env,
  ...TEST_ENV,
  DATABASE_URL,
  PORT: String(PORT),
};

async function waitForHealth(server: ChildProcess): Promise<void> {
  const end = Date.now() + 15000;
  while (Date.now() < end) {
    if (server.exitCode !== null) {
      throw new Error('Test sunucusu başlarken kapandı.');
    }
    try {
      const res = await fetch(`${API}/health`);
      if (res.ok) return;
    } catch {
      // henüz açılmadı
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('Test sunucusu 15 saniyede açılmadı.');
}

async function main(): Promise<number> {
  assertSafeTestDatabase(DATABASE_URL);
  await assertPortFree(PORT);
  if (!existsSync(join(BACKEND_DIR, 'dist', 'main.js'))) {
    throw new Error('dist/main.js yok: önce "npm run build" çalıştırın.');
  }

  execSync('npx prisma migrate reset --force --skip-seed --skip-generate', {
    cwd: BACKEND_DIR,
    env: serverEnv,
    stdio: 'pipe',
  });

  const server = spawn(process.execPath, ['dist/main'], {
    cwd: BACKEND_DIR,
    env: serverEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let serverLog = '';
  server.stdout?.on('data', (d: Buffer) => (serverLog += d.toString()));
  server.stderr?.on('data', (d: Buffer) => (serverLog += d.toString()));

  try {
    await waitForHealth(server);
    console.log(`Test sunucusu: ${API} (veritabanı prisma/test-ui.db)\n`);

    const only = process.argv.slice(2);
    const files = readdirSync(UI_DIR)
      .filter((f) => f.endsWith('.test.mjs'))
      .filter((f) => only.length === 0 || only.some((o) => f.startsWith(o)))
      .sort();

    let failed = 0;
    for (const file of files) {
      const run = spawnSync(process.execPath, [join(UI_DIR, file)], {
        env: { ...process.env, PRIORVIA_UI_API: API },
        encoding: 'utf8',
        timeout: 120000,
      });
      const out = `${run.stdout ?? ''}${run.stderr ?? ''}`.trim();
      const ok = run.status === 0;
      if (!ok) failed++;
      const checks = (out.match(/^OK {2}/gm) ?? []).length;
      console.log(`${ok ? '✓' : '✗'} ${file} (${checks} kontrol)`);
      if (!ok) console.log(out.replace(/^/gm, '    '));
    }
    console.log(
      `\n${files.length - failed}/${files.length} arayüz test dosyası geçti.`,
    );
    return failed === 0 ? 0 : 1;
  } catch (err) {
    console.error(serverLog);
    throw err;
  } finally {
    server.kill();
  }
}

main().then(
  (code) => process.exit(code),
  (err: Error) => {
    console.error(err.message);
    process.exit(1);
  },
);
