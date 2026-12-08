import { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { env } from './config/env';

export function configureApp(app: INestApplication) {
  app.setGlobalPrefix('api');
  app.use(helmet());
  app.use(cookieParser());
  const origins = env().CORS_ORIGINS.split(',').map((s) => s.trim());
  // The storefront tracker (/api/t/…) is called from the merchant's own store domain: any origin, no cookies.
  app.enableCors((req: { url?: string }, cb: (e: Error | null, o: object) => void) =>
    cb(null, req.url?.startsWith('/api/t/') ? { origin: '*', credentials: false } : { origin: origins, credentials: true }));
  // Tracker beacons are sent as text/plain (no CORS preflight); parse them as text, the controller parses JSON.
  (app as NestExpressApplication).useBodyParser('text', { type: 'text/plain', limit: '64kb' });
  (app as any).set?.('trust proxy', 1);
  return app;
}

export function setupSwagger(app: INestApplication) {
  const config = new DocumentBuilder()
    .setTitle('ABAYA OS API')
    .setDescription('Multi-tenant commerce platform for Saudi abaya brands. Money values are integer halalas (SAR × 100); timestamps are UTC, analytics bucket by Asia/Riyadh.')
    .setVersion('1.0.0')
    .addBearerAuth()
    .addApiKey({ type: 'apiKey', in: 'header', name: 'x-api-key' }, 'api-key')
    .build();
  const doc = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('api/docs', app, doc, { jsonDocumentUrl: 'api/docs-json' });
  return doc;
}
