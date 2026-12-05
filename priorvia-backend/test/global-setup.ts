import { execSync } from 'node:child_process';
import { join } from 'node:path';
import { TEST_ENV } from './test-env';

/** Test veritabanını tüm migration'larla sıfırdan oluşturur. */
export default function globalSetup(): void {
  execSync('npx prisma migrate reset --force --skip-seed --skip-generate', {
    cwd: join(__dirname, '..'),
    env: { ...process.env, ...TEST_ENV },
    stdio: 'pipe',
  });
}
