import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

function buildOptimizedDatabaseUrl(rawUrl?: string): string | undefined {
  if (!rawUrl || !rawUrl.trim()) return undefined;
  try {
    const parsed = new URL(rawUrl.trim());
    if (!parsed.searchParams.has('connection_limit')) {
      const envLimit = Number(process.env.PRISMA_CONNECTION_LIMIT);
      const limit = Number.isFinite(envLimit) && envLimit >= 2 && envLimit <= 30 ? Math.floor(envLimit) : 10;
      parsed.searchParams.set('connection_limit', String(limit));
    }
    if (!parsed.searchParams.has('pool_timeout')) {
      parsed.searchParams.set('pool_timeout', '30');
    }
    if (!parsed.searchParams.has('connect_timeout')) {
      parsed.searchParams.set('connect_timeout', '15');
    }
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  constructor() {
    const optimizedUrl = buildOptimizedDatabaseUrl(process.env.DATABASE_URL);
    super(
      optimizedUrl
        ? {
            datasources: {
              db: {
                url: optimizedUrl,
              },
            },
          }
        : undefined,
    );
  }

  async onModuleInit() {
    await this.$connect();
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
