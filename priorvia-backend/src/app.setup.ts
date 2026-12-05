import { INestApplication, ValidationPipe } from '@nestjs/common';
import { getFrontendUrl } from './config/cors.config';

/**
 * Uygulamanın ortak HTTP yapılandırması. main.ts ve e2e testleri aynı
 * ayarlarla (doğrulama, CORS, /api öneki) çalışsın diye tek yerde tutulur.
 */
export function configureApp<T extends INestApplication>(app: T): T {
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  // Content-Disposition: dışa aktarılan dosyanın adını ön yüz okuyabilsin
  app.enableCors({
    origin: getFrontendUrl(),
    exposedHeaders: ['Content-Disposition'],
  });
  app.setGlobalPrefix('api');
  app.enableShutdownHooks();
  return app;
}
