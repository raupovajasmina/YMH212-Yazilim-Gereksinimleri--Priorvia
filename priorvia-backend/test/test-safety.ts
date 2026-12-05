import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { basename, isAbsolute, join, resolve } from 'node:path';
import { parse } from 'dotenv';

/**
 * Testlerin geliştirme ortamına dokunmasını engelleyen kontroller.
 * e2e (test/global-setup.ts, test/setup-env.ts) ve arayüz testleri
 * (test/ui/run-ui-tests.ts) başlamadan önce çağırır; sorun varsa test
 * hiç başlamadan açıklayıcı bir hatayla durur.
 */

const BACKEND_DIR = join(__dirname, '..');
const PRISMA_DIR = join(BACKEND_DIR, 'prisma');

/** Geliştirme sunucusunun varsayılan portu; testler bunu asla kullanmaz. */
export const DEV_PORT = 4000;

/** "file:./x.db" → prisma/ klasörüne göre mutlak yol (Prisma'nın kuralı). */
function sqlitePath(url: string): string | null {
  const m = /^file:(.+)$/.exec(url.trim().replace(/^"|"$/g, ''));
  if (!m) return null;
  const p = m[1].split('?')[0];
  return isAbsolute(p) ? resolve(p) : resolve(PRISMA_DIR, p);
}

/** .env'deki (geliştirme) DATABASE_URL'nin gösterdiği dosya. */
function devDatabasePath(): string | null {
  const envFile = join(BACKEND_DIR, '.env');
  if (!existsSync(envFile)) return null;
  const url = parse(readFileSync(envFile)).DATABASE_URL;
  return url ? sqlitePath(url) : null;
}

/**
 * Test veritabanı yalnızca prisma/ altında "test-" ile başlayan bir SQLite
 * dosyası olabilir; dev.db'yi veya .env'deki veritabanını gösteremez.
 */
export function assertSafeTestDatabase(url: string | undefined): void {
  const fail = (why: string) => {
    throw new Error(
      `Testler durduruldu: ${why}\n` +
        `  DATABASE_URL = ${url ?? '(tanımsız)'}\n` +
        '  Testler geliştirme veritabanını (dev.db) silip yeniden oluşturur; ' +
        'bu yüzden yalnızca prisma/test-*.db dosyalarıyla çalışır.',
    );
  };
  if (!url) return fail('DATABASE_URL tanımlı değil.');
  const file = sqlitePath(url);
  if (!file) return fail('DATABASE_URL bir SQLite dosyası (file:...) değil.');
  if (file === resolve(PRISMA_DIR, 'dev.db')) {
    return fail('DATABASE_URL geliştirme veritabanını (dev.db) gösteriyor.');
  }
  if (file === devDatabasePath()) {
    return fail(".env'deki geliştirme veritabanını gösteriyor.");
  }
  if (!basename(file).startsWith('test-') || !file.startsWith(PRISMA_DIR)) {
    return fail('test veritabanı prisma/test-*.db biçiminde olmalı.');
  }
}

/**
 * Port boş değilse (ör. geliştirme sunucusu açıksa) hata verir; testler o
 * sunucuya bağlanıp onun veritabanına yazmasın.
 */
export async function assertPortFree(port: number): Promise<void> {
  if (port === DEV_PORT) {
    throw new Error(
      `Testler durduruldu: ${DEV_PORT} geliştirme sunucusunun portu; ` +
        'testler ayrı bir port kullanmalı (UI_TEST_PORT).',
    );
  }
  // macOS'ta "::" ve 127.0.0.1 ayrı ayrı bağlanabildiği için ikisi de denenir:
  // yalnızca 127.0.0.1'e bağlı bir süreç de "localhost" isteklerini alır.
  for (const host of ['127.0.0.1', '::']) {
    await probePort(port, host);
  }
}

function probePort(port: number, host: string): Promise<void> {
  return new Promise<void>((ok, fail) => {
    const probe = createServer();
    probe.once('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'EADDRNOTAVAIL' || err.code === 'EAFNOSUPPORT') {
        return ok(); // bu makinede IPv6 yok
      }
      fail(
        err.code === 'EADDRINUSE'
          ? new Error(
              `Testler durduruldu: ${port} portu kullanımda. Orada başka bir ` +
                'sunucu (ör. geliştirme sunucusu) çalışıyor olabilir; testler ona ' +
                'bağlanıp veritabanına yazmasın diye başlatılmadı. Portu boşaltın ' +
                'ya da UI_TEST_PORT ile başka bir port seçin.',
            )
          : err,
      );
    });
    probe.listen(port, host, () => probe.close(() => ok()));
  });
}
