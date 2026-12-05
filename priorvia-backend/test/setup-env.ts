import { TEST_ENV } from './test-env';
import { assertSafeTestDatabase } from './test-safety';

// Her test dosyasından önce, AppModule yüklenmeden çalışır.
assertSafeTestDatabase(TEST_ENV.DATABASE_URL);
Object.assign(process.env, TEST_ENV);
