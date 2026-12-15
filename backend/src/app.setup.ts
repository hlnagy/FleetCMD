import { INestApplication } from '@nestjs/common';
import { json, urlencoded, Request, Response, NextFunction } from 'express';
import compression = require('compression');

export function configureNestApp(app: INestApplication) {
  // 1. Compresie Gzip pentru răspunsurile JSON/text (reduce masiv Vercel Fast Origin Transfer)
  // Excludem stream-urile SSE (Robi AI) și fișierele deja comprimate (ZIP/PDF/imagini)
  app.use(
    compression({
      threshold: 1024,
      level: 6,
      filter: (req: Request, res: Response) => {
        if (req.headers['x-no-compression']) return false;
        if (req.path?.includes('/stream')) return false;
        const accept = String(req.headers.accept || '');
        if (accept.includes('text/event-stream')) return false;
        const contentType = String(res.getHeader('Content-Type') || '');
        if (
          contentType.includes('text/event-stream') ||
          contentType.includes('application/zip') ||
          contentType.includes('application/pdf') ||
          contentType.includes('application/octet-stream') ||
          contentType.startsWith('image/')
        ) {
          return false;
        }
        return compression.filter(req, res);
      },
    }),
  );

  // 2. Antete HTTP de securitate conforme cu standardele OWASP
  app.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('X-XSS-Protection', '0');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'geolocation=(), camera=(), microphone=()');
    if (req.secure || req.headers['x-forwarded-proto'] === 'https') {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  });

  app.use(json({ limit: '50mb' }));
  app.use(urlencoded({ extended: true, limit: '50mb' }));

  // 3. Politică CORS securizată pentru apeluri directe frontend -> backend (fără dublu proxy Vercel)
  const allowedOrigins = [
    'http://localhost:3000',
    'http://localhost:3001',
    'http://127.0.0.1:3000',
    'http://127.0.0.1:3001',
    'https://fleet-cmd.vercel.app',
    'https://fleet-cmd.optibase.ro',
    'http://fleet-cmd.optibase.ro',
    process.env.FRONTEND_URL,
  ].filter(Boolean) as string[];

  app.enableCors({
    origin: (origin, callback) => {
      if (
        !origin ||
        allowedOrigins.includes(origin) ||
        /\.vercel\.app$/.test(origin) ||
        /(?:^|\.)optibase\.ro$/.test(origin)
      ) {
        callback(null, true);
      } else {
        callback(null, false);
      }
    },
    credentials: true,
    methods: 'GET,HEAD,PUT,PATCH,POST,DELETE,OPTIONS',
    allowedHeaders:
      'Content-Type,Authorization,Accept,Cache-Control,X-Requested-With,x-user-id,x-user-role,x-user-name,x-user-email',
    exposedHeaders: 'Content-Disposition,Content-Length,X-Backup-Filename,X-Backup-Sha256,X-Backup-Encrypted',
    maxAge: 86400,
  });
}
