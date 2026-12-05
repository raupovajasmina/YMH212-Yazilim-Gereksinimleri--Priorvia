import { execSync } from 'node:child_process';
import { join } from 'node:path';
import { TEST_ENV } from './test-env';
import { assertSafeTestDatabase } from './test-safety';

/**
 * Test veritabanını tüm migration'larla sıfırdan oluşturur. Veritabanı
 * dev.db'yi gösteriyorsa sıfırlamadan önce durur (bkz. test-safety.ts).
 * e2e testleri sunucuyu sabit bir porta açmaz (listenLocal: 127.0.0.1 üzerinde
 * rastgele boş port), bu yüzden açık bir geliştirme sunucusuyla çakışmaz.
 */
export default function globalSetup(): void {
  assertSafeTestDatabase(TEST_ENV.DATABASE_URL);
  execSync('npx prisma migrate reset --force --skip-seed --skip-generate', {
    cwd: join(__dirname, '..'),
    env: { ...process.env, ...TEST_ENV },
    stdio: 'pipe',
  });
}
