import { TEST_ENV } from './test-env';

// Her test dosyasından önce, AppModule yüklenmeden çalışır.
Object.assign(process.env, TEST_ENV);
