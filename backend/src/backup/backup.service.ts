import { Injectable, Logger, OnModuleInit, NotFoundException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import * as AdmZip from 'adm-zip';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { PrismaService } from '../prisma/prisma.service';
import { computeSha256, encryptBufferAes256Gcm } from './backup-crypto.util';
import { parsePgConnectionUrl, tryCreatePgDump } from './backup-pgdump.util';

export interface BackupActor {
  id?: string;
  email?: string;
  nume?: string;
  ip?: string;
}

const REDACTED_MARKER = '***REDACTED_IN_UNENCRYPTED_BACKUP***';
const TOTAL_DOMAIN_TABLES = 47;
const ARCHIVE_CHUNK_SIZE = 2_500_000; // 2.5 MB — safely under Vercel 4.5 MB serverless response limit

@Injectable()
export class BackupService implements OnModuleInit {
  private readonly logger = new Logger(BackupService.name);
  private tableEnsured = false;
  private activeBackupPromise: Promise<any> | null = null;

  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit() {
    await this.ensureBackupLogTable();
  }

  /**
   * Ensure BackupLog exists even if `prisma db push` has not yet been run on the VPS.
   */
  private async ensureBackupLogTable(): Promise<void> {
    if (this.tableEnsured) return;
    try {
      // Fast check (1 query, zero DDL locks) — avoids running 10 DDL + ACCESS EXCLUSIVE ALTER TABLE on every cold start
      const existing = await this.prisma.$queryRaw<
        Array<{ log_tbl: string | null; chunk_tbl: string | null }>
      >`SELECT to_regclass('public."BackupLog"')::text AS log_tbl, to_regclass('public."BackupArchiveChunk"')::text AS chunk_tbl`;
      if (existing?.[0]?.log_tbl && existing?.[0]?.chunk_tbl) {
        this.tableEnsured = true;
        return;
      }
    } catch {
      // Fall through to DDL creation if regclass check is unsupported
    }

    const statements = [
      `CREATE TABLE IF NOT EXISTS "BackupLog" (
        "id" TEXT NOT NULL,
        "backupDate" TEXT NOT NULL,
        "triggerType" TEXT NOT NULL DEFAULT 'AUTO_NIGHTLY',
        "status" TEXT NOT NULL DEFAULT 'SUCCESS',
        "engine" TEXT NOT NULL DEFAULT 'prisma-repeatable-read',
        "encrypted" BOOLEAN NOT NULL DEFAULT false,
        "filename" TEXT,
        "filePath" TEXT,
        "sizeBytes" INTEGER NOT NULL DEFAULT 0,
        "sha256" TEXT,
        "tableCount" INTEGER NOT NULL DEFAULT 0,
        "recordCount" INTEGER NOT NULL DEFAULT 0,
        "errorMessage" TEXT,
        "downloadedToLocalAt" TIMESTAMP(3),
        "downloadedByUserId" TEXT,
        "downloadedByName" TEXT,
        "downloadedCount" INTEGER NOT NULL DEFAULT 0,
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "BackupLog_pkey" PRIMARY KEY ("id")
      );`,
      `CREATE UNIQUE INDEX IF NOT EXISTS "BackupLog_backupDate_key" ON "BackupLog"("backupDate");`,
      `CREATE INDEX IF NOT EXISTS "BackupLog_backupDate_idx" ON "BackupLog"("backupDate");`,
      `CREATE INDEX IF NOT EXISTS "BackupLog_status_idx" ON "BackupLog"("status");`,
      `CREATE INDEX IF NOT EXISTS "BackupLog_createdAt_idx" ON "BackupLog"("createdAt");`,
      `CREATE TABLE IF NOT EXISTS "BackupArchiveChunk" (
        "id" TEXT NOT NULL,
        "archiveKey" TEXT NOT NULL,
        "chunkIndex" INTEGER NOT NULL,
        "totalChunks" INTEGER NOT NULL,
        "data" BYTEA NOT NULL,
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "BackupArchiveChunk_pkey" PRIMARY KEY ("id")
      );`,
      `CREATE UNIQUE INDEX IF NOT EXISTS "BackupArchiveChunk_archiveKey_chunkIndex_key" ON "BackupArchiveChunk"("archiveKey", "chunkIndex");`,
      `CREATE INDEX IF NOT EXISTS "BackupArchiveChunk_archiveKey_idx" ON "BackupArchiveChunk"("archiveKey");`,
      `CREATE INDEX IF NOT EXISTS "BackupArchiveChunk_createdAt_idx" ON "BackupArchiveChunk"("createdAt");`,
    ];

    try {
      for (const sql of statements) {
        await this.prisma.$executeRawUnsafe(sql);
      }
      try {
        await this.prisma.$executeRawUnsafe(`ALTER TABLE public."BackupLog" ENABLE ROW LEVEL SECURITY;`);
      } catch {
        // Ignore if role lacks ALTER TABLE privilege or non-Supabase PostgreSQL setup
      }
      this.tableEnsured = true;
    } catch (err: any) {
      this.logger.warn(`Could not auto-verify BackupLog table: ${err?.message || err}`);
    }
  }

  getTodayDateRo(): string {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Bucharest',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  }

  private getEncryptionPassphrase(): string | null {
    const key = process.env.BACKUP_ENCRYPTION_KEY?.trim();
    if (!key || key.length < 8) return null;
    return key;
  }

  getBackupDir(): string {
    const tmpFallback = path.join(os.tmpdir(), 'fleetcmd-backups', 'daily');
    let dir: string;
    if (process.env.BACKUP_DIR && process.env.BACKUP_DIR.trim()) {
      dir = path.resolve(process.env.BACKUP_DIR.trim());
    } else if (process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME) {
      dir = tmpFallback;
    } else if (fs.existsSync(path.resolve(process.cwd(), 'backend', 'package.json'))) {
      dir = path.resolve(process.cwd(), 'backups', 'daily');
    } else if (fs.existsSync(path.resolve(process.cwd(), 'package.json'))) {
      dir = path.resolve(process.cwd(), '..', 'backups', 'daily');
    } else {
      dir = path.resolve(__dirname, '..', '..', '..', 'backups', 'daily');
    }
    try {
      fs.mkdirSync(dir, { recursive: true });
      return dir;
    } catch (err: any) {
      this.logger.warn(`Backup dir "${dir}" not writable (${err?.code || err?.message}), falling back to ${tmpFallback}`);
      fs.mkdirSync(tmpFallback, { recursive: true });
      return tmpFallback;
    }
  }

  private getUploadsRootDir(): string | null {
    const candidates = [
      path.resolve(process.cwd(), 'uploads'),
      path.resolve(process.cwd(), 'backend', 'uploads'),
      path.resolve(__dirname, '..', '..', 'uploads'),
      path.resolve(__dirname, '..', '..', '..', 'uploads'),
      path.resolve(__dirname, '..', '..', '..', 'backend', 'uploads'),
    ];
    for (const c of candidates) {
      if (fs.existsSync(c)) return c;
    }
    return null;
  }

  /**
   * Automatic nightly backup at 02:00 Europe/Bucharest time.
   */
  @Cron('0 2 * * *', { timeZone: 'Europe/Bucharest' })
  async handleNightlyBackupCron() {
    this.logger.log('Pornire backup automat nocturn FleetCMD (02:00 Europe/Bucharest)...');
    try {
      await this.runDailyBackup('AUTO_NIGHTLY');
    } catch (err: any) {
      this.logger.error(`Eroare la backup-ul automat nocturn: ${err?.message || err}`);
    }
  }

  async getDatabaseStats() {
    await this.ensureBackupLogTable();

    try {
      // 1 singură interogare SQL (1 slot în pool în loc de 12 conexiuni paralele simultane!)
      const rows = await this.prisma.$queryRaw<
        Array<{
          vehicule: number;
          documenteVehicul: number;
          categoriiVehicul: number;
          mecanici: number;
          depozite: number;
          articoleStoc: number;
          anvelope: number;
          comenziLucru: number;
          efacturi: number;
          utilizatori: number;
          auditLogs: number;
          pgVersion: string;
        }>
      >`
        SELECT
          (SELECT COUNT(*)::int FROM "Vehicul") AS "vehicule",
          (SELECT COUNT(*)::int FROM "DocumentVehicul") AS "documenteVehicul",
          (SELECT COUNT(*)::int FROM "CategorieVehicul") AS "categoriiVehicul",
          (SELECT COUNT(*)::int FROM "Mecanic") AS "mecanici",
          (SELECT COUNT(*)::int FROM "Depozit") AS "depozite",
          (SELECT COUNT(*)::int FROM "ArticolStoc") AS "articoleStoc",
          (SELECT COUNT(*)::int FROM "Anvelopa") AS "anvelope",
          (SELECT COUNT(*)::int FROM "ComandaLucru") AS "comenziLucru",
          (SELECT COUNT(*)::int FROM "EFacturaFactura") AS "efacturi",
          (SELECT COUNT(*)::int FROM "User") AS "utilizatori",
          (SELECT COUNT(*)::int FROM "AuditLog") AS "auditLogs",
          version() AS "pgVersion"
      `;
      const r = rows?.[0];
      const vehicule = Number(r?.vehicule || 0);
      const documenteVehicul = Number(r?.documenteVehicul || 0);
      const categoriiVehicul = Number(r?.categoriiVehicul || 0);
      const mecanici = Number(r?.mecanici || 0);
      const depozite = Number(r?.depozite || 0);
      const articoleStoc = Number(r?.articoleStoc || 0);
      const anvelope = Number(r?.anvelope || 0);
      const comenziLucru = Number(r?.comenziLucru || 0);
      const efacturi = Number(r?.efacturi || 0);
      const utilizatori = Number(r?.utilizatori || 0);
      const auditLogs = Number(r?.auditLogs || 0);

      const conn = parsePgConnectionUrl(process.env.DIRECT_URL || process.env.DATABASE_URL);
      const rawPgVersion = r?.pgVersion || 'PostgreSQL';
      const pgMatch = rawPgVersion.match(/PostgreSQL\s+[\d.]+/i);
      const engineLabel = pgMatch ? pgMatch[0] : 'PostgreSQL';

      return {
        status: 'ONLINE',
        provider: process.env.VPS_PROVIDER_LABEL || 'Contabo Cloud VPS (NVMe)',
        engine: engineLabel,
        region: process.env.VPS_REGION_LABEL || 'EU / Auto-detectat',
        host: conn ? `${conn.host}:${conn.port}` : 'Localhost',
        database: conn?.database || 'cmms_flota',
        totalTables: TOTAL_DOMAIN_TABLES,
        encryptionConfigured: Boolean(this.getEncryptionPassphrase()),
        counts: {
          vehicule,
          documenteVehicul,
          categoriiVehicul,
          mecanici,
          depozite,
          articoleStoc,
          anvelope,
          comenziLucru,
          efacturi,
          utilizatori,
          auditLogs,
        },
        timestamp: new Date().toISOString(),
      };
    } catch (error: any) {
      this.logger.error('Failed to get database stats', error);
      return {
        status: 'ERROR',
        message: error?.message || 'Eroare necunoscută',
      };
    }
  }

  /**
   * Collect all 37 domain tables inside a single RepeatableRead PostgreSQL snapshot.
   */
  private async collectFullDatabaseSnapshot(includeSensitiveCredentials: boolean) {
    return this.prisma.$transaction(
      async (tx) => {
        const categoriiVehicul = await tx.categorieVehicul.findMany();
        const vehicule = await tx.vehicul.findMany();
        const istoricCuplari = await tx.istoricCuplare.findMany();
        const istoricContoareVehicule = await tx.istoricContorVehicul.findMany();
        const perioadeFunctionareMth = await tx.perioadaFunctionareMth.findMany();
        const configurariUleiVehicule = await tx.configurareUleiVehicul.findMany();
        const configurariUleiCategorii = await tx.configurareUleiCategorie.findMany();
        const tipuriFluide = await tx.tipFluid.findMany();
        const noteAtelier = await tx.notaAtelier.findMany();
        const profileMentenanta = await tx.profilMentenanta.findMany();
        const profileVehicule = await tx.profilMentenantaVehicul.findMany();
        const sarciniMentenanta = await tx.sarcinaMentenanta.findMany();
        const comenziLucru = await tx.comandaLucru.findMany();
        const elementeComanda = await tx.elementComandaLucru.findMany();
        const mecanici = await tx.mecanic.findMany();
        const componenteSerializate = await tx.componentaSerializata.findMany();
        const completariLichide = await tx.completareLichid.findMany();
        const anvelope = await tx.anvelopa.findMany();
        const pozitiiAxe = await tx.pozitieAx.findMany();
        const masuratoriUzura = await tx.masurareUzuraAnvelopa.findMany();
        const istoricPermutari = await tx.istoricPermutareAnvelopa.findMany();
        const depozite = await tx.depozit.findMany();
        const categoriiStoc = await tx.categorieStoc.findMany();
        const subcategoriiStoc = await tx.subcategorieStoc.findMany();
        const articoleStoc = await tx.articolStoc.findMany();
        const transferuriStoc = await tx.transferStoc.findMany();
        const intrariStoc = await tx.intrareStoc.findMany();
        const documenteVehicul = await tx.documentVehicul.findMany();
        const rawFisiere = await tx.documentFisier.findMany();
        const reguliMentenanta = await tx.regulaAlertaMentenanta.findMany();
        const alertePersonalizate = await tx.alertaPersonalizata.findMany();
        const executiiReguliVehicule = await tx.executieRegulaVehicul.findMany();
        const rawEfacturaConfig = await tx.eFacturaConfig.findMany();
        const efacturaFacturi = await tx.eFacturaFactura.findMany();
        const efacturaItemi = await tx.eFacturaItem.findMany();
        const efacturaExclusi = await tx.eFacturaFurnizorExclus.findMany();
        const utilizatori = includeSensitiveCredentials
          ? await tx.user.findMany()
          : await tx.user.findMany({
              select: {
                id: true,
                username: true,
                nume: true,
                email: true,
                rol: true,
                activ: true,
                functie: true,
                telefon: true,
                createdAt: true,
                updatedAt: true,
              },
            });
        const auditLogs = await tx.auditLog.findMany({ orderBy: { createdAt: 'desc' } });
        const aiMemories = await tx.aiMemory.findMany();
        const combustibilGestiuni = await tx.combustibilGestiune.findMany();
        const combustibilPerioade = await tx.combustibilPerioada.findMany();
        const combustibilCompanii = await tx.combustibilCompanie.findMany();
        const combustibilCategoriiVehicule = await tx.combustibilCategorieVehicul.findMany();
        const combustibilVehicule = await tx.combustibilVehicul.findMany();
        const combustibilOperatiuniStoc = await tx.combustibilOperatiuneStoc.findMany();
        const combustibilTranzactii = await tx.combustibilTranzactie.findMany();
        const combustibilSetari = await tx.combustibilSetare.findMany();
        const combustibilHistoryLogs = await tx.combustibilHistoryLog.findMany();

        const documenteFisiere = rawFisiere.map((f) => ({
          ...f,
          continutEncoding: 'base64',
          continut: f.continut ? Buffer.from(f.continut).toString('base64') : null,
        }));

        const efacturaConfig = includeSensitiveCredentials
          ? rawEfacturaConfig
          : rawEfacturaConfig.map((cfg) => ({
              ...cfg,
              clientSecret: cfg.clientSecret ? REDACTED_MARKER : null,
              accessToken: cfg.accessToken ? REDACTED_MARKER : null,
              refreshToken: cfg.refreshToken ? REDACTED_MARKER : null,
            }));

        return {
          categoriiVehicul,
          vehicule,
          istoricCuplari,
          istoricContoareVehicule,
          perioadeFunctionareMth,
          configurariUleiVehicule,
          configurariUleiCategorii,
          tipuriFluide,
          noteAtelier,
          profileMentenanta,
          profileVehicule,
          sarciniMentenanta,
          comenziLucru,
          elementeComanda,
          mecanici,
          componenteSerializate,
          completariLichide,
          anvelope,
          pozitiiAxe,
          masuratoriUzura,
          istoricPermutari,
          depozite,
          categoriiStoc,
          subcategoriiStoc,
          articoleStoc,
          transferuriStoc,
          intrariStoc,
          documenteVehicul,
          documenteFisiere,
          reguliMentenanta,
          alertePersonalizate,
          executiiReguliVehicule,
          efacturaConfig,
          efacturaFacturi,
          efacturaItemi,
          efacturaExclusi,
          utilizatori,
          auditLogs,
          aiMemories,
          combustibilGestiuni,
          combustibilPerioade,
          combustibilCompanii,
          combustibilCategoriiVehicule,
          combustibilVehicule,
          combustibilOperatiuniStoc,
          combustibilTranzactii,
          combustibilSetari,
          combustibilHistoryLogs,
        };
      },
      {
        isolationLevel: 'RepeatableRead',
        maxWait: 10000,
        timeout: 60000,
      },
    );
  }

  private countRecords(data: Record<string, unknown[]>): { tableCount: number; recordCount: number } {
    const keys = Object.keys(data);
    let recordCount = 0;
    for (const k of keys) {
      if (Array.isArray(data[k])) {
        recordCount += data[k].length;
      }
    }
    return { tableCount: keys.length, recordCount };
  }

  /**
   * Legacy JSON backup endpoint (always redacts plaintext passwords and OAuth secrets).
   */
  async generateFullBackup(actorUser?: BackupActor) {
    await this.ensureBackupLogTable();
    this.logger.log(`Generating full JSON backup requested by ${actorUser?.email || actorUser?.nume || 'Admin'}`);

    const data = await this.collectFullDatabaseSnapshot(false);
    const { tableCount, recordCount } = this.countRecords(data);

    await this.recordAudit('EXPORT_BACKUP', `Export JSON complet (${tableCount} tabele, ${recordCount} înregistrări, secrete mascate)`, actorUser);

    return {
      metadata: {
        app: 'FleetCMD Enterprise CMMS',
        version: '2.1.0',
        tip: 'FULL_SNAPSHOT_REDACTED',
        isolationLevel: 'RepeatableRead',
        credentialsRedacted: true,
        timestamp: new Date().toISOString(),
        generatDe: actorUser?.nume || actorUser?.email || 'Administrator',
        tableCount,
        recordCount,
      },
      data,
    };
  }

  /**
   * Generate and persist today's authoritative backup package (mutex-protected).
   */
  async runDailyBackup(
    triggerType: 'AUTO_NIGHTLY' | 'AUTO_CATCHUP' | 'MANUAL' | 'CRON' = 'MANUAL',
    actorUser?: BackupActor,
  ) {
    if (this.activeBackupPromise) {
      return this.activeBackupPromise;
    }

    this.activeBackupPromise = this.executeDailyBackup(triggerType, actorUser).finally(() => {
      this.activeBackupPromise = null;
    });

    return this.activeBackupPromise;
  }

  private async executeDailyBackup(
    triggerType: 'AUTO_NIGHTLY' | 'AUTO_CATCHUP' | 'MANUAL' | 'CRON',
    actorUser?: BackupActor,
  ) {
    await this.ensureBackupLogTable();

    const backupDate = this.getTodayDateRo();
    const passphrase = this.getEncryptionPassphrase();
    const isEncrypted = Boolean(passphrase);
    const backupDir = this.getBackupDir();
    const ext = isEncrypted ? 'fleetbak' : 'zip';
    const filename = `fleetcmd_backup_${backupDate}.${ext}`;
    const finalPath = path.resolve(backupDir, filename);
    const tmpZipPath = `${finalPath}.tmp`;
    const tmpDumpPath = path.join(os.tmpdir(), `fleetcmd_pg_${backupDate}_${Date.now()}.dump`);

    await this.prisma.backupLog.upsert({
      where: { backupDate },
      create: {
        backupDate,
        triggerType,
        status: 'RUNNING',
        encrypted: isEncrypted,
      },
      update: {
        triggerType,
        status: 'RUNNING',
        encrypted: isEncrypted,
        errorMessage: null,
      },
    });

    try {
      // 1. Consistent DB snapshot (full secrets only inside AES-256-GCM encrypted archive)
      const data = await this.collectFullDatabaseSnapshot(isEncrypted);
      const { tableCount, recordCount } = this.countRecords(data);

      // 2. Attempt native or Docker pg_dump when encrypted archive is active
      let engine = 'prisma-repeatable-read';
      let pgDumpBuffer: Buffer | undefined;
      if (isEncrypted) {
        const dumpRes = tryCreatePgDump(tmpDumpPath);
        if (dumpRes.ok && dumpRes.dumpBuffer) {
          pgDumpBuffer = dumpRes.dumpBuffer;
          engine = `pg_dump+prisma (${dumpRes.method})`;
        } else {
          this.logger.log(`pg_dump indisponibil (${dumpRes.reason}) — se folosește snapshot-ul Prisma RepeatableRead.`);
        }
      }

      // 3. Build ZIP bundle (compact JSON keeps size & serverless build time minimal)
      const zip = new AdmZip();
      const jsonFileName = isEncrypted ? 'database_full.json' : 'database_redacted.json';
      const jsonPayload = Buffer.from(
        JSON.stringify({
          metadata: {
            app: 'FleetCMD Enterprise CMMS',
            version: '2.2.0',
            backupDate,
            triggerType,
            engine,
            encrypted: isEncrypted,
            credentialsRedacted: !isEncrypted,
            timestamp: new Date().toISOString(),
            tableCount,
            recordCount,
          },
          data,
        }),
        'utf8',
      );
      zip.addFile(jsonFileName, jsonPayload);

      if (pgDumpBuffer) {
        zip.addFile('database.dump', pgDumpBuffer);
      }

      // Include disk uploads (documents/images) if directory exists
      const uploadsRoot = this.getUploadsRootDir();
      let uploadedFilesCount = 0;
      if (uploadsRoot && fs.existsSync(uploadsRoot)) {
        const files = this.listFilesRecursive(uploadsRoot);
        for (const fullFile of files) {
          const rel = path.relative(uploadsRoot, fullFile).split(path.sep).join('/');
          zip.addFile(`uploads/${rel}`, fs.readFileSync(fullFile));
          uploadedFilesCount++;
        }
      }

      const manifest = {
        app: 'FleetCMD Enterprise CMMS',
        backupDate,
        createdAt: new Date().toISOString(),
        triggerType,
        engine,
        encrypted: isEncrypted,
        credentialsRedacted: !isEncrypted,
        tableCount,
        recordCount,
        uploadedFilesCount,
        includesPgDump: Boolean(pgDumpBuffer),
      };
      zip.addFile('manifest.json', Buffer.from(JSON.stringify(manifest, null, 2), 'utf8'));

      const rawZipBuffer = zip.toBuffer();
      const finalBuffer = isEncrypted && passphrase ? encryptBufferAes256Gcm(rawZipBuffer, passphrase) : rawZipBuffer;
      const sha256 = computeSha256(finalBuffer);

      try {
        fs.writeFileSync(tmpZipPath, finalBuffer);
        fs.renameSync(tmpZipPath, finalPath);
      } catch (diskErr: any) {
        this.logger.warn(`Could not write backup file to disk (${diskErr?.message}); persisting chunks in PostgreSQL.`);
      }

      // Persist chunked binary copy in PostgreSQL so serverless/multi-container downloads never hit 4.5 MB limit or cold /tmp
      await this.persistArchiveChunks(`daily:${backupDate}`, finalBuffer);

      // Remove stale alternate extension from the same day if encryption setting changed
      const altPath = path.resolve(backupDir, `fleetcmd_backup_${backupDate}.${isEncrypted ? 'zip' : 'fleetbak'}`);
      if (fs.existsSync(altPath)) {
        try {
          fs.unlinkSync(altPath);
        } catch {
          // ignore
        }
      }

      this.cleanupOldBackups(backupDir);

      const savedLog = await this.prisma.backupLog.update({
        where: { backupDate },
        data: {
          triggerType,
          status: 'SUCCESS',
          engine,
          encrypted: isEncrypted,
          filename,
          filePath: finalPath,
          sizeBytes: finalBuffer.length,
          sha256,
          tableCount,
          recordCount,
          errorMessage: null,
          // New backup version generated -> reset downloaded flag only when a fresh auto/manual run replaces it
          downloadedToLocalAt: null,
          downloadedByUserId: null,
          downloadedByName: null,
        },
      });

      await this.recordAudit(
        triggerType === 'MANUAL' ? 'MANUAL_DAILY_BACKUP' : 'AUTO_DAILY_BACKUP',
        `Backup zilnic creat (${filename}, ${(finalBuffer.length / 1024).toFixed(1)} KB, criptat: ${isEncrypted ? 'DA' : 'NU'}, tabele: ${tableCount})`,
        actorUser,
      );

      return savedLog;
    } catch (err: any) {
      const msg = err?.message || 'Eroare necunoscută la generarea backup-ului';
      this.logger.error(`Daily backup failed (${backupDate}): ${msg}`, err?.stack);
      await this.prisma.backupLog.update({
        where: { backupDate },
        data: {
          status: 'FAILED',
          errorMessage: msg.slice(0, 500),
        },
      });
      throw err;
    } finally {
      if (fs.existsSync(tmpZipPath)) {
        try {
          fs.unlinkSync(tmpZipPath);
        } catch {}
      }
      if (fs.existsSync(tmpDumpPath)) {
        try {
          fs.unlinkSync(tmpDumpPath);
        } catch {}
      }
    }
  }

  private listFilesRecursive(dir: string): string[] {
    const out: string[] = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        out.push(...this.listFilesRecursive(full));
      } else if (entry.isFile()) {
        out.push(full);
      }
    }
    return out;
  }

  private cleanupOldBackups(backupDir: string): void {
    const retentionDays = Math.max(7, parseInt(process.env.BACKUP_RETENTION_DAYS || '30', 10) || 30);
    const nowMs = Date.now();
    const maxAgeMs = retentionDays * 24 * 60 * 60 * 1000;
    const monthlyMaxAgeMs = 180 * 24 * 60 * 60 * 1000;

    try {
      for (const name of fs.readdirSync(backupDir)) {
        const match = name.match(/^fleetcmd_backup_(\d{4}-\d{2}-\d{2})\.(fleetbak|zip)$/);
        if (!match) continue;
        const dateStr = match[1];
        const fileDateMs = Date.parse(`${dateStr}T00:00:00Z`);
        if (Number.isNaN(fileDateMs)) continue;

        const ageMs = nowMs - fileDateMs;
        const isFirstOfMonth = dateStr.endsWith('-01');
        const limit = isFirstOfMonth ? monthlyMaxAgeMs : maxAgeMs;
        if (ageMs > limit) {
          fs.unlinkSync(path.resolve(backupDir, name));
          this.logger.log(`Retention cleanup: șters backup vechi ${name}`);
        }
      }
    } catch (err: any) {
      this.logger.warn(`Retention cleanup warning: ${err?.message || err}`);
    }
  }

  async getDailyStatus() {
    await this.ensureBackupLogTable();

    const todayDate = this.getTodayDateRo();
    let todayLog = await this.prisma.backupLog.findUnique({ where: { backupDate: todayDate } });

    // Catch-up if persistent server was offline at 02:00 AM (skip fire-and-forget on Vercel serverless where containers freeze after response)
    const isServerless = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
    if (!isServerless && !todayLog && !this.activeBackupPromise) {
      void this.runDailyBackup('AUTO_CATCHUP').catch((err) => {
        this.logger.warn(`Catch-up daily backup failed: ${err?.message || err}`);
      });
      todayLog = await this.prisma.backupLog.findUnique({ where: { backupDate: todayDate } });
    }

    const recentBackups = await this.prisma.backupLog.findMany({
      orderBy: { backupDate: 'desc' },
      take: 14,
      select: {
        id: true,
        backupDate: true,
        triggerType: true,
        status: true,
        engine: true,
        encrypted: true,
        filename: true,
        sizeBytes: true,
        sha256: true,
        tableCount: true,
        recordCount: true,
        errorMessage: true,
        downloadedToLocalAt: true,
        downloadedByName: true,
        downloadedCount: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    const isStaleRunning =
      todayLog?.status === 'RUNNING' &&
      !this.activeBackupPromise &&
      Date.now() - new Date(todayLog.updatedAt).getTime() > 3 * 60 * 1000;
    const isRunning = Boolean(this.activeBackupPromise) || (todayLog?.status === 'RUNNING' && !isStaleRunning);
    const todayFileAvailable = todayLog
      ? await this.isArchiveAvailable(todayDate, todayLog.filename)
      : false;
    const needsLocalDownload =
      isRunning ||
      !todayLog ||
      todayLog.status === 'FAILED' ||
      !todayLog.downloadedToLocalAt ||
      !todayFileAvailable;

    return {
      todayDate,
      encryptionConfigured: Boolean(this.getEncryptionPassphrase()),
      isRunning,
      needsLocalDownload,
      todayBackup: todayLog
        ? {
            ...todayLog,
            filePath: undefined, // never leak server internal paths to frontend
            fileAvailable: todayFileAvailable,
          }
        : null,
      recentBackups,
    };
  }

  private doesArchiveExistSafely(filename?: string | null): boolean {
    if (!filename) return false;
    try {
      const backupDir = this.getBackupDir();
      const clean = path.basename(filename);
      const resolved = path.resolve(backupDir, clean);
      if (!resolved.startsWith(backupDir + path.sep) && resolved !== backupDir) {
        return false;
      }
      return fs.existsSync(resolved);
    } catch {
      return false;
    }
  }

  private async hasDbArchiveChunks(archiveKey: string): Promise<boolean> {
    try {
      const count = await this.prisma.backupArchiveChunk.count({ where: { archiveKey } });
      return count > 0;
    } catch {
      return false;
    }
  }

  private async isArchiveAvailable(backupDate: string, filename?: string | null): Promise<boolean> {
    if (this.doesArchiveExistSafely(filename)) return true;
    return this.hasDbArchiveChunks(`daily:${backupDate}`);
  }

  private async persistArchiveChunks(archiveKey: string, buffer: Buffer): Promise<number> {
    const totalChunks = Math.max(1, Math.ceil(buffer.length / ARCHIVE_CHUNK_SIZE));
    await this.prisma.backupArchiveChunk.deleteMany({ where: { archiveKey } });

    for (let idx = 0; idx < totalChunks; idx++) {
      const start = idx * ARCHIVE_CHUNK_SIZE;
      const end = Math.min(buffer.length, start + ARCHIVE_CHUNK_SIZE);
      const slice = buffer.subarray(start, end);
      await this.prisma.backupArchiveChunk.create({
        data: {
          archiveKey,
          chunkIndex: idx,
          totalChunks,
          data: slice,
        },
      });
    }

    // Keep DB storage lean: prune binary chunks older than 3 days (and temporary json exports older than 2 hours)
    try {
      const threeDaysAgo = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
      const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
      await this.prisma.backupArchiveChunk.deleteMany({
        where: {
          OR: [
            { createdAt: { lt: threeDaysAgo } },
            { archiveKey: { startsWith: 'json:' }, createdAt: { lt: twoHoursAgo } },
          ],
        },
      });
    } catch (e) {
      this.logger.warn('Could not prune old backup chunks', e);
    }

    return totalChunks;
  }

  private async readFullArchiveBuffer(backupDate: string, filename?: string | null): Promise<Buffer | null> {
    if (filename && this.doesArchiveExistSafely(filename)) {
      const backupDir = this.getBackupDir();
      const resolved = path.resolve(backupDir, path.basename(filename));
      return fs.readFileSync(resolved);
    }
    const chunks = await this.prisma.backupArchiveChunk.findMany({
      where: { archiveKey: `daily:${backupDate}` },
      orderBy: { chunkIndex: 'asc' },
    });
    if (chunks.length === 0) return null;
    return Buffer.concat(chunks.map((c) => Buffer.from(c.data)));
  }

  async prepareDailyManifest(requestedDate?: string, actorUser?: BackupActor) {
    await this.ensureBackupLogTable();

    const todayDate = this.getTodayDateRo();
    const targetDate = requestedDate && /^\d{4}-\d{2}-\d{2}$/.test(requestedDate) ? requestedDate : todayDate;

    let logEntry = await this.prisma.backupLog.findUnique({ where: { backupDate: targetDate } });
    let available = logEntry ? await this.isArchiveAvailable(targetDate, logEntry.filename) : false;

    if (targetDate === todayDate && (!logEntry || logEntry.status !== 'SUCCESS' || !available)) {
      logEntry = await this.runDailyBackup('MANUAL', actorUser);
      available = true;
    }

    if (!logEntry || !logEntry.filename || !available) {
      throw new NotFoundException(`Nu există fișier de backup disponibil pe server pentru data ${targetDate}.`);
    }

    const archiveKey = `daily:${targetDate}`;
    let chunkCount = await this.prisma.backupArchiveChunk.count({ where: { archiveKey } });

    // Backfill PG chunks if archive existed only on local disk
    if (chunkCount === 0 && this.doesArchiveExistSafely(logEntry.filename)) {
      const diskBuf = await this.readFullArchiveBuffer(targetDate, logEntry.filename);
      if (diskBuf) {
        chunkCount = await this.persistArchiveChunks(archiveKey, diskBuf);
      }
    }

    if (chunkCount === 0) {
      throw new NotFoundException(`Arhiva pentru data ${targetDate} nu mai este disponibilă pentru descărcare.`);
    }

    return {
      backupDate: targetDate,
      archiveKey,
      filename: path.basename(logEntry.filename),
      sizeBytes: logEntry.sizeBytes,
      sha256: logEntry.sha256,
      encrypted: logEntry.encrypted,
      contentType: logEntry.encrypted ? 'application/octet-stream' : 'application/zip',
      chunkCount,
      chunkSize: ARCHIVE_CHUNK_SIZE,
    };
  }

  async getArchiveChunk(archiveKey: string, chunkIndex: number) {
    await this.ensureBackupLogTable();
    const idx = Number(chunkIndex);
    if (!Number.isInteger(idx) || idx < 0) {
      throw new NotFoundException('Index chunk backup invalid.');
    }
    const row = await this.prisma.backupArchiveChunk.findUnique({
      where: { archiveKey_chunkIndex: { archiveKey, chunkIndex: idx } },
    });
    if (!row) {
      throw new NotFoundException(`Segmentul #${idx} al arhivei nu a fost găsit.`);
    }
    return {
      buffer: Buffer.from(row.data),
      chunkIndex: row.chunkIndex,
      totalChunks: row.totalChunks,
    };
  }

  async markDailyDownloaded(requestedDate?: string, actorUser?: BackupActor) {
    await this.ensureBackupLogTable();
    const todayDate = this.getTodayDateRo();
    const targetDate = requestedDate && /^\d{4}-\d{2}-\d{2}$/.test(requestedDate) ? requestedDate : todayDate;

    const logEntry = await this.prisma.backupLog.findUnique({ where: { backupDate: targetDate } });
    if (!logEntry) return { ok: false };

    await this.prisma.backupLog.update({
      where: { backupDate: targetDate },
      data: {
        downloadedToLocalAt: new Date(),
        downloadedByUserId: actorUser?.id || null,
        downloadedByName: actorUser?.nume || actorUser?.email || 'Administrator',
        downloadedCount: { increment: 1 },
      },
    });

    await this.recordAudit(
      'DOWNLOAD_DAILY_BACKUP',
      `Descărcare backup zilnic (${logEntry.filename || targetDate}, SHA-256: ${(logEntry.sha256 || '').slice(0, 12)}...) pe calculatorul local`,
      actorUser,
    );

    return { ok: true };
  }

  async prepareJsonExportManifest(actorUser?: BackupActor) {
    const backup = await this.generateFullBackup(actorUser);
    const jsonBuffer = Buffer.from(JSON.stringify(backup), 'utf8');
    const sha256 = computeSha256(jsonBuffer);
    const nowStr = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const filename = `fleetcmd_backup_${nowStr}.json`;
    const archiveKey = `json:${Date.now()}`;
    const chunkCount = await this.persistArchiveChunks(archiveKey, jsonBuffer);

    return {
      archiveKey,
      filename,
      sizeBytes: jsonBuffer.length,
      sha256,
      chunkCount,
      chunkSize: ARCHIVE_CHUNK_SIZE,
      tableCount: backup.metadata.tableCount,
      recordCount: backup.metadata.recordCount,
    };
  }

  async prepareDailyDownload(requestedDate?: string, actorUser?: BackupActor) {
    await this.ensureBackupLogTable();

    const todayDate = this.getTodayDateRo();
    const targetDate = requestedDate && /^\d{4}-\d{2}-\d{2}$/.test(requestedDate) ? requestedDate : todayDate;

    let logEntry = await this.prisma.backupLog.findUnique({ where: { backupDate: targetDate } });
    let available = logEntry ? await this.isArchiveAvailable(targetDate, logEntry.filename) : false;

    if (targetDate === todayDate && (!logEntry || logEntry.status !== 'SUCCESS' || !available)) {
      logEntry = await this.runDailyBackup('MANUAL', actorUser);
      available = true;
    }

    if (!logEntry || !logEntry.filename || !available) {
      throw new NotFoundException(`Nu există fișier de backup disponibil pe server pentru data ${targetDate}.`);
    }

    const cleanName = path.basename(logEntry.filename);
    const fileBuffer = await this.readFullArchiveBuffer(targetDate, logEntry.filename);
    if (!fileBuffer) {
      throw new NotFoundException(`Fișierul de backup pentru data ${targetDate} nu mai este disponibil.`);
    }
    const sha256 = computeSha256(fileBuffer);

    await this.markDailyDownloaded(targetDate, actorUser);

    return {
      filename: cleanName,
      encrypted: logEntry.encrypted,
      sha256,
      buffer: fileBuffer,
      contentType: logEntry.encrypted ? 'application/octet-stream' : 'application/zip',
    };
  }

  private async recordAudit(actiune: string, detalii: string, actorUser?: BackupActor) {
    try {
      await this.prisma.auditLog.create({
        data: {
          actiune,
          modul: 'BACKUP_BAZA_DATE',
          entitateTip: 'DATABASE',
          detalii,
          userId: actorUser?.id || null,
          userEmail: actorUser?.email || null,
          userNume: actorUser?.nume || 'SYSTEM',
          userRol: 'ADMIN',
          ipAdresa: actorUser?.ip || null,
        },
      });
    } catch (e) {
      this.logger.warn('Could not record backup event in audit log', e);
    }
  }
}
