import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { AppModule } from './app.module';
import { getFrontendUrl } from './config/cors.config';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));

  app.enableCors({ origin: getFrontendUrl() });

  app.setGlobalPrefix('api');
  app.enableShutdownHooks();

  await app.listen(process.env.PORT || 4000);
  console.log(`Priorvia Backend calisiyor --> http://localhost:4000/api`);
}
void bootstrap();
