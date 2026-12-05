/**
 * e2e testlerinin ortam değişkenleri. Geliştirme veritabanına (dev.db)
 * dokunulmaması için testler ayrı bir SQLite dosyası kullanır.
 */
export const TEST_ENV = {
  DATABASE_URL: 'file:./test-e2e.db',
  JWT_SECRET: 'e2e-test-secret-6f1c2a9b8d7e4f3a2b1c0d9e8f7a6b5c',
  FRONTEND_URL: 'http://localhost:5500',
};
