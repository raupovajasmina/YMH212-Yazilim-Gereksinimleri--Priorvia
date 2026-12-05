import { INestApplication, ValidationPipe } from '@nestjs/common';
import { getFrontendUrl } from './config/cors.config';

/**
 * Uygulamanın ortak HTTP yapılandırması. main.ts ve e2e testleri aynı
 * ayarlarla (doğrulama, CORS, /api öneki) çalışsın diye tek yerde tutulur.
 */
export function configureApp(app: INestApplication): INestApplication {
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  app.enableCors({ origin: getFrontendUrl() });
  app.setGlobalPrefix('api');
  app.enableShutdownHooks();
  return app;
}
