import { Injectable, Logger, BadRequestException, NotFoundException, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { syncFluidCompletariForComanda } from '../common/fluid.utils';
import {
  normalizeTipContor,
  recalculateInterpolatedCountersForVehicle,
  resolveCounterForVehicleAtDate,
  SursaContor,
} from '../common/contor-interpolation.utils';
import {
  isTireItem,
  hasExplicitTireDimension as sharedHasExplicitTireDimension,
  parseTireDimensiune,
  parseTireMarca,
  parseTireModel,
} from '../common/tire.utils';
import { XMLParser } from 'fast-xml-parser';
import * as AdmZip from 'adm-zip';
import axios from 'axios';

export function normalizeUnitateMasura(rawUnit?: string): string {
  if (!rawUnit) return 'buc';
  const u = String(rawUnit).trim().toUpperCase();
  switch (u) {
    case 'H87': // Piece / bucată
    case 'C62': // One / unit
    case 'PCE': // Piece
    case 'EA':  // Each
    case 'NAR': // Number of articles
    case 'XPP': // Piece
    case 'ZZ':  // Mutually defined
    case 'BUC':
    case 'BUC.':
    case 'BUCATI':
    case 'BUCĂȚI':
      return 'buc';
    case 'K62': // UN/ECE Rec 20: litre per litre (folosit frecvent de ERP-uri românești pentru Litri)
    case 'LTR':
    case 'L':
    case 'LITRU':
    case 'LITRI':
      return 'L';
    case 'KGM':
    case 'KG':
    case 'KILOGRAM':
    case 'KILOGRAME':
      return 'kg';
    case 'MTR':
    case 'M':
    case 'METRU':
    case 'METRI':
    case 'LM':
    case 'ML':
      return 'm';
    case 'MTK':
    case 'M2':
    case 'MP':
      return 'mp';
    case 'MTQ':
    case 'M3':
    case 'MC':
      return 'mc';
    case 'SET':
    case 'SETURI':
      return 'set';
    default:
      return String(rawUnit).toLowerCase();
  }
}

export function parseFluidPackaging(descriere?: string, unitateMasura?: string): {
  isPackagedFluid: boolean;
  detectedVolume: number | null;
  detectedUnit: 'L' | 'kg';
  rawMatch?: string;
} {
  if (!descriere) return { isPackagedFluid: false, detectedVolume: null, detectedUnit: 'L' };
  
  const text = String(descriere).trim();
  const normalizedUM = normalizeUnitateMasura(unitateMasura || 'buc').toLowerCase();
  
  // Dacă unitatea de măsură pe factură este deja litri pur sau kg, cantitatea facturată este deja în unitate directă
  const isAlreadyDirectUnit = ['l', 'kg'].includes(normalizedUM);

  // 1. Căutare volum în Litri: ex: 60 ltr, 60ltr, 60 l, 60l, 60 litri, 208 L, 20 L, 5 L, 1000 L, 0.5 L
  // Evităm confuzia cu coduri de viscozitate precum 10W40 (unde W nu este litru)
  const literRegex = /(?:^|[\s(\[_\-\/,])(\d+(?:[.,]\d+)?)\s*(ltr|lt|litri|litru|l)(?=$|[\s)\]_\-\/,;.])/i;
  
  // 2. Căutare greutate în KG (ex: pentru vaselină, unsori): ex: 18 kg, 18kg, 180 kg
  const kgRegex = /(?:^|[\s(\[_\-\/,])(\d+(?:[.,]\d+)?)\s*(kg|kgm|kilograme|kilogram)(?=$|[\s)\]_\-\/,;.])/i;

  const literMatch = text.match(literRegex);
  if (literMatch) {
    const val = parseFloat(literMatch[1].replace(',', '.'));
    if (!isNaN(val) && val > 0) {
      return {
        isPackagedFluid: !isAlreadyDirectUnit,
        detectedVolume: val,
        detectedUnit: 'L',
        rawMatch: literMatch[0].trim(),
      };
    }
  }

  const kgMatch = text.match(kgRegex);
  if (kgMatch) {
    const val = parseFloat(kgMatch[1].replace(',', '.'));
    if (!isNaN(val) && val > 0) {
      return {
        isPackagedFluid: !isAlreadyDirectUnit,
        detectedVolume: val,
        detectedUnit: 'kg',
        rawMatch: kgMatch[0].trim(),
      };
    }
  }

  return {
    isPackagedFluid: false,
    detectedVolume: null,
    detectedUnit: 'L',
  };
}

export function parseAnafDataCreare(raw: string | number | undefined): Date {
  if (!raw) return new Date();
  const s = String(raw).trim();
  // Format YYYYMMDDHHmm or YYYYMMDDHHmmss (ex: "202608171155")
  if (/^\d{12,14}$/.test(s)) {
    const year = parseInt(s.substring(0, 4), 10);
    const month = parseInt(s.substring(4, 6), 10) - 1;
    const day = parseInt(s.substring(6, 8), 10);
    const hour = parseInt(s.substring(8, 10), 10);
    const min = parseInt(s.substring(10, 12), 10);
    const sec = s.length >= 14 ? parseInt(s.substring(12, 14), 10) : 0;
    const d = new Date(Date.UTC(year, month, day, hour, min, sec));
    if (!isNaN(d.getTime())) return d;
  }
  const d = new Date(s);
  return isNaN(d.getTime()) ? new Date() : d;
}

const NON_TIRE_PRODUCT_REGEX =
  /\b(?:vopsea|t\*vop|kober|diluant|grund|email|amorsa|chit|adeziv|silicon|spray|ulei|lubrifiant|antigel|adblue|vaselina|surub|piulita|saiba|tabla|teava|tevi|profil|electrod|bec|proiector)\b/i;

export function hasExplicitTireDimension(desc: string): boolean {
  return sharedHasExplicitTireDimension(desc);
}

export function parseDimensiune(desc: string): string {
  return parseTireDimensiune(desc, '315/80R22.5');
}

export function parseMarca(desc: string): string {
  return parseTireMarca(desc, 'Marcă Nespecificată');
}

export function parseModel(desc: string): string {
  return parseTireModel(desc, 'Standard');
}

export function isTireDescription(descriere?: string, cod?: string, categorie?: string): boolean {
  return isTireItem({
    denumire: descriere,
    codArticol: cod,
    categorie,
  });
}

export function isEcoValoareLine(descriere?: string, cod?: string, hasTireOnInvoice = false): boolean {
  const desc = String(descriere || '').trim();
  const code = String(cod || '').trim().toUpperCase();
  if (!desc && !code) return false;
  if (/\b\d{2,3}\s*\/\s*\d{2,3}\s*R\s*\d{2}(?:\.\d+)?C?\b/i.test(desc) || code.startsWith('ANV')) {
    return false;
  }
  if (/taxa\s*ulei|timbru\s*verde|ecopact|pungi|sacosa|proiector|panou\s*led|bec\s*led/i.test(desc) && code !== 'ECO') {
    return false;
  }
  if (code === 'ECO' && /eco/i.test(desc)) return true;
  if (/\beco\s*-?\s*val(?:oare|or|ue)\b/i.test(desc)) return true;
  if (hasTireOnInvoice && /^(?:eco\s*-?\s*taxa|ecotaxa|taxa\s*eco|taxa\s*mediu|taxa\s*anvelop)/i.test(desc)) {
    return true;
  }
  return false;
}

export function isCostSuplimentarCandidate(
  descriere?: string,
  cod?: string,
  valoareFaraTVA?: number,
): boolean {
  if (typeof valoareFaraTVA === 'number' && valoareFaraTVA <= 0) return false;
  const desc = String(descriere || '').trim();
  const code = String(cod || '').trim().toUpperCase();
  if (!desc && !code) return false;

  if (isTireDescription(desc, code)) return false;
  if (isEcoValoareLine(desc, code, false) || (code === 'ECO' && /eco/i.test(desc))) return false;
  if (/reducere|discount|discont|storno|bonificatie|rabat|remiza/i.test(desc)) return false;
  if (
    /c\.m\.r|scrisoare\s*transport|ecopact|proiector|panou\s*led|bec\s*led|intrerupator|sig\s*aut/i.test(desc) &&
    !/curierat|livrare|expediere/i.test(desc)
  ) {
    return false;
  }

  return (
    /^(?:servicii\s*(?:de\s*)?(?:transport|curierat|curier|livrare|expediere)|refacturare\s*transport|cheltuieli\s*(?:de\s*)?(?:transport|livrare|expediere|curierat)|taxa\s*(?:de\s*)?(?:transport|curier|curierat|livrare|expediere|ramburs|logistica|ambalaj|manipulare|urgenta|timbru\s*verde|mediu|ulei)|cost\s*(?:de\s*)?(?:transport|livrare|curier)|transport(?:\s|$|-|:)|curierat|cheltuieli\s*expediere|livrare\s*curier|ambalaj|paletizare|srvramburs)/i.test(desc) ||
    /\b(?:taxa\s*(?:de\s*)?(?:transport|curier|curierat|livrare|expediere|ramburs|ulei|mediu\s*ulei)|servicii\s*curierat|cheltuieli\s*livrare|refacturare\s*transport)\b/i.test(desc) ||
    code.includes('TRANS') ||
    code.includes('CURIER') ||
    code === '0.3 LEI'
  );
}

@Injectable()
export class EFacturaService implements OnModuleInit {
  private readonly logger = new Logger(EFacturaService.name);

  // Rate Limiting: Minimum delay of 500ms between requests (max 2 requests / sec)
  private lastRequestTime = 0;

  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit() {
    // Pe medii serverless (Vercel / Lambda) NU rulăm scanări full-table la cold start
    // pentru a nu bloca pool-ul de conexiuni Prisma și timpul de inițializare.
    if (process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME) {
      return;
    }
    // La pornire locală/VPS, verificăm și corectăm automat starea oricăror facturi rămase desincronizate
    this.recalculeazaToateFacturile().catch((err) => {
      this.logger.error('Eroare recalculeazaToateFacturile la onModuleInit: ' + err?.message);
    });
  }

  async recalculeazaToateFacturile() {
    try {
      // Selectăm STRICT coloanele necesare (fără xmlRawContent — evită transferul a ~30MB la fiecare pornire!)
      const facturi = await this.prisma.eFacturaFactura.findMany({
        select: {
          id: true,
          stare: true,
          articole: {
            select: {
              stare: true,
            },
          },
        },
      });
      let updatedCount = 0;
      for (const f of facturi) {
        const total = f.articole.length;
        if (total === 0) continue;
        const imp = f.articole.filter((a) => a.stare === 'IMPORTAT').length;
        const elm = f.articole.filter((a) => a.stare === 'ELIMINAT').length;
        let stareCorecta = f.stare;
        if (imp + elm === total) {
          stareCorecta = imp > 0 ? 'IMPORTAT_TOTAL' : 'ELIMINAT';
        } else if (imp > 0 || elm > 0) {
          stareCorecta = 'IMPORTAT_PARȚIAL';
        } else {
          stareCorecta = 'NEPROCESAT';
        }
        if (stareCorecta !== f.stare) {
          await this.prisma.eFacturaFactura.update({
            where: { id: f.id },
            data: { stare: stareCorecta },
          });
          updatedCount++;
        }
      }
      if (updatedCount > 0) {
        this.logger.log(`Recalculare completă facturi: ${updatedCount} facturi actualizate.`);
      }
    } catch (e: any) {
      this.logger.error('Eroare recalculeazaToateFacturile: ' + e?.message);
    }
  }

  // -------------------------------------------------------------------------
  // CONFIG & OAUTH2 TOKEN MANAGEMENT
  // -------------------------------------------------------------------------
  // Raw config directly from database (always with full unmasked secrets for internal services)
  async getRawConfig() {
    let cfg = await this.prisma.eFacturaConfig.findUnique({ where: { id: 'default' } });
    if (!cfg) {
      cfg = await this.prisma.eFacturaConfig.create({
        data: {
          id: 'default',
          cifFirma: 'RO12345678',
          stareCronAuto: true,
          intervalZileSyncAuto: 60,
        },
      });
    }
    return cfg;
  }

  // Public/Sanitized config for API responses (masks secrets for non-admin clients)
  async getPublicConfig(isAdmin: boolean = false) {
    const cfg = await this.getRawConfig();
    if (!isAdmin) {
      return {
        ...cfg,
        clientSecret: cfg.clientSecret ? '••••••••' : null,
        accessToken: cfg.accessToken ? `${cfg.accessToken.substring(0, 8)}••••••••` : null,
        refreshToken: cfg.refreshToken ? `${cfg.refreshToken.substring(0, 8)}••••••••` : null,
      };
    }
    return cfg;
  }

  // Backward-compatible getConfig: defaults to true (unmasked) for all internal service calls!
  async getConfig(forAdmin: boolean = true) {
    if (!forAdmin) {
      return this.getPublicConfig(false);
    }
    return this.getRawConfig();
  }

  async updateConfig(data: {
    cifFirma?: string;
    clientId?: string;
    clientSecret?: string;
    redirectUri?: string;
    accessToken?: string;
    refreshToken?: string;
    accessTokenExpiresAt?: string | Date;
    refreshTokenExpiresAt?: string | Date;
    stareCronAuto?: boolean;
    intervalZileSyncAuto?: number;
  }) {
    const existing = await this.getRawConfig();

    const isSecretMasked = data.clientSecret && data.clientSecret.includes('••••');
    const isAccessMasked = data.accessToken && data.accessToken.includes('••••');
    const isRefreshMasked = data.refreshToken && data.refreshToken.includes('••••');

    return this.prisma.eFacturaConfig.update({
      where: { id: 'default' },
      data: {
        ...(data.cifFirma ? { cifFirma: data.cifFirma.trim().toUpperCase() } : {}),
        ...(data.clientId !== undefined ? { clientId: data.clientId } : {}),
        ...(data.clientSecret !== undefined && !isSecretMasked ? { clientSecret: data.clientSecret } : {}),
        ...(data.redirectUri !== undefined ? { redirectUri: data.redirectUri } : {}),
        ...(data.accessToken !== undefined && !isAccessMasked ? { accessToken: data.accessToken } : {}),
        ...(data.refreshToken !== undefined && !isRefreshMasked ? { refreshToken: data.refreshToken } : {}),
        ...(data.accessTokenExpiresAt ? { accessTokenExpiresAt: new Date(data.accessTokenExpiresAt) } : {}),
        ...(data.refreshTokenExpiresAt ? { refreshTokenExpiresAt: new Date(data.refreshTokenExpiresAt) } : {}),
        ...(data.stareCronAuto !== undefined ? { stareCronAuto: data.stareCronAuto } : {}),
        ...(data.intervalZileSyncAuto !== undefined ? { intervalZileSyncAuto: Number(data.intervalZileSyncAuto) } : {}),
      },
    });
  }

  // GENERARE URL AUTORIZARE ANAF OAUTH2 (Pasul 2)
  async generateAuthorizeUrl(): Promise<{ url: string; redirectUri: string }> {
    const cfg = await this.getRawConfig();
    if (!cfg.clientId) {
      throw new BadRequestException('Vă rugăm să introduceți mai întâi Client ID în configurația ANAF.');
    }
    const redirectUri = (cfg.redirectUri || 'https://fleet-cmd.vercel.app/efactura').trim();
    const authorizeUrl = `https://logincert.anaf.ro/anaf-oauth2/v1/authorize?response_type=code&client_id=${cfg.clientId.trim()}&redirect_uri=${encodeURIComponent(redirectUri)}&token_content_type=jwt`;

    return { url: authorizeUrl, redirectUri };
  }

  // BEVÁLTÁS: EXCHANGE AUTHORIZATION CODE FOR JWT ACCESS & REFRESH TOKENS (Pasul 3)
  async exchangeCodeForToken(code: string) {
    if (!code) throw new BadRequestException('Codul de autorizare este obligatoriu.');
    const cfg = await this.getRawConfig();
    if (!cfg.clientId || !cfg.clientSecret) {
      throw new BadRequestException('Client ID și Client Secret sunt obligatorii pentru schimbul de token-uri.');
    }

    const redirectUri = cfg.redirectUri || 'https://fleet-cmd.vercel.app/efactura';
    const cleanCode = code.trim();

    this.logger.log(`Schimbare Cod Autorizare ANAF (${cleanCode.substring(0, 10)}...) pe token-uri JWT...`);

    const authHeader = 'Basic ' + Buffer.from(`${cfg.clientId}:${cfg.clientSecret}`).toString('base64');
    const params = new URLSearchParams({
      grant_type: 'authorization_code',
      code: cleanCode,
      redirect_uri: redirectUri,
      token_content_type: 'jwt',
    });

    try {
      const response = await this.executeWithRetry(() =>
        axios.post('https://logincert.anaf.ro/anaf-oauth2/v1/token', params.toString(), {
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            Authorization: authHeader,
          },
        })
      );

      if (response.data && response.data.access_token) {
        const accessToken = response.data.access_token;
        const refreshToken = response.data.refresh_token;
        const expiresInSec = response.data.expires_in || 7776000; // 90 zile default
        const refreshExpiresInSec = response.data.refresh_token_expires_in || 31536000; // 365 zile default

        const accessTokenExpiresAt = new Date(Date.now() + expiresInSec * 1000);
        const refreshTokenExpiresAt = new Date(Date.now() + refreshExpiresInSec * 1000);

        const updatedConfig = await this.prisma.eFacturaConfig.update({
          where: { id: 'default' },
          data: {
            accessToken,
            refreshToken,
            accessTokenExpiresAt,
            refreshTokenExpiresAt,
          },
        });

        this.logger.log(` Token-urile JWT ANAF au fost generate și salvate cu succes! Expiră la: ${accessTokenExpiresAt.toISOString()}`);
        return {
          mesaj: ' Token-urile OAuth2 ANAF au fost obținute și salvate cu succes în baza de date!',
          accessTokenExpiresAt,
          refreshTokenExpiresAt,
          config: updatedConfig,
        };
      } else {
        throw new BadRequestException('Răspunsul de la ANAF nu a inclus un access_token valid.');
      }
    } catch (err: any) {
      this.logger.error(`Eroare la schimbul de cod ANAF: ${err?.response?.data?.error_description || err?.message || err}`);
      throw new BadRequestException(`Eroare autorizare ANAF: ${err?.response?.data?.error_description || err?.response?.data?.error || err?.message}`);
    }
  }

  // Auto-refresh OAuth2 token 48h before 90-day expiration
  async refreshOAuthTokenIfNeeded(): Promise<string | null> {
    const cfg = await this.getRawConfig();
    if (!cfg.accessToken) {
      this.logger.warn('Access Token ANAF e-Factura nu este configurat.');
      return null;
    }

    const now = new Date();
    const expiresAt = cfg.accessTokenExpiresAt ? new Date(cfg.accessTokenExpiresAt) : null;
    const hoursLeft = expiresAt ? (expiresAt.getTime() - now.getTime()) / (1000 * 60 * 60) : 0;

    // Refresh if expiring in less than 48 hours and refresh token is available
    if (expiresAt && hoursLeft < 48 && cfg.refreshToken) {
      this.logger.log(`AccessToken ANAF expiră în ${hoursLeft.toFixed(1)} ore. Inițiere auto-refresh token...`);
      try {
        const authHeader = 'Basic ' + Buffer.from(`${cfg.clientId}:${cfg.clientSecret}`).toString('base64');
        const params = new URLSearchParams({
          grant_type: 'refresh_token',
          refresh_token: cfg.refreshToken!,
          token_content_type: 'jwt',
        });

        const response = await this.executeWithRetry(() =>
          axios.post('https://logincert.anaf.ro/anaf-oauth2/v1/token', params.toString(), {
            headers: {
              'Content-Type': 'application/x-www-form-urlencoded',
              Authorization: authHeader,
            },
          })
        );

        if (response.data && response.data.access_token) {
          const newAccess = response.data.access_token;
          const newRefresh = response.data.refresh_token || cfg.refreshToken;
          const expiresInSec = response.data.expires_in || 7776000; // 90 days default
          const newExpiresAt = new Date(Date.now() + expiresInSec * 1000);

          await this.prisma.eFacturaConfig.update({
            where: { id: 'default' },
            data: {
              accessToken: newAccess,
              refreshToken: newRefresh,
              accessTokenExpiresAt: newExpiresAt,
            },
          });

          this.logger.log(` Token OAuth2 ANAF reînnoit automat cu succes! Expiră la: ${newExpiresAt.toISOString()}`);
          return newAccess;
        }
      } catch (err: any) {
        this.logger.error(`Eroare la auto-refresh token ANAF: ${err?.response?.data?.error_description || err?.message || err}`);
      }
    }

    return cfg.accessToken;
  }

  // -------------------------------------------------------------------------
  // RATE LIMITER & EXPONENTIAL BACKOFF WITH JITTER
  // -------------------------------------------------------------------------
  private async enforceRateLimit(): Promise<void> {
    const now = Date.now();
    const timeSinceLast = now - this.lastRequestTime;
    const minIntervalMs = 500; // Max 2 requests / sec

    if (timeSinceLast < minIntervalMs) {
      const waitTime = minIntervalMs - timeSinceLast;
      await new Promise((resolve) => setTimeout(resolve, waitTime));
    }
    this.lastRequestTime = Date.now();
  }

  public async executeWithRetry<T>(fn: () => Promise<T>, maxRetries = 5): Promise<T> {
    let attempt = 0;

    while (attempt <= maxRetries) {
      await this.enforceRateLimit();
      try {
        return await fn();
      } catch (error: any) {
        attempt++;
        const statusCode = error?.response?.status;
        const isTransient = [429, 502, 503, 504].includes(statusCode) || error.code === 'ECONNRESET';

        if (attempt > maxRetries || !isTransient) {
          this.logger.error(`Apel ANAF eșuat definitiv după ${attempt} încercări (Status HTTP ${statusCode || 'UNKNOWN'}).`);
          throw error;
        }

        // Exponential Backoff: T_wait = 2^attempt * 5000ms + random_jitter (0-1000ms)
        const baseWait = Math.pow(2, attempt) * 5000;
        const jitter = Math.floor(Math.random() * 1000);
        const waitMs = Math.min(baseWait + jitter, 60000);

        this.logger.warn(`Încercare ANAF #${attempt} eșuată (HTTP ${statusCode}). Reîncercare peste ${Math.round(waitMs / 1000)}s...`);
        await new Promise((resolve) => setTimeout(resolve, waitMs));
      }
    }
    throw new BadRequestException('Eroare conexiune ANAF.');
  }

  public syncStatus = {
    inProgress: false,
    zile: 15,
    totalMessages: 0,
    processed: 0,
    downloaded: 0,
    duplicates: 0,
    startTime: null as Date | null,
    endTime: null as Date | null,
    errorMessage: null as string | null,
  };

  getSyncStatus() {
    return this.syncStatus;
  }

  // -------------------------------------------------------------------------
  // HYBRID SYNC: FETCH MESSAGES & DEDUPLICATE & DOWNLOAD UBL 2.1 XML
  // -------------------------------------------------------------------------
  async syncFacturi(zile = 60) {
    if (this.syncStatus.inProgress) {
      return {
        mesaj: 'O sincronizare ANAF este deja în curs de desfășurare în fundal.',
        syncStatus: this.syncStatus,
      };
    }

    const safeZile = Math.min(Math.max(1, Number(zile) || 60), 60);
    this.syncStatus = {
      inProgress: true,
      zile: safeZile,
      totalMessages: 0,
      processed: 0,
      downloaded: 0,
      duplicates: 0,
      startTime: new Date(),
      endTime: null,
      errorMessage: null,
    };

    // Lansăm procesul în fundal fără a bloca conexiunea HTTP (evităm timeout-ul)
    this.executeBackgroundSync(safeZile).catch((err) => {
      this.logger.error(`Eroare neprevăzută în background sync ANAF: ${err?.message || err}`);
    });

    return {
      mesaj: `Sincronizarea e-Factura pe ultimele ${safeZile} zile a fost pornită în fundal.`,
      syncStatus: this.syncStatus,
    };
  }

  private async executeBackgroundSync(safeZile: number) {
    try {
      const cfg = await this.getRawConfig();
      const token = await this.refreshOAuthTokenIfNeeded();

      if (!token) {
        throw new BadRequestException('Vă rugăm să configurați Token-ul OAuth2 ANAF e-Factura în Setări.');
      }

      const cif = cfg.cifFirma.replace(/[^0-9]/g, ''); // CUI fără RO pentru API ANAF
      this.logger.log(`Inițiere sincronizare e-Factura pentru CUI ${cif} pe ultimele ${safeZile} zile...`);

      // ANAF listaMesajePaginatieFactura: startTime, endTime (milisecunde), cif, pagina
      const nowMs = Date.now() - 60000;
      const startMs = nowMs - safeZile * 24 * 60 * 60 * 1000;

      const mesajeList: any[] = [];
      let currentPage = 1;
      let totalPages = 1;

      while (currentPage <= totalPages) {
        const url = `https://api.anaf.ro/prod/FCTEL/rest/listaMesajePaginatieFactura?startTime=${startMs}&endTime=${nowMs}&cif=${cif}&pagina=${currentPage}&filtru=P`;
        try {
          const response = await this.executeWithRetry(() =>
            axios.get(url, {
              headers: { Authorization: `Bearer ${token}` },
            })
          );
          const pageData = response.data;
          const pageMessages = pageData?.mesaje || pageData?.lista_mesaje || [];
          mesajeList.push(...pageMessages);

          totalPages = pageData?.numar_total_pagini ? Number(pageData.numar_total_pagini) : 1;
          this.logger.log(`Pagină e-Factura ${currentPage}/${totalPages} descărcată (${pageMessages.length} mesaje).`);
          currentPage++;
        } catch (err: any) {
          const errMsg = err?.response?.data?.message || err?.response?.data?.error || err?.message || 'Eroare conexiune ANAF';
          this.logger.error(`Eroare la interogarea paginii ${currentPage} ANAF: ${errMsg}`);
          throw new Error(`Eroare ANAF SPV la interogarea paginii ${currentPage}: ${errMsg}`);
        }
      }

      const runDbWithPoolRetry = async <T>(op: () => Promise<T>, label: string): Promise<T> => {
        let lastErr: any;
        for (let attempt = 1; attempt <= 3; attempt++) {
          try {
            return await op();
          } catch (err: any) {
            lastErr = err;
            const msg = String(err?.message || '');
            const isPoolTransient =
              err?.code === 'P2024' ||
              /connection pool|timed out fetching a new connection|can't reach database/i.test(msg);
            if (!isPoolTransient || attempt >= 3) throw err;
            this.logger.warn(
              `Pool Prisma ocupat la ${label} (încercare ${attempt}/3). Reîncercare peste ${attempt * 2}s...`,
            );
            await new Promise((r) => setTimeout(r, attempt * 2000));
          }
        }
        throw lastErr;
      };

      // Preîncărcăm toate ID-urile existente în DB pentru verificare O(1) instantanee
      const existingDbFacturi = await runDbWithPoolRetry(
        () =>
          this.prisma.eFacturaFactura.findMany({
            select: { idDescarcare: true },
          }),
        'eFacturaFactura.findMany(idDescarcare)',
      );
      const existingIdSet = new Set(existingDbFacturi.map((f) => String(f.idDescarcare)));

      // Preîncărcăm furnizorii excluși automat (telecom, utilități, catering/protocol etc.)
      const activeExclusi = await runDbWithPoolRetry(
        () =>
          this.prisma.eFacturaFurnizorExclus.findMany({
            where: { activ: true },
            select: { cif: true },
          }),
        'eFacturaFurnizorExclus.findMany',
      );
      const furnizoriExclusiSet = new Set(activeExclusi.map((f) => f.cif));

      // Sortăm descrescător după data_creare: facturile cele mai recente (azi, ieri) se descarcă primele!
      mesajeList.sort((a, b) => (Number(b.data_creare) || 0) - (Number(a.data_creare) || 0));

      this.syncStatus.totalMessages = mesajeList.length;
      this.logger.log(`Total facturi primite găsite în ANAF SPV pe ${safeZile} zile: ${mesajeList.length} (${furnizoriExclusiSet.size} reguli excludere activă)`);

      for (const msg of mesajeList) {
        this.syncStatus.processed++;
        const idDescarcare = String(msg.id_descarcare || msg.id || '');
        if (!idDescarcare) continue;

        // Ignorăm mesajele care nu sunt facturi primite de la furnizori
        const tipMesaj = (msg.tip || '').toUpperCase();
        if (tipMesaj && !tipMesaj.includes('PRIMITA')) {
          continue;
        }

        // Ignorăm mesajele de sistem / erori de validare transmise de ANAF
        const detaliiMesaj = (msg.detalii || '').toLowerCase();
        if (
          tipMesaj.includes('EROARE') ||
          tipMesaj.includes('ERORI') ||
          detaliiMesaj.includes('erori de validare') ||
          detaliiMesaj.includes('eroare validare')
        ) {
          this.logger.warn(`Mesaj de eroare de validare ANAF ignorat (id: ${idDescarcare}): ${msg.detalii}`);
          continue;
        }

        // 1. DEDUPLICARE INSTANTANEE ÎN MEMORIE
        if (existingIdSet.has(idDescarcare)) {
          this.syncStatus.duplicates++;
          continue;
        }

        // 2. DESCĂRCARE ARCHIVĂ ZIP DUPĂ ID_DESCARCARE
        try {
          const downloadUrl = `https://api.anaf.ro/prod/FCTEL/rest/descarcare?id=${idDescarcare}`;
          const zipResponse = await this.executeWithRetry(() =>
            axios.get(downloadUrl, {
              headers: { Authorization: `Bearer ${token}` },
              responseType: 'arraybuffer',
            })
          );

          const zipBuffer = Buffer.from(zipResponse.data);
          const zip = new AdmZip(zipBuffer);
          const zipEntries = zip.getEntries();

          let xmlRawContent: string | null = null;
          for (const entry of zipEntries) {
            if (entry.entryName.endsWith('.xml') && !entry.entryName.includes('semnatura')) {
              xmlRawContent = entry.getData().toString('utf8');
              break;
            }
          }

          if (!xmlRawContent && zipEntries.length > 0) {
            xmlRawContent = zipEntries[0].getData().toString('utf8');
          }

          if (xmlRawContent) {
            // 3. PARSARE UBL 2.1 XML FACTURĂ
            const parsedInvoice = this.parseUBL21Xml(xmlRawContent, msg);

            // DOAR FACTURI PRIMITE (ACHIZIȚII / FURNIZORI) - Ignorăm facturile emise de noi către clienți
            const cifVanzatorClean = (parsedInvoice.cifVanzator || msg.cif_emitent || '').replace(/[^0-9]/g, '');
            if (cifVanzatorClean === cif) {
              continue;
            }

            // 4. PERSISTENȚĂ ÎN BAZA DE DATE PRISMA
            // Dacă furnizorul este în lista de excludere automată (telecom, utilități, chirie etc.), intră direct ca ELIMINAT
            const isExclusAutomat = furnizoriExclusiSet.has(cifVanzatorClean);
            const stareFacturaInitiala = isExclusAutomat ? 'ELIMINAT' : 'NEPROCESAT';
            const stareArticolInitiala = isExclusAutomat ? 'ELIMINAT' : 'NEPROCESAT';

            await this.prisma.eFacturaFactura.create({
              data: {
                idDescarcare: String(idDescarcare),
                numarInregistrare: String(msg.numar_solicitare || msg.id || ''),
                cifVanzator: parsedInvoice.cifVanzator || msg.cif_emitent || 'N/A',
                numeVanzator: parsedInvoice.numeVanzator || msg.detalii || 'Furnizor Nespecificat',
                cifCumparator: parsedInvoice.cifCumparator || cfg.cifFirma,
                numarFactura: parsedInvoice.numarFactura || `FAC-${idDescarcare}`,
                dataFactura: parsedInvoice.dataFactura || new Date(),
                dataMesaj: parseAnafDataCreare(msg.data_creare),
                valoareTotala: parsedInvoice.valoareTotala || Number(msg.valoare || 0),
                moneda: parsedInvoice.moneda || 'RON',
                tipFactura: parsedInvoice.tipFactura || 'FACTURA',
                stare: stareFacturaInitiala,
                xmlRawContent: xmlRawContent,
                articole: {
                  create: parsedInvoice.items.map((item, idx) => ({
                    numarLinie: idx + 1,
                    descrierePiesa: item.descrierePiesa,
                    codArticolFurnizor: item.codArticolFurnizor,
                    cantitate: item.cantitate,
                    unitateMasura: item.unitateMasura,
                    pretUnitar: item.pretUnitar,
                    valoareFaraTVA: item.valoareFaraTVA,
                    valoareTVA: item.valoareTVA,
                    cotaTVA: item.cotaTVA,
                    stare: stareArticolInitiala,
                  })),
                },
              },
            });
            this.syncStatus.downloaded++;
            existingIdSet.add(idDescarcare);
          }
        } catch (err: any) {
          this.logger.error(`Eroare la descărcarea/parsarea facturii idDescarcare ${idDescarcare}: ${err?.message}`);
        }
      }

      await this.prisma.eFacturaConfig.update({
        where: { id: 'default' },
        data: { ultimulSyncSucces: new Date() },
      });
      this.logger.log(`Sincronizare finalizată: ${this.syncStatus.downloaded} facturi noi, ${this.syncStatus.duplicates} duplicate.`);
    } catch (err: any) {
      const rawMsg = String(err?.message || 'Eroare sincronizare');
      if (err?.code === 'P2024' || /connection pool|timed out fetching a new connection/i.test(rawMsg)) {
        this.syncStatus.errorMessage =
          'Baza de date a fost temporar supraîncărcată (timeout conexiune). Încercați din nou peste câteva secunde.';
      } else {
        this.syncStatus.errorMessage = rawMsg;
      }
      this.logger.error(`Eroare la sincronizarea de fundal: ${rawMsg}`);
    } finally {
      this.syncStatus.inProgress = false;
      this.syncStatus.endTime = new Date();
    }
  }

  // -------------------------------------------------------------------------
  // UBL 2.1 XML PARSER (INVOICE, SUPPLIER, LINES, ITEMS)
  // -------------------------------------------------------------------------
  private parseUBL21Xml(xmlContent: string, msgMeta: any) {
    const parser = new XMLParser({
      ignoreAttributes: false,
      attributeNamePrefix: '@_',
      removeNSPrefix: true, // Elimină namespace-urile cbc:, cac: etc. pentru parsare curată
    });

    const parsed = parser.parse(xmlContent);
    const invoice = parsed.Invoice || parsed.CreditNote || {};

    const extractText = (val: any): string => {
      if (val === null || val === undefined) return '';
      if (typeof val === 'object') {
        return String(val['#text'] ?? val['text'] ?? val['value'] ?? '').trim();
      }
      const s = String(val).trim();
      return s === '[object Object]' ? '' : s;
    };

    const numarFactura = extractText(invoice.ID) || `FAC-${msgMeta.id_descarcare || Date.now()}`;
    const dataFacturaRaw = extractText(invoice.IssueDate) || extractText(invoice.TaxPointDate);
    const dataFactura = dataFacturaRaw ? new Date(dataFacturaRaw) : new Date();

    // Furnizor / Vanzator
    const supplierParty = invoice.AccountingSupplierParty?.Party || {};
    const numeVanzator =
      extractText(supplierParty.PartyName?.Name) ||
      extractText(supplierParty.PartyLegalEntity?.RegistrationName) ||
      extractText(msgMeta.detalii) ||
      'Furnizor Nespecificat';

    const cifVanzator =
      extractText(supplierParty.PartyTaxScheme?.CompanyID) ||
      extractText(supplierParty.PartyIdentification?.ID) ||
      extractText(msgMeta.cif_emitent) ||
      'N/A';

    // Cumpărător
    const customerParty = invoice.AccountingCustomerParty?.Party || {};
    const cifCumparator =
      extractText(customerParty.PartyTaxScheme?.CompanyID) ||
      extractText(customerParty.PartyIdentification?.ID) ||
      'N/A';

    // Totaluri (Prioritizăm TaxInclusiveAmount pentru că PayableAmount este 0 la achizițiile plătite pe loc / POS / bon / avans)
    const monetaryTotal = invoice.LegalMonetaryTotal || {};
    let valoareTotala = Number(
      monetaryTotal.TaxInclusiveAmount?.['#text'] ??
      monetaryTotal.TaxInclusiveAmount ??
      monetaryTotal.PayableAmount?.['#text'] ??
      monetaryTotal.PayableAmount ??
      msgMeta.valoare ??
      0
    );
    const moneda =
      monetaryTotal.TaxInclusiveAmount?.['@_currencyID'] ||
      monetaryTotal.PayableAmount?.['@_currencyID'] ||
      extractText(invoice.DocumentCurrencyCode) ||
      'RON';

    // Linii Factură (InvoiceLine)
    const rawLines = invoice.InvoiceLine || invoice.CreditNoteLine || [];
    const linesArray = Array.isArray(rawLines) ? rawLines : [rawLines];

    const items: Array<{
      descrierePiesa: string;
      codArticolFurnizor?: string;
      cantitate: number;
      unitateMasura: string;
      pretUnitar: number;
      valoareFaraTVA: number;
      valoareTVA: number;
      cotaTVA: number;
    }> = [];

    const cleanCifVanzatorDigits = (cifVanzator || '').replace(/[^0-9]/g, '') || 'ART';

    linesArray.forEach((line: any, idx: number) => {
      if (!line) return;
      const itemNode = line.Item || {};
      const rawName = extractText(itemNode.Name);
      const rawDesc = extractText(itemNode.Description);
      
      let descrierePiesa = rawName || rawDesc || 'Articol Nespecificat';
      if (rawName && rawDesc && rawName.toLowerCase() !== rawDesc.toLowerCase()) {
        descrierePiesa = `${rawName} (${rawDesc})`;
      }

      const sellersId = extractText(itemNode.SellersItemIdentification?.ID);
      const standardId = extractText(itemNode.StandardItemIdentification?.ID);
      const classificationId = extractText(itemNode.CommodityClassification?.ItemClassificationCode);
      
      // Dacă furnizorul nu a specificat un cod de articol în XML, generăm automat: CUI Furnizor + "-" + Număr Linie (ex: 55358546-1)
      const generatedDefaultCode = `${cleanCifVanzatorDigits}-${idx + 1}`;
      const codArticolFurnizor = sellersId || standardId || (classificationId && classificationId.length > 3 ? classificationId : generatedDefaultCode);

      const qtyNode = line.InvoicedQuantity || line.CreditedQuantity || { '#text': 1 };
      const rawCant = Number(qtyNode['#text'] ?? qtyNode ?? 1);
      const cantitate = isNaN(rawCant) ? 1 : rawCant;
      const unitateMasura = normalizeUnitateMasura(qtyNode['@_unitCode'] || 'buc');

      const lineAmountNode = line.LineExtensionAmount || {};
      const rawLineVal = Number(lineAmountNode['#text'] ?? lineAmountNode ?? 0);
      const valoareFaraTVA = Number((isNaN(rawLineVal) ? 0 : rawLineVal).toFixed(2));

      const priceNode = line.Price?.PriceAmount || {};
      const rawPriceAttr = priceNode['#text'] ?? priceNode;
      const hasExplicitPrice =
        rawPriceAttr !== undefined &&
        rawPriceAttr !== null &&
        typeof rawPriceAttr !== 'object' &&
        String(rawPriceAttr).trim() !== '';

      let pretUnitar = 0;
      if (hasExplicitPrice) {
        const parsedPrice = Number(rawPriceAttr);
        if (!isNaN(parsedPrice)) {
          // Dacă totalul liniei e negativ și cantitatea pozitivă (ex. -50 RON reducere pe 1 buc), aliniem semnul prețului
          pretUnitar = valoareFaraTVA < 0 && cantitate > 0 && parsedPrice > 0 ? -parsedPrice : parsedPrice;
        }
      } else {
        pretUnitar = cantitate !== 0 ? valoareFaraTVA / cantitate : valoareFaraTVA;
      }
      pretUnitar = Number((isNaN(pretUnitar) ? 0 : pretUnitar).toFixed(2));

      const taxCategory = itemNode.ClassifiedTaxCategory || line.TaxTotal?.TaxSubtotal?.TaxCategory || {};
      const cotaTVA = Number(taxCategory.Percent ?? 19);
      const valoareTVA = Number((valoareFaraTVA * (cotaTVA / 100)).toFixed(2));

      items.push({
        descrierePiesa: String(descrierePiesa),
        codArticolFurnizor: codArticolFurnizor ? String(codArticolFurnizor) : undefined,
        cantitate,
        unitateMasura: String(unitateMasura),
        pretUnitar,
        valoareFaraTVA,
        valoareTVA,
        cotaTVA: isNaN(cotaTVA) ? 19 : cotaTVA,
      });
    });

    // Suport reduceri comerciale globale la nivel de document UBL (<AllowanceCharge> cu ChargeIndicator = false)
    const rawAllowanceCharges = invoice.AllowanceCharge
      ? Array.isArray(invoice.AllowanceCharge)
        ? invoice.AllowanceCharge
        : [invoice.AllowanceCharge]
      : [];
    const taxExclusiveTotal = Number(
      monetaryTotal.TaxExclusiveAmount?.['#text'] ?? monetaryTotal.TaxExclusiveAmount ?? NaN
    );
    const itemsNetSum = Number(items.reduce((acc, it) => acc + it.valoareFaraTVA, 0).toFixed(2));
    if (
      rawAllowanceCharges.length > 0 &&
      !isNaN(taxExclusiveTotal) &&
      itemsNetSum - taxExclusiveTotal > 0.05
    ) {
      rawAllowanceCharges.forEach((ac: any, acIdx: number) => {
        const indicator = String(ac?.ChargeIndicator ?? '').trim().toLowerCase();
        if (indicator === 'false' || indicator === '0') {
          const acAmount = Number(ac?.Amount?.['#text'] ?? ac?.Amount ?? 0);
          if (!isNaN(acAmount) && acAmount > 0.01) {
            const acCotaTva = Number(ac?.TaxCategory?.Percent ?? 19);
            const acValFara = Number((-acAmount).toFixed(2));
            const acValTva = Number((acValFara * ((isNaN(acCotaTva) ? 19 : acCotaTva) / 100)).toFixed(2));
            const acReason =
              extractText(ac?.AllowanceChargeReason) || `Reducere comercială factură #${acIdx + 1}`;
            items.push({
              descrierePiesa: acReason,
              codArticolFurnizor: `RED-${acIdx + 1}`,
              cantitate: 1,
              unitateMasura: 'buc',
              pretUnitar: acValFara,
              valoareFaraTVA: acValFara,
              valoareTVA: acValTva,
              cotaTVA: isNaN(acCotaTva) ? 19 : acCotaTva,
            });
          }
        }
      });
    }

    // Dacă valoareTotala a rezultat 0 (de ex. la facturi cu plată integrală pe loc / bon / card), calculăm din liniile facturii
    if ((isNaN(valoareTotala) || valoareTotala === 0) && items.length > 0) {
      const sumLinii = items.reduce((acc, it) => acc + (it.valoareFaraTVA + it.valoareTVA), 0);
      if (sumLinii !== 0) {
        valoareTotala = Number(sumLinii.toFixed(2));
      }
    } else {
      valoareTotala = Number(valoareTotala.toFixed(2));
    }

    const typeCode = extractText(invoice.InvoiceTypeCode || invoice.CreditNoteTypeCode);
    const isStorno = Boolean(parsed.CreditNote) || typeCode === '381' || valoareTotala < 0;

    return {
      numarFactura: String(numarFactura),
      dataFactura,
      numeVanzator: String(numeVanzator),
      cifVanzator: String(cifVanzator),
      cifCumparator: String(cifCumparator),
      valoareTotala: isNaN(valoareTotala) ? 0 : valoareTotala,
      moneda: String(moneda),
      tipFactura: isStorno ? 'STORNO' : 'FACTURA',
      items,
    };
  }

  // -------------------------------------------------------------------------
  // ÎNCĂRCARE DIRECTĂ FIȘIERE XML / ZIP (DIN SPV)
  // -------------------------------------------------------------------------
  // -------------------------------------------------------------------------
  // ÎNCĂRCARE DIRECTĂ FIȘIERE XML / ZIP (DIN SPV) CU DEDUPLICARE AVANSATĂ
  // -------------------------------------------------------------------------
  async incarcaFisiereXmlSauZip(files: Array<{ numeFisier: string; continutBase64: string }>) {
    const cfg = await this.getRawConfig();
    let procesateCount = 0;
    let duplicateCount = 0;
    let eroriCount = 0;
    const facturiSalvate: any[] = [];
    const seenInBatch = new Set<string>();

    const activeExclusi = await this.prisma.eFacturaFurnizorExclus.findMany({
      where: { activ: true },
      select: { cif: true },
    });
    const furnizoriExclusiSet = new Set(activeExclusi.map((f) => f.cif));

    for (const f of files) {
      try {
        const buffer = Buffer.from(f.continutBase64, 'base64');
        const xmlStrings: Array<{ xml: string; nume: string }> = [];

        if (f.numeFisier.toLowerCase().endsWith('.zip')) {
          const zip = new AdmZip(buffer);
          const zipEntries = zip.getEntries();
          for (const entry of zipEntries) {
            if (entry.entryName.toLowerCase().endsWith('.xml') && !entry.entryName.toLowerCase().includes('semnatura')) {
              xmlStrings.push({ xml: entry.getData().toString('utf8'), nume: entry.entryName });
            }
          }
        } else {
          // Direct XML
          xmlStrings.push({ xml: buffer.toString('utf8'), nume: f.numeFisier });
        }

        for (const item of xmlStrings) {
          const parsed = this.parseUBL21Xml(item.xml, { id_descarcare: Date.now() });
          
          const cleanNumar = (parsed.numarFactura || '').trim();
          const cleanCif = (parsed.cifVanzator || '').replace(/[^0-9]/g, '');
          const batchKey = `${cleanNumar.toLowerCase()}_${cleanCif}`;

          // Verificare duplicat în cadrul aceluiași lot de fișiere
          if (seenInBatch.has(batchKey)) {
            duplicateCount++;
            continue;
          }
          seenInBatch.add(batchKey);

          const idDescarcare = `UPLOAD-${cleanNumar}-${cleanCif}`.replace(/[^a-zA-Z0-9_-]/g, '_');

          // 1. Verificare dacă factura există deja după idDescarcare (fără a încărca xmlRawContent)
          let exist: { id: string; cifVanzator: string | null } | null =
            await this.prisma.eFacturaFactura.findUnique({
              where: { idDescarcare },
              select: { id: true, cifVanzator: true },
            });

          // 2. Verificare dacă factura a fost deja importată după Număr Factură + CIF Vânzător (ex. din SPV sync sau alte încărcări)
          if (!exist && cleanNumar) {
            const potentialDuplicates = await this.prisma.eFacturaFactura.findMany({
              where: {
                numarFactura: cleanNumar,
              },
              select: { id: true, cifVanzator: true },
            });

            exist = potentialDuplicates.find((p) => {
              const pCif = (p.cifVanzator || '').replace(/[^0-9]/g, '');
              return pCif && cleanCif && (pCif === cleanCif || pCif.includes(cleanCif) || cleanCif.includes(pCif));
            }) || null;
          }

          if (exist) {
            duplicateCount++;
            continue;
          }

          const isExclusAutomat = furnizoriExclusiSet.has(cleanCif);
          const stareFacturaInitiala = isExclusAutomat ? 'ELIMINAT' : 'NEPROCESAT';
          const stareArticolInitiala = isExclusAutomat ? 'ELIMINAT' : 'NEPROCESAT';

          const savedFactura = await this.prisma.eFacturaFactura.create({
            data: {
              idDescarcare,
              numarInregistrare: `UPLOAD-${Date.now()}`,
              cifVanzator: parsed.cifVanzator || 'N/A',
              numeVanzator: parsed.numeVanzator || 'Furnizor Nespecificat',
              cifCumparator: parsed.cifCumparator || cfg.cifFirma,
              numarFactura: parsed.numarFactura,
              dataFactura: parsed.dataFactura,
              dataMesaj: new Date(),
              valoareTotala: parsed.valoareTotala,
              moneda: parsed.moneda,
              tipFactura: parsed.tipFactura,
              stare: stareFacturaInitiala,
              xmlRawContent: item.xml,
              articole: {
                create: parsed.items.map((it, idx) => ({
                  numarLinie: idx + 1,
                  descrierePiesa: it.descrierePiesa,
                  codArticolFurnizor: it.codArticolFurnizor,
                  cantitate: it.cantitate,
                  unitateMasura: it.unitateMasura,
                  pretUnitar: it.pretUnitar,
                  valoareFaraTVA: it.valoareFaraTVA,
                  valoareTVA: it.valoareTVA,
                  cotaTVA: it.cotaTVA,
                  stare: stareArticolInitiala,
                })),
              },
            },
            include: { articole: true },
          });

          facturiSalvate.push(savedFactura);
          procesateCount++;
        }
      } catch (err: any) {
        this.logger.error(`Eroare la procesarea fișierului ${f.numeFisier}: ${err.message}`);
        eroriCount++;
      }
    }

    const mesaj = duplicateCount > 0
      ? ` Au fost importate ${procesateCount} facturi noi! (${duplicateCount} facturi duplicate deja existente au fost ignorate automat).`
      : ` Au fost procesate și importate cu succes ${procesateCount} facturi din fișierele încărcate!`;

    return {
      mesaj,
      procesateCount,
      duplicateCount,
      eroriCount,
      facturi: facturiSalvate,
    };
  }

  // -------------------------------------------------------------------------
  // QUERIES & STOCK INTEGRATION (IMPORT TO DEPOZITFLOTA VS DISCARD)
  // -------------------------------------------------------------------------
  async getFacturi(stare?: string) {
    const where: any = {};
    if (stare) where.stare = stare;

    return this.prisma.eFacturaFactura.findMany({
      where,
      select: {
        id: true,
        idDescarcare: true,
        numarInregistrare: true,
        cifVanzator: true,
        numeVanzator: true,
        cifCumparator: true,
        numarFactura: true,
        dataFactura: true,
        dataMesaj: true,
        valoareTotala: true,
        moneda: true,
        tipFactura: true,
        stare: true,
        createdAt: true,
        updatedAt: true,
        articole: true,
      },
      orderBy: { dataFactura: 'desc' },
    });
  }

  async getFacturaById(id: string) {
    const factura = await this.prisma.eFacturaFactura.findUnique({
      where: { id },
      include: { articole: true },
    });

    if (!factura) throw new NotFoundException('Factura e-Factura nu a fost găsită.');
    return factura;
  }

  async getItemTrasabilitate(itemId: string) {
    const item = await this.prisma.eFacturaItem.findUnique({
      where: { id: itemId },
      include: {
        factura: {
          select: {
            id: true,
            numarFactura: true,
            dataFactura: true,
            numeVanzator: true,
            cifVanzator: true,
            moneda: true,
          },
        },
      },
    });

    if (!item) {
      throw new NotFoundException('Linia din factură nu a fost găsită.');
    }

    let articolStoc: any = null;
    let comenziLucruConsum: any[] = [];
    let transferuri: any[] = [];

    if (item.articolStocId) {
      articolStoc = await this.prisma.articolStoc.findUnique({
        where: { id: item.articolStocId },
        include: {
          depozit: true,
          intrariStoc: {
            orderBy: [{ dataFactura: 'asc' }, { createdAt: 'asc' }],
            include: { depozit: true },
          },
        },
      });

      if (articolStoc) {
        const elemComenzi = await this.prisma.elementComandaLucru.findMany({
          where: { articolStocId: articolStoc.id },
          include: {
            comandaLucru: {
              include: {
                vehicul: {
                  select: { id: true, numarIntern: true, numarInmatriculare: true, categorieEnum: true },
                },
              },
            },
          },
          orderBy: { id: 'desc' },
          take: 25,
        });

        comenziLucruConsum = elemComenzi.map((el) => ({
          id: el.id,
          cantitate: el.cantitate,
          pretUnitar: el.pretUnitar,
          subtotal: el.costTotal,
          descriere: el.descriere,
          comandaLucru: el.comandaLucru
            ? {
                id: el.comandaLucru.id,
                numarComanda: el.comandaLucru.numarComanda,
                stare: el.comandaLucru.stare,
                dataDeschidere: el.comandaLucru.dataDeschidere,
                dataFinalizare: el.comandaLucru.dataFinalizare,
                mecanicResponsabil: el.comandaLucru.mecanicResponsabil,
                descriereLucrari: el.comandaLucru.observatii,
                vehicul: el.comandaLucru.vehicul,
              }
            : null,
        }));

        transferuri = await this.prisma.transferStoc.findMany({
          where: { articolStocId: articolStoc.id },
          include: {
            depozitSursa: { select: { id: true, nume: true } },
            depozitDestinatie: { select: { id: true, nume: true } },
          },
          orderBy: { dataTransfer: 'desc' },
          take: 15,
        });
      }
    }

    let comandaLucruDirecta: any = null;
    if (item.comandaLucruId) {
      const cl = await this.prisma.comandaLucru.findUnique({
        where: { id: item.comandaLucruId },
        include: {
          vehicul: {
            select: { id: true, numarIntern: true, numarInmatriculare: true, categorieEnum: true },
          },
          elementeComanda: {
            orderBy: { id: 'asc' },
          },
        },
      });
      if (cl) {
        comandaLucruDirecta = {
          ...cl,
          descriereLucrari: cl.observatii,
          elemente: cl.elementeComanda.map((el) => ({
            ...el,
            subtotal: el.costTotal,
          })),
        };
      }
    }

    // Verificare anvelope serializate legate de această factură
    const anvelope = await this.prisma.anvelopa.findMany({
      where: {
        numarFactura: item.factura.numarFactura,
      },
      include: {
        depozit: { select: { id: true, nume: true } },
        vehicul: { select: { id: true, numarIntern: true, numarInmatriculare: true } },
        pozitieAx: { select: { id: true, codPozitie: true, numarAx: true, descrierePozitie: true } },
      },
      orderBy: { serieAnvelopa: 'asc' },
    });

    return {
      item,
      factura: item.factura,
      articolStoc,
      comandaLucruDirecta,
      comenziLucruConsum,
      transferuri,
      anvelope,
    };
  }

  async genereazaFacturaPdf(id: string): Promise<{ buffer: Buffer; filename: string }> {
    const factura = await this.prisma.eFacturaFactura.findUnique({
      where: { id },
    });

    if (!factura) {
      throw new NotFoundException(`Factura cu ID-ul ${id} nu a fost găsită.`);
    }

    if (!factura.xmlRawContent) {
      throw new NotFoundException(`Conținutul XML UBL 2.1 lipsește pentru factura ${factura.numarFactura}.`);
    }

    const token = await this.refreshOAuthTokenIfNeeded();
    if (!token) {
      throw new BadRequestException('Token-ul ANAF OAuth2 lipsește sau nu este configurat. Vă rugăm să verificați configurarea în Setări.');
    }

    try {
      const url = 'https://api.anaf.ro/prod/FCTEL/rest/transformare/FACT1/DA';
      const response = await this.executeWithRetry(() =>
        axios.post(url, factura.xmlRawContent, {
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'text/plain',
          },
          responseType: 'arraybuffer',
          timeout: 45000,
        })
      );

      const pdfBuffer = Buffer.from(response.data);
      const cleanNumar = (factura.numarFactura || 'factura').replace(/[^a-zA-Z0-9_-]/g, '_');
      const filename = `Factura_${cleanNumar}_SPV.pdf`;

      return {
        buffer: pdfBuffer,
        filename,
      };
    } catch (err: any) {
      const errorDetails = err?.response?.data ? Buffer.from(err.response.data).toString('utf8') : err.message;
      this.logger.error(`Eroare la transformarea XML în PDF prin API ANAF pentru factura ${factura.numarFactura}: ${errorDetails}`);
      throw new BadRequestException(`Eroare generare PDF ANAF SPV: ${errorDetails || err.message}`);
    }
  }

  // IMPORT TÉTELENKÉNT RAKTÁRBA (StocuriGarantiiModule Integration)
  async importaItemInStoc(itemId: string, data: {
    depozitId?: string;
    categorieNume?: string;
    subcategorieNume?: string;
    tipLichid?: string | null;
    marcaUlei?: string | null;
    codArticolCalculat?: string;
    pretUnitarCustom?: number;
    conversieAmbalaj?: boolean;
    volumAmbalaj?: number;
    cantitateRealaStoc?: number;
    cantitate?: number;
    observatiiIntern?: string;
    unitateMasuraCustom?: string;
    areGarantie?: boolean;
    luniGarantie?: number;
    kilometriGarantie?: number;
    oreGarantie?: number;
    serieUnica?: string;
    esteAnvelopa?: boolean;
    includeEcovalor?: boolean;
    includeFeeItemIds?: string[];
    codDot?: string;
    seriiIndividuale?: Array<{
      serie: string;
      dot?: string;
      dimensiune?: string;
      marca?: string;
      model?: string;
    }>;
  }) {
    const item = await this.prisma.eFacturaItem.findUnique({
      where: { id: itemId },
      include: { factura: true },
    });

    if (!item) throw new NotFoundException('Articolul din factură nu a fost găsit.');
    
    const cantitateProcesataAnterior = Number(item.cantitateProcesata || 0);
    const cantitateFacturaRamasa = Math.max(0, Number((item.cantitate - cantitateProcesataAnterior).toFixed(4)));

    if (cantitateFacturaRamasa <= 0 || item.stare === 'IMPORTAT') {
      throw new BadRequestException('Acest articol a fost deja importat integral în stoc.');
    }

    const cantitateFacturaConsumata = Number(data.cantitate !== undefined && data.cantitate > 0 ? data.cantitate : cantitateFacturaRamasa);
    if (cantitateFacturaConsumata > cantitateFacturaRamasa + 0.0001) {
      throw new BadRequestException(`Cantitatea solicitată (${cantitateFacturaConsumata}) depășește cantitatea rămasă neprocesată pe linie (${cantitateFacturaRamasa}).`);
    }

    // 1. Identificare sau Creare Depozit target
    let targetDepozitId = data.depozitId;
    if (!targetDepozitId) {
      const depPrim = await this.prisma.depozit.findFirst();
      if (depPrim) {
        targetDepozitId = depPrim.id;
      } else {
        const nDep = await this.prisma.depozit.create({
          data: { nume: 'Depozit Central Flotă', adresa: 'Atelier Central' },
        });
        targetDepozitId = nDep.id;
      }
    }

    const codArticol = data.codArticolCalculat || item.codArticolFurnizor || `ART-${Math.floor(1000 + Math.random() * 9000)}`;
    const catName = data.categorieNume || 'Alte';
    const normalizedUM = normalizeUnitateMasura(item.unitateMasura || 'buc');
    const isExplicitNonTire =
      NON_TIRE_PRODUCT_REGEX.test(item.descrierePiesa || '') &&
      !hasExplicitTireDimension(item.descrierePiesa || '') &&
      !/\b(?:anvelop|pneu)/i.test(item.descrierePiesa || '');
    const esteAnvelopa =
      data.esteAnvelopa === false
        ? false
        : !isExplicitNonTire &&
          !isEcoValoareLine(item.descrierePiesa, item.codArticolFurnizor, true) &&
          (data.esteAnvelopa === true ||
            isTireItem({
              categorie: catName,
              subcategorie: data.subcategorieNume,
              denumire: item.descrierePiesa,
              codArticol,
            }));

    if (!esteAnvelopa) {
      await this.ensureCategoryAndSubcategoryInDb(catName, data.subcategorieNume, data.tipLichid);
    }

    const isFluid =
      Boolean(data.tipLichid && data.tipLichid.trim()) ||
      catName.toLowerCase().includes('ulei') ||
      catName.toLowerCase().includes('lubrifian') ||
      catName.toLowerCase().includes('antigel') ||
      catName.toLowerCase().includes('racire') ||
      catName.toLowerCase().includes('adblue') ||
      normalizedUM === 'L';

    const resolvedTipLichid =
      data.tipLichid?.trim() ||
      (isFluid ? await this.resolveSubcategorieTipLichid(catName, data.subcategorieNume) : null) ||
      null;

    // Suport Conversie Ambalaj în Volum Real (ex: Ulei motor 60 ltr facturat ca 1 buc la 1200 RON -> 60 L la 20 RON/L)
    const isConversie = !!(data.conversieAmbalaj && data.volumAmbalaj && Number(data.volumAmbalaj) > 0);
    const effectiveCantitate = isConversie 
      ? Number((cantitateFacturaConsumata * Number(data.volumAmbalaj)).toFixed(2)) 
      : (data.cantitateRealaStoc && !isConversie ? Number(data.cantitateRealaStoc) : cantitateFacturaConsumata);

    // Detecție și calcul automat ECOVALOARE de pe factură pentru anvelope + costuri suplimentare selectate (Transport / Curier / Taxe)
    let ecoPerTire = 0;
    const ecoConsumptions: Array<{ ecoItem: any; take: number }> = [];
    let extraFeeTotalApplied = 0;
    let extraFeePerInvoiceUnit = 0;
    const feeConsumptions: Array<{ feeItem: any; takeQty: number }> = [];
    const isFreeWarrantyCustom = typeof data.pretUnitarCustom === 'number' && data.pretUnitarCustom === 0;

    if (!isFreeWarrantyCustom) {
      const needFacturaItems =
        (esteAnvelopa && data.includeEcovalor !== false && !isConversie) ||
        (Array.isArray(data.includeFeeItemIds) && data.includeFeeItemIds.length > 0);

      if (needFacturaItems) {
        const facturaItems = await this.prisma.eFacturaItem.findMany({
          where: { facturaId: item.facturaId },
          orderBy: { numarLinie: 'asc' },
        });

        if (esteAnvelopa && data.includeEcovalor !== false && !isConversie) {
          const ecoItems = facturaItems.filter(
            (fi) =>
              fi.id !== item.id &&
              fi.stare === 'NEPROCESAT' &&
              isEcoValoareLine(fi.descrierePiesa, fi.codArticolFurnizor, true) &&
              fi.cantitate - Number(fi.cantitateProcesata || 0) > 0.0001
          );

          if (ecoItems.length > 0) {
            const ecoRemainingQty = ecoItems.reduce(
              (sum, e) => sum + Math.max(0, e.cantitate - Number(e.cantitateProcesata || 0)),
              0
            );
            const tireItemsRemainingQty = facturaItems
              .filter(
                (fi) =>
                  fi.stare === 'NEPROCESAT' &&
                  isTireDescription(fi.descrierePiesa, fi.codArticolFurnizor) &&
                  fi.cantitate - Number(fi.cantitateProcesata || 0) > 0.0001
              )
              .reduce(
                (sum, t) => sum + Math.max(0, t.cantitate - Number(t.cantitateProcesata || 0)),
                0
              );

            const isLumpSumEco = tireItemsRemainingQty > 0 && ecoRemainingQty < tireItemsRemainingQty - 0.05;
            const ecoUnitsPerTire = isLumpSumEco ? ecoRemainingQty / tireItemsRemainingQty : 1;
            const ecoUnitsToConsume = Math.min(
              ecoRemainingQty,
              Number((cantitateFacturaConsumata * ecoUnitsPerTire).toFixed(4))
            );

            let leftToConsume = ecoUnitsToConsume;
            let ecoValueConsumed = 0;

            for (const eco of ecoItems) {
              if (leftToConsume <= 0.0001) break;
              const ecoRem = Math.max(0, Number((eco.cantitate - Number(eco.cantitateProcesata || 0)).toFixed(4)));
              if (ecoRem <= 0) continue;
              const take = Math.min(ecoRem, leftToConsume);
              const ecoUnitPret = Number(
                eco.pretUnitar || (eco.cantitate > 0 ? eco.valoareFaraTVA / eco.cantitate : 0) || 0
              );
              ecoValueConsumed += take * ecoUnitPret;
              ecoConsumptions.push({ ecoItem: eco, take });
              leftToConsume = Number((leftToConsume - take).toFixed(4));
            }

            if (cantitateFacturaConsumata > 0 && ecoValueConsumed > 0) {
              ecoPerTire = Number((ecoValueConsumed / cantitateFacturaConsumata).toFixed(2));
            }
          }
        }

        if (Array.isArray(data.includeFeeItemIds) && data.includeFeeItemIds.length > 0) {
          const requestedFeeSet = new Set(data.includeFeeItemIds);
          const ratioOfItemRemaining =
            cantitateFacturaRamasa > 0 ? Math.min(1, cantitateFacturaConsumata / cantitateFacturaRamasa) : 1;

          const selectedFees = facturaItems.filter(
            (fi) =>
              fi.id !== item.id &&
              requestedFeeSet.has(fi.id) &&
              fi.stare === 'NEPROCESAT' &&
              fi.cantitate - Number(fi.cantitateProcesata || 0) > 0.0001
          );

          for (const fee of selectedFees) {
            const feeRemQty = Math.max(0, Number((fee.cantitate - Number(fee.cantitateProcesata || 0)).toFixed(4)));
            if (feeRemQty <= 0) continue;
            const takeQty = Math.min(feeRemQty, Number((feeRemQty * ratioOfItemRemaining).toFixed(4)));
            const feeLineTotal = Number(
              fee.valoareFaraTVA > 0 ? fee.valoareFaraTVA : (fee.pretUnitar || 0) * fee.cantitate
            );
            const feeUnitEffective = fee.cantitate > 0 ? feeLineTotal / fee.cantitate : 0;
            extraFeeTotalApplied += takeQty * feeUnitEffective;
            feeConsumptions.push({ feeItem: fee, takeQty });
          }

          if (cantitateFacturaConsumata > 0 && extraFeeTotalApplied > 0) {
            extraFeePerInvoiceUnit = Number((extraFeeTotalApplied / cantitateFacturaConsumata).toFixed(4));
          }
        }
      }
    }

    // Preț unitar în stoc:
    let effectivePretUnitar = 0;
    if (typeof data.pretUnitarCustom === 'number' && data.pretUnitarCustom >= 0) {
      effectivePretUnitar = Number(Number(data.pretUnitarCustom).toFixed(4));
    } else if (isConversie && effectiveCantitate > 0) {
      const baseTotal = Number((item.pretUnitar * cantitateFacturaConsumata + extraFeeTotalApplied).toFixed(2));
      effectivePretUnitar = Number((baseTotal / effectiveCantitate).toFixed(4));
    } else {
      effectivePretUnitar = Number((Number(item.pretUnitar || 0) + ecoPerTire + extraFeePerInvoiceUnit).toFixed(2));
    }

    // Calcul valoare totală recepție pentru cantitatea consumată (include ECOVALOARE / costuri suplimentare / preț custom)
    const effectivePretTotal =
      effectivePretUnitar === 0
        ? 0
        : typeof data.pretUnitarCustom === 'number' || ecoPerTire > 0 || extraFeeTotalApplied > 0
          ? Number((effectivePretUnitar * effectiveCantitate).toFixed(2))
          : Number((item.pretUnitar * cantitateFacturaConsumata).toFixed(2));

    const effectiveUM = data.unitateMasuraCustom || (isFluid ? 'L' : normalizedUM);

    // =========================================================================
    // SEPARARE STRICTĂ ANVELOPE: Single Source of Truth = tabela `Anvelopa`
    // Nu creăm ArticolStoc, IntrareStoc sau ComponentaSerializata pentru anvelope!
    // =========================================================================
    if (esteAnvelopa) {
      const tireCount = Math.max(1, Math.round(effectiveCantitate));
      const providedSerials = Array.isArray(data.seriiIndividuale)
        ? data.seriiIndividuale.slice(0, tireCount)
        : [];
      const totalTiresToCreate = tireCount;
      const serialOffset = Math.max(0, Math.round(cantitateProcesataAnterior));
      const cleanCode = codArticol.replace(/[^a-zA-Z0-9]/g, '').slice(0, 10) || 'ANV';
      const cleanFacturaNr = (item.factura?.numarFactura || '').replace(/[^a-zA-Z0-9]/g, '').slice(0, 12);
      const lineTag = `L${item.numarLinie || 1}`;
      const tsSuffix = Date.now().toString().slice(-6);

      const nouaCantitateProcesata = Number((cantitateProcesataAnterior + cantitateFacturaConsumata).toFixed(4));
      const esteComplet = nouaCantitateProcesata >= item.cantitate - 0.0001;

      const { anvelopeCreate, updatedItem } = await this.prisma.$transaction(async (tx) => {
        const createdList: any[] = [];
        for (let i = 0; i < totalTiresToCreate; i++) {
          const s = providedSerials[i];
          const batchIdx = serialOffset + i + 1;
          const serieText =
            String(s?.serie || '').trim() ||
            `SN-${cleanCode}-${cleanFacturaNr || tsSuffix}-${lineTag}-${String(batchIdx).padStart(2, '0')}`;
          const dim = s?.dimensiune || parseDimensiune(item.descrierePiesa);
          const mrc = s?.marca || parseMarca(item.descrierePiesa);
          const mdl = s?.model || parseModel(item.descrierePiesa);
          const dot = s?.dot || data.codDot || 'DOT-2026';

          const anvelopa = await tx.anvelopa.create({
            data: {
              serieAnvelopa: serieText,
              codDot: dot,
              marca: mrc,
              model: mdl,
              dimensiune: dim,
              adancimeInitialaMm: 16,
              adancimeCurentaMm: 16,
              pretAchizitie: effectivePretUnitar,
              furnizor: item.factura.numeVanzator || null,
              numarFactura: item.factura.numarFactura || null,
              dataFactura: item.factura.dataFactura || new Date(),
              stare: 'IN_STOC',
              depozitId: targetDepozitId,
            },
          });
          createdList.push(anvelopa);
        }

        const ecoNote =
          ecoPerTire > 0 && effectivePretUnitar > 0
            ? ` • ECOVALOARE +${ecoPerTire.toFixed(2)} RON/buc`
            : '';
        const baseObs = data.observatiiIntern?.trim() || item.observatiiIntern || '';
        const tireImportObs = baseObs
          ? baseObs
          : `Recepționat în Magazie Anvelope (${createdList.length} buc)${ecoNote}`;

        const updItem = await tx.eFacturaItem.update({
          where: { id: itemId },
          data: {
            cantitateProcesata: Math.min(item.cantitate, nouaCantitateProcesata),
            stare: esteComplet ? 'IMPORTAT' : 'NEPROCESAT',
            articolStocId: null,
            observatiiIntern: tireImportObs,
          },
        });

        // Închidere / consum automat al liniilor de ECOVALOARE aferente anvelopelor importate
        if (ecoConsumptions.length > 0 && effectivePretUnitar > 0) {
          for (const { ecoItem, take } of ecoConsumptions) {
            const prevProc = Number(ecoItem.cantitateProcesata || 0);
            const newProc = Math.min(ecoItem.cantitate, Number((prevProc + take).toFixed(4)));
            const ecoComplete = newProc >= ecoItem.cantitate - 0.0001;
            await tx.eFacturaItem.update({
              where: { id: ecoItem.id },
              data: {
                cantitateProcesata: newProc,
                stare: ecoComplete ? 'IMPORTAT' : 'NEPROCESAT',
                articolStocId: null,
                observatiiIntern: ecoComplete
                  ? `Inclus automat în prețul anvelopelor (+${ecoPerTire.toFixed(2)} RON/buc)`
                  : `Inclus parțial în prețul anvelopelor (${newProc}/${ecoItem.cantitate} ${ecoItem.unitateMasura || 'buc'})`,
              },
            });
          }
        }

        // Închidere / consum automat al liniilor de costuri suplimentare incluse pe anvelope
        if (feeConsumptions.length > 0 && effectivePretUnitar > 0) {
          for (const { feeItem, takeQty } of feeConsumptions) {
            const prevProc = Number(feeItem.cantitateProcesata || 0);
            const newProc = Math.min(feeItem.cantitate, Number((prevProc + takeQty).toFixed(4)));
            const feeComplete = newProc >= feeItem.cantitate - 0.0001;
            await tx.eFacturaItem.update({
              where: { id: feeItem.id },
              data: {
                cantitateProcesata: newProc,
                stare: feeComplete ? 'IMPORTAT' : 'NEPROCESAT',
                articolStocId: null,
                observatiiIntern: feeComplete
                  ? `Inclus automat în costul anvelopelor "${item.descrierePiesa}"`
                  : `Inclus parțial în anvelopele "${item.descrierePiesa}" (${newProc}/${feeItem.cantitate} ${feeItem.unitateMasura || 'buc'})`,
              },
            });
          }
        }

        if (effectivePretUnitar === 0 || (item.factura && item.factura.valoareTotala === 0)) {
          const remainingItems = await tx.eFacturaItem.findMany({
            where: { facturaId: item.facturaId, stare: 'NEPROCESAT' },
          });
          for (const rem of remainingItems) {
            const isReducere =
              rem.cantitate < 0 ||
              rem.valoareFaraTVA < 0 ||
              /reducere|discount|discont|storno|bonificatie|garantie/i.test(rem.descrierePiesa);
            if (isReducere) {
              await tx.eFacturaItem.update({
                where: { id: rem.id },
                data: { stare: 'ELIMINAT' },
              });
            }
          }
        }

        return { anvelopeCreate: createdList, updatedItem: updItem };
      });

      const cantRamasaDupa = Math.max(0, Number((item.cantitate - nouaCantitateProcesata).toFixed(2)));
      const ecoMesajSuffix =
        ecoPerTire > 0 && effectivePretUnitar > 0
          ? ` (+${ecoPerTire.toFixed(2)} RON/buc ECOVALOARE inclusă automat)`
          : '';
      const mesajSucces = `Anvelopele "${item.descrierePiesa}" (${anvelopeCreate.length} buc) au fost recepționate direct în Magazie Anvelope${ecoMesajSuffix}!${!esteComplet ? ` (Au rămas ${cantRamasaDupa} ${item.unitateMasura} de recepționat)` : ''}`;

      await this.recalculeazaStareFactura(item.facturaId);

      const [updatedArticole, updatedFactura] = await Promise.all([
        this.prisma.eFacturaItem.findMany({
          where: { facturaId: item.facturaId },
          orderBy: { numarLinie: 'asc' },
        }),
        this.prisma.eFacturaFactura.findUnique({
          where: { id: item.facturaId },
          select: { id: true, stare: true },
        }),
      ]);

      return {
        mesaj: mesajSucces,
        item: updatedItem,
        articolStoc: null,
        anvelopeCreate,
        ecoValoareInclusaPerBuc: ecoPerTire,
        articole: updatedArticole,
        facturaStare: updatedFactura?.stare,
      };
    }

    // 2. Căutare Inteligentă sau Creare ArticolStoc în Depozit (doar piese/fluide non-anvelopă)
    // Protecție împotriva codurilor generice de tip {CUI}-{nrLinie} (ex: 27627746-4) care se repetă
    // pe facturi diferite pentru piese complet diferite!
    const cleanCifDigits = (item.factura.cifVanzator || '').replace(/\D/g, '');
    const isGenericCuiLineCode = Boolean(
      codArticol &&
        (/^\d{5,10}-\d{1,3}$/.test(codArticol.trim()) ||
          (cleanCifDigits.length >= 5 && codArticol.trim().startsWith(`${cleanCifDigits}-`)))
    );

    const normalizeNameTokens = (str: string) =>
      (str || '')
        .toUpperCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .split(/[^A-Z0-9]+/)
        .filter((w) => w.length >= 3);

    const isNameCompatible = (existingName: string, incomingName: string) => {
      const a = (existingName || '').trim().toUpperCase();
      const b = (incomingName || '').trim().toUpperCase();
      if (a === b) return true;
      if (isGenericCuiLineCode) return false;
      const tokensA = new Set(normalizeNameTokens(a));
      const tokensB = normalizeNameTokens(b);
      if (tokensA.size === 0 || tokensB.length === 0) return a === b;
      return tokensB.some((w) => tokensA.has(w));
    };

    let articol: any = null;
    let finalCodArticol = codArticol;

    if (codArticol) {
      const candidateByCode = await this.prisma.articolStoc.findFirst({
        where: {
          codArticol: codArticol,
          depozitId: targetDepozitId,
        },
      });
      if (candidateByCode && isNameCompatible(candidateByCode.denumire, item.descrierePiesa)) {
        articol = candidateByCode;
      } else if (candidateByCode) {
        // Codul există deja pentru o piesă complet diferită -> generăm un cod unic sigur pentru piesa nouă
        const slug = normalizeNameTokens(item.descrierePiesa).slice(0, 3).join('-').slice(0, 24) || 'ART';
        const suffix = (item.factura.numarFactura || '').replace(/[^a-zA-Z0-9]/g, '').slice(-6);
        finalCodArticol = `${slug}${suffix ? `-${suffix}` : `-${Date.now().toString().slice(-4)}`}`;
      }
    }

    if (!articol && isFluid && catName && data.subcategorieNume) {
      articol = await this.prisma.articolStoc.findFirst({
        where: {
          depozitId: targetDepozitId,
          categorie: catName,
          subcategorie: data.subcategorieNume,
          ...(resolvedTipLichid ? { OR: [{ tipLichid: resolvedTipLichid }, { tipLichid: null }] } : {}),
        },
      });
    }

    if (!articol) {
      articol = await this.prisma.articolStoc.findFirst({
        where: {
          denumire: item.descrierePiesa,
          depozitId: targetDepozitId,
        },
      });
    }

    if (articol) {
      // CONSOLIDARE STOC EXISTENT
      articol = await this.prisma.articolStoc.update({
        where: { id: articol.id },
        data: {
          stocCurent: articol.stocCurent + effectiveCantitate,
          pretUnitar: effectivePretUnitar > 0 ? effectivePretUnitar : articol.pretUnitar,
          unitateMasura: effectiveUM,
          subcategorie: data.subcategorieNume || articol.subcategorie,
          tipLichid: resolvedTipLichid || articol.tipLichid,
          marcaUlei: data.marcaUlei?.trim() || articol.marcaUlei,
          esteSerializat: data.areGarantie ? true : articol.esteSerializat,
          observatiiIntern: data.observatiiIntern || articol.observatiiIntern,
        },
      });
    } else {
      const catCustom = await this.prisma.categorieStoc.findUnique({ where: { nume: catName } });
      const defaultMin = catCustom ? catCustom.stocMinimImplicit : (isFluid ? 20 : 5);

      // Garantăm unicitatea codArticol în cazul unui cod generat sau deja folosit în alt depozit
      let safeCod = finalCodArticol;
      const existingGlobalCode = await this.prisma.articolStoc.findFirst({
        where: { codArticol: safeCod },
        select: { id: true },
      });
      if (existingGlobalCode) {
        safeCod = `${safeCod}-${Date.now().toString().slice(-4)}`;
      }

      articol = await this.prisma.articolStoc.create({
        data: {
          codArticol: safeCod,
          denumire: item.descrierePiesa,
          categorie: catName,
          subcategorie: data.subcategorieNume || (catName.trim().toLowerCase() === 'alte' ? 'Alte piese' : null),
          tipLichid: resolvedTipLichid,
          marcaUlei: data.marcaUlei?.trim() || null,
          stocCurent: effectiveCantitate,
          stocMinim: defaultMin,
          pretUnitar: effectivePretUnitar,
          unitateMasura: effectiveUM,
          esteSerializat: !!data.areGarantie,
          observatiiIntern: data.observatiiIntern || null,
          depozitId: targetDepozitId,
        },
      });
    }

    // 3. Înregistrare Recepție IntrareStoc cu cantitateRamasa pentru FIFO
    const observatiiInternText = data.observatiiIntern ? ` • Notă: ${data.observatiiIntern}` : '';
    const ecoObservatieText = ecoPerTire > 0 && effectivePretUnitar > 0
      ? ` • Include ECOVALOARE (+${ecoPerTire.toFixed(2)} RON/buc)`
      : '';
    const feeObservatieText = extraFeeTotalApplied > 0 && effectivePretUnitar > 0
      ? ` • Include costuri suplimentare (+${extraFeeTotalApplied.toFixed(2)} RON)`
      : '';
    const observatiiReceptie = isConversie
      ? `Importat din e-Factura. Despachetat: ${cantitateFacturaConsumata} ${item.unitateMasura || 'buc'} x ${data.volumAmbalaj || (effectiveCantitate / cantitateFacturaConsumata)} ${effectiveUM} = ${effectiveCantitate} ${effectiveUM} la ${effectivePretUnitar.toFixed(2)} RON/${effectiveUM}. (ID descarcare: ${item.factura.idDescarcare})${data.areGarantie ? ' • Înregistrat în Garanții Componente' : ''}${ecoObservatieText}${feeObservatieText}${observatiiInternText}`
      : `Importat automat din ANAF e-Factura (ID descarcare: ${item.factura.idDescarcare})${data.areGarantie ? ' • Înregistrat în Garanții Componente' : ''}${ecoObservatieText}${feeObservatieText}${observatiiInternText}`;

    await this.prisma.intrareStoc.create({
      data: {
        articolStocId: articol.id,
        depozitId: targetDepozitId,
        tipLichid: resolvedTipLichid,
        marcaUlei: data.marcaUlei?.trim() || articol.marcaUlei || null,
        furnizor: item.factura.numeVanzator,
        numarFactura: item.factura.numarFactura,
        dataFactura: item.factura.dataFactura,
        cantitateIntrata: effectiveCantitate,
        cantitateRamasa: effectiveCantitate, // Initializăm lotul FIFO
        pretUnitar: effectivePretUnitar,
        pretTotal: effectivePretTotal,
        observatii: observatiiReceptie,
      },
    });

    // 4. Înregistrare Serii Individuale (exclusiv pentru componente serializate non-anvelopă)
    if (Array.isArray(data.seriiIndividuale) && data.seriiIndividuale.length > 0) {
      const maxSerials = Math.max(1, Math.round(effectiveCantitate));
      for (const s of data.seriiIndividuale.slice(0, maxSerials)) {
        const serieText = String(s.serie || '').trim();
        if (!serieText) continue;

        await this.prisma.componentaSerializata.upsert({
          where: { serieUnica: serieText },
          update: {
            luniGarantie: data.luniGarantie ? Number(data.luniGarantie) : 24,
            kilometriGarantie: data.kilometriGarantie ? Number(data.kilometriGarantie) : 2000,
            dataAchizitie: item.factura?.dataFactura ? new Date(item.factura.dataFactura) : new Date(),
            stare: 'IN_STOC',
          },
          create: {
            articolStocId: articol.id,
            serieUnica: serieText,
            luniGarantie: data.luniGarantie ? Number(data.luniGarantie) : 24,
            kilometriGarantie: data.kilometriGarantie ? Number(data.kilometriGarantie) : 2000,
            dataAchizitie: item.factura?.dataFactura ? new Date(item.factura.dataFactura) : new Date(),
            stare: 'IN_STOC',
          },
        });
      }
    } else if (data.areGarantie) {
      const cleanNumar = (item.factura?.numarFactura || '').replace(/[^a-zA-Z0-9]/g, '');
      const isBulkUnit = isFluid || ['l', 'kg', 'm', 'mp', 'mc'].includes(effectiveUM.toLowerCase());
      const serialCount = isBulkUnit ? 1 : Math.max(1, Math.round(effectiveCantitate));
      const serialOffset = Math.max(0, Math.round(cantitateProcesataAnterior));
      for (let i = 0; i < serialCount; i++) {
        const baseSerial =
          data.serieUnica?.trim() ||
          `SN-${codArticol}-${cleanNumar}-L${item.numarLinie || 1}`;
        const batchIdx = serialOffset + i + 1;
        const serieUnicaFinal =
          serialCount > 1 || serialOffset > 0
            ? `${baseSerial}-${String(batchIdx).padStart(2, '0')}`
            : baseSerial;

        await this.prisma.componentaSerializata.upsert({
          where: { serieUnica: serieUnicaFinal },
          update: {
            luniGarantie: data.luniGarantie ? Number(data.luniGarantie) : 24,
            kilometriGarantie: data.kilometriGarantie ? Number(data.kilometriGarantie) : 2000,
            oreGarantie: data.oreGarantie ? Number(data.oreGarantie) : null,
            dataAchizitie: item.factura?.dataFactura ? new Date(item.factura.dataFactura) : new Date(),
            stare: 'IN_STOC',
          },
          create: {
            articolStocId: articol.id,
            serieUnica: serieUnicaFinal,
            luniGarantie: data.luniGarantie ? Number(data.luniGarantie) : 24,
            kilometriGarantie: data.kilometriGarantie ? Number(data.kilometriGarantie) : 2000,
            oreGarantie: data.oreGarantie ? Number(data.oreGarantie) : null,
            dataAchizitie: item.factura?.dataFactura ? new Date(item.factura.dataFactura) : new Date(),
            stare: 'IN_STOC',
          },
        });
      }
    }

    // 5. Actualizare stare EFacturaItem (Suport cantități parțiale)
    const nouaCantitateProcesata = Number((cantitateProcesataAnterior + cantitateFacturaConsumata).toFixed(4));
    const esteComplet = nouaCantitateProcesata >= (item.cantitate - 0.0001);

    const updatedItem = await this.prisma.eFacturaItem.update({
      where: { id: itemId },
      data: {
        cantitateProcesata: Math.min(item.cantitate, nouaCantitateProcesata),
        stare: esteComplet ? 'IMPORTAT' : 'NEPROCESAT',
        articolStocId: articol.id,
        observatiiIntern: data.observatiiIntern || item.observatiiIntern,
      },
    });

    // 6. Închidere / consum automat al liniilor de ECOVALOARE aferente anvelopelor importate
    if (ecoConsumptions.length > 0 && effectivePretUnitar > 0) {
      for (const { ecoItem, take } of ecoConsumptions) {
        const prevProc = Number(ecoItem.cantitateProcesata || 0);
        const newProc = Math.min(ecoItem.cantitate, Number((prevProc + take).toFixed(4)));
        const ecoComplete = newProc >= ecoItem.cantitate - 0.0001;
        await this.prisma.eFacturaItem.update({
          where: { id: ecoItem.id },
          data: {
            cantitateProcesata: newProc,
            stare: ecoComplete ? 'IMPORTAT' : 'NEPROCESAT',
            articolStocId: ecoItem.articolStocId || articol.id,
            observatiiIntern: ecoComplete
              ? `Inclus automat în prețul anvelopelor (+${ecoPerTire.toFixed(2)} RON/buc)`
              : `Inclus parțial în prețul anvelopelor (${newProc}/${ecoItem.cantitate} ${ecoItem.unitateMasura || 'buc'})`,
          },
        });
      }
    }

    // 6b. Închidere / consum automat al liniilor de costuri suplimentare (Transport / Curier / Taxe) incluse la import
    if (feeConsumptions.length > 0 && effectivePretUnitar > 0) {
      for (const { feeItem, takeQty } of feeConsumptions) {
        const prevProc = Number(feeItem.cantitateProcesata || 0);
        const newProc = Math.min(feeItem.cantitate, Number((prevProc + takeQty).toFixed(4)));
        const feeComplete = newProc >= feeItem.cantitate - 0.0001;
        await this.prisma.eFacturaItem.update({
          where: { id: feeItem.id },
          data: {
            cantitateProcesata: newProc,
            stare: feeComplete ? 'IMPORTAT' : 'NEPROCESAT',
            articolStocId: feeItem.articolStocId || articol.id,
            observatiiIntern: feeComplete
              ? `Inclus automat în costul articolului "${item.descrierePiesa}"`
              : `Inclus parțial în "${item.descrierePiesa}" (${newProc}/${feeItem.cantitate} ${feeItem.unitateMasura || 'buc'})`,
          },
        });
      }
    }

    // 7. Închidere automată a liniilor de reducere / garanție financiară dacă s-a importat garanție gratuită (0 RON)
    if (effectivePretUnitar === 0 || (item.factura && item.factura.valoareTotala === 0)) {
      const remainingItems = await this.prisma.eFacturaItem.findMany({
        where: { facturaId: item.facturaId, stare: 'NEPROCESAT' },
      });

      for (const rem of remainingItems) {
        const isReducere =
          rem.cantitate < 0 ||
          rem.valoareFaraTVA < 0 ||
          /reducere|discount|discont|storno|bonificatie|garantie/i.test(rem.descrierePiesa);
        if (isReducere) {
          await this.prisma.eFacturaItem.update({
            where: { id: rem.id },
            data: { stare: 'ELIMINAT' },
          });
        }
      }
    }

    const cantRamasaDupa = Math.max(0, Number((item.cantitate - nouaCantitateProcesata).toFixed(2)));
    const ecoMesajSuffix = ecoPerTire > 0 && effectivePretUnitar > 0
      ? ` (+${ecoPerTire.toFixed(2)} RON/buc ECOVALOARE inclusă automat)`
      : '';
    const mesajSucces = isConversie
      ? `Articolul "${item.descrierePiesa}" a fost recepționat în stoc: ${effectiveCantitate} ${effectiveUM} la ${effectivePretUnitar.toFixed(2)} RON/${effectiveUM} (despachetat din ${cantitateFacturaConsumata} ${item.unitateMasura || 'buc'})!${!esteComplet ? ` (Au rămas ${cantRamasaDupa} ${item.unitateMasura} de recepționat)` : ''}`
      : `Articolul "${item.descrierePiesa}" (${cantitateFacturaConsumata} ${item.unitateMasura}) a fost importat în stoc${ecoMesajSuffix}!${!esteComplet ? ` (Au rămas ${cantRamasaDupa} ${item.unitateMasura} de recepționat)` : ''}${data.areGarantie ? ' Înregistrat în Garanții Componente!' : ''}`;

    // 8. Recalculare imediată a stării facturii mamă (dacă toate articolele sunt procesate, se marchează automat IMPORTAT_TOTAL / ELIMINAT)
    await this.recalculeazaStareFactura(item.facturaId);

    const [updatedArticole, updatedFactura] = await Promise.all([
      this.prisma.eFacturaItem.findMany({
        where: { facturaId: item.facturaId },
        orderBy: { numarLinie: 'asc' },
      }),
      this.prisma.eFacturaFactura.findUnique({
        where: { id: item.facturaId },
        select: { id: true, stare: true },
      }),
    ]);

    return {
      mesaj: mesajSucces,
      item: updatedItem,
      articolStoc: articol,
      ecoValoareInclusaPerBuc: ecoPerTire,
      articole: updatedArticole,
      facturaStare: updatedFactura?.stare,
    };
  }

  // ELIMINARE ARTICOL INDIVIDUAL (SERVICII / CHELTUIALĂ OPERAȚIONALĂ)
  async eliminaItem(itemId: string) {
    const item = await this.prisma.eFacturaItem.findUnique({ where: { id: itemId } });
    if (!item) throw new NotFoundException('Articolul nu a fost găsit.');

    const updated = await this.prisma.eFacturaItem.update({
      where: { id: itemId },
      data: { stare: 'ELIMINAT' },
    });

    await this.recalculeazaStareFactura(item.facturaId);

    return { mesaj: ` Linia "${item.descrierePiesa}" a fost marcată ca exclusă (servicii).`, item: updated };
  }

  // ELIMINARE TOATĂ FACTURA (SERVICII / CHELTUIELI OPERAȚIONALE)
  async eliminaToataFactura(facturaId: string) {
    const factura = await this.prisma.eFacturaFactura.findUnique({
      where: { id: facturaId },
      select: {
        id: true,
        numarFactura: true,
        numeVanzator: true,
        _count: { select: { articole: true } },
      },
    });

    if (!factura) throw new NotFoundException('Factura nu a fost găsită.');

    // Marcăm toate articolele care nu sunt deja IMPORTAT ca ELIMINAT
    await this.prisma.eFacturaItem.updateMany({
      where: {
        facturaId,
        stare: { not: 'IMPORTAT' },
      },
      data: { stare: 'ELIMINAT' },
    });

    await this.recalculeazaStareFactura(facturaId);

    const updatedFactura = await this.prisma.eFacturaFactura.findUnique({
      where: { id: facturaId },
      select: {
        id: true,
        idDescarcare: true,
        numarInregistrare: true,
        cifVanzator: true,
        numeVanzator: true,
        cifCumparator: true,
        numarFactura: true,
        dataFactura: true,
        dataMesaj: true,
        valoareTotala: true,
        moneda: true,
        tipFactura: true,
        stare: true,
        createdAt: true,
        updatedAt: true,
        articole: true,
      },
    });

    return {
      mesaj: ` Factura "${factura.numarFactura} - ${factura.numeVanzator}" (${factura._count.articole} linii) a fost exclusă complet (marcată ca Servicii / Cheltuială operațională).`,
      factura: updatedFactura,
    };
  }

  // REPARTIZARE COSTURI SUPLIMENTARE (TRANSPORT, TAXE) SAU REDUCERI COMERCIALE PE ARTICOLELE DIN FACTURĂ
  async repartizeazaCosturiPePiese(
    facturaId: string,
    data: {
      feeItemIds: string[];
      targetItemIds: string[];
      modRepartizare: 'PROPORTIONAL_VALOARE' | 'EGAL_LINIE' | 'EGAL_BUCATA';
    },
  ) {
    const feeIds = Array.from(new Set(data?.feeItemIds || [])).filter(Boolean);
    const targetIds = Array.from(new Set(data?.targetItemIds || [])).filter(Boolean);
    const mod = data?.modRepartizare || 'PROPORTIONAL_VALOARE';

    if (feeIds.length === 0) {
      throw new BadRequestException('Selectați cel puțin o linie de cost suplimentar sau reducere.');
    }
    if (targetIds.length === 0) {
      throw new BadRequestException('Selectați cel puțin un articol destinație pe care să se aplice ajustarea.');
    }

    const feeSet = new Set(feeIds);
    if (targetIds.some((id) => feeSet.has(id))) {
      throw new BadRequestException('Aceeași linie nu poate fi simultan ajustare și articol destinație.');
    }

    const factura = await this.prisma.eFacturaFactura.findUnique({
      where: { id: facturaId },
      select: {
        id: true,
        numarFactura: true,
        stare: true,
        articole: { orderBy: { numarLinie: 'asc' } },
      },
    });
    if (!factura) {
      throw new NotFoundException('Factura nu a fost găsită.');
    }

    const feeItems = factura.articole.filter((a) => feeSet.has(a.id));
    if (feeItems.length !== feeIds.length) {
      throw new BadRequestException('Unele linii selectate nu aparțin acestei facturi.');
    }
    for (const f of feeItems) {
      if (f.stare !== 'NEPROCESAT' || Math.abs(Number(f.cantitateProcesata || 0)) > 0.0001) {
        throw new BadRequestException(`Linia "${f.descrierePiesa}" este deja procesată și nu mai poate fi repartizată.`);
      }
    }

    const targetSet = new Set(targetIds);
    const targetItems = factura.articole.filter((a) => targetSet.has(a.id));
    if (targetItems.length !== targetIds.length) {
      throw new BadRequestException('Unele articole destinație nu aparțin acestei facturi.');
    }
    for (const t of targetItems) {
      if (t.stare !== 'NEPROCESAT' || Math.abs(Number(t.cantitateProcesata || 0)) > 0.0001) {
        throw new BadRequestException(`Articolul "${t.descrierePiesa}" este deja procesat/importat parțial.`);
      }
      if (!t.cantitate || t.cantitate <= 0) {
        throw new BadRequestException(`Articolul "${t.descrierePiesa}" nu are o cantitate pozitivă validă.`);
      }
    }

    const signedLineValue = (f: any): number => {
      const v = Number(f.valoareFaraTVA || 0);
      if (v !== 0) return v;
      return Number(((Number(f.pretUnitar || 0)) * (Number(f.cantitate || 0))).toFixed(2));
    };

    const totalFee = Number(
      feeItems.reduce((sum, f) => sum + signedLineValue(f), 0).toFixed(2)
    );

    if (Math.abs(totalFee) < 0.01) {
      throw new BadRequestException('Suma liniilor selectate pentru repartizare este 0 RON.');
    }

    const isDiscount = totalFee < 0;

    const targetMeta = targetItems.map((t) => {
      const oldTotal = Number(
        (t.valoareFaraTVA && t.valoareFaraTVA > 0
          ? t.valoareFaraTVA
          : Number(t.pretUnitar || 0) * Number(t.cantitate || 0)
        ).toFixed(2)
      );
      return { item: t, oldTotal };
    });

    const sumValues = targetMeta.reduce((s, m) => s + Math.max(0, m.oldTotal), 0);
    const sumQty = targetMeta.reduce((s, m) => s + Math.max(0, Number(m.item.cantitate || 0)), 0);

    const effectiveMod = mod === 'PROPORTIONAL_VALOARE' && sumValues <= 0 ? 'EGAL_LINIE' : mod;
    const rawShares = targetMeta.map((m) => {
      if (effectiveMod === 'EGAL_LINIE') {
        return totalFee / targetMeta.length;
      }
      if (effectiveMod === 'EGAL_BUCATA') {
        return totalFee * (Number(m.item.cantitate || 0) / (sumQty || 1));
      }
      return totalFee * (Math.max(0, m.oldTotal) / (sumValues || 1));
    });

    const roundedShares = rawShares.map((s) => Number(s.toFixed(2)));
    const roundedSum = Number(roundedShares.reduce((a, b) => a + b, 0).toFixed(2));
    const diffCents = Number((totalFee - roundedSum).toFixed(2));
    if (Math.abs(diffCents) > 0 && roundedShares.length > 0) {
      let maxIdx = 0;
      for (let i = 1; i < roundedShares.length; i++) {
        if (Math.abs(roundedShares[i]) >= Math.abs(roundedShares[maxIdx])) maxIdx = i;
      }
      roundedShares[maxIdx] = Number((roundedShares[maxIdx] + diffCents).toFixed(2));
    }

    for (let i = 0; i < targetMeta.length; i++) {
      const newTotalCheck = Number((targetMeta[i].oldTotal + (roundedShares[i] || 0)).toFixed(2));
      if (newTotalCheck < 0) {
        throw new BadRequestException(
          `Reducerea (${Math.abs(roundedShares[i] || 0).toFixed(2)} RON) depășește valoarea articolului "${targetMeta[i].item.descrierePiesa}" (${targetMeta[i].oldTotal.toFixed(2)} RON).`,
        );
      }
    }

    const methodLabel =
      effectiveMod === 'PROPORTIONAL_VALOARE'
        ? 'Proporțional după Valoare'
        : effectiveMod === 'EGAL_LINIE'
          ? 'Egal pe Linie'
          : 'Egal pe Bucată';

    const feeSummaryShort = feeItems
      .map((f) => f.descrierePiesa.trim())
      .join(' + ')
      .slice(0, 70);

    await this.prisma.$transaction(async (tx) => {
      for (let i = 0; i < targetMeta.length; i++) {
        const { item: t, oldTotal } = targetMeta[i];
        const share = roundedShares[i] || 0;
        const newTotal = Number((oldTotal + share).toFixed(2));
        const newPretUnitar = Number((newTotal / t.cantitate).toFixed(4));
        const newTva = Number((newTotal * ((Number(t.cotaTVA ?? 19)) / 100)).toFixed(2));
        const deltaPerUnit = Number((share / t.cantitate).toFixed(2));
        const sign = deltaPerUnit >= 0 ? '+' : '';
        const oldPret = Number(t.pretUnitar || 0);
        const label = isDiscount
          ? (feeItems.length === 1 ? feeSummaryShort : 'Reducere')
          : (feeItems.length === 1 ? feeSummaryShort : 'Transport/Taxe');
        const notaNoua = `${isDiscount ? 'Include reducere' : 'Include'} ${label} (${sign}${deltaPerUnit.toFixed(2)} RON/buc; inițial ${oldPret.toFixed(2)} RON)`;
        const obsFinal = t.observatiiIntern ? `${t.observatiiIntern} • ${notaNoua}` : notaNoua;

        await tx.eFacturaItem.update({
          where: { id: t.id },
          data: {
            pretUnitar: newPretUnitar,
            valoareFaraTVA: newTotal,
            valoareTVA: newTva,
            observatiiIntern: obsFinal,
          },
        });
      }

      for (const f of feeItems) {
        const fVal = signedLineValue(f);
        const prefix = fVal < 0 ? 'Reducere aplicată pe' : 'Repartizat pe';
        await tx.eFacturaItem.update({
          where: { id: f.id },
          data: {
            cantitateProcesata: f.cantitate,
            stare: 'IMPORTAT',
            observatiiIntern: `${prefix} ${targetItems.length} ${targetItems.length === 1 ? 'articol' : 'articole'} (${methodLabel})`,
          },
        });
      }
    });

    await this.recalculeazaStareFactura(facturaId);

    const [updatedArticole, updatedFactura] = await Promise.all([
      this.prisma.eFacturaItem.findMany({
        where: { facturaId },
        orderBy: { numarLinie: 'asc' },
      }),
      this.prisma.eFacturaFactura.findUnique({
        where: { id: facturaId },
        select: { id: true, stare: true },
      }),
    ]);

    return {
      mesaj: isDiscount
        ? `Reducere de ${Math.abs(totalFee).toFixed(2)} RON scăzută (${methodLabel}) din ${targetItems.length} ${targetItems.length === 1 ? 'articol' : 'articole'}!`
        : `Cost suplimentar de ${totalFee.toFixed(2)} RON repartizat (${methodLabel}) pe ${targetItems.length} ${targetItems.length === 1 ? 'articol' : 'articole'}!`,
      articole: updatedArticole,
      facturaStare: updatedFactura?.stare,
    };
  }

  // EXCLUDE BULK FACTURI (TÖMEGES SZÁMLA KIIKTATÁS)
  async bulkEliminaFacturi(facturaIds: string[]) {
    if (!facturaIds || facturaIds.length === 0) {
      throw new BadRequestException('Nu au fost specificate facturi pentru excludere.');
    }

    await this.prisma.eFacturaItem.updateMany({
      where: {
        facturaId: { in: facturaIds },
        stare: { not: 'IMPORTAT' },
      },
      data: { stare: 'ELIMINAT' },
    });

    for (const fId of facturaIds) {
      await this.recalculeazaStareFactura(fId);
    }

    return {
      mesaj: ` ${facturaIds.length} facturi au fost excluse cu succes (marcate ca Servicii / Cheltuieli operaționale).`,
      count: facturaIds.length,
    };
  }

  // EXCLUDE BULK ITEMS (TÖMEGES TÉTEL KIIKTATÁS EGY VAGY TÖBB SZÁMLÁN BELÜL)
  async bulkEliminaItems(itemIds: string[]) {
    if (!itemIds || itemIds.length === 0) {
      throw new BadRequestException('Nu au fost specificate linii pentru excludere.');
    }

    const items = await this.prisma.eFacturaItem.findMany({
      where: { id: { in: itemIds } },
      select: { id: true, facturaId: true },
    });

    await this.prisma.eFacturaItem.updateMany({
      where: {
        id: { in: itemIds },
        stare: { not: 'IMPORTAT' },
      },
      data: { stare: 'ELIMINAT' },
    });

    const uniqueFacturaIds = Array.from(new Set(items.map((i) => i.facturaId)));
    for (const fId of uniqueFacturaIds) {
      await this.recalculeazaStareFactura(fId);
    }

    return {
      mesaj: ` ${itemIds.length} linii au fost excluse cu succes.`,
      count: itemIds.length,
    };
  }

  private async recalculeazaStareFactura(facturaId: string) {
    const articole = await this.prisma.eFacturaItem.findMany({ where: { facturaId } });
    const importate = articole.filter((a) => a.stare === 'IMPORTAT').length;
    const eliminate = articole.filter((a) => a.stare === 'ELIMINAT').length;
    const total = articole.length;
    const arePartiale = articole.some((a) => Math.abs(a.cantitateProcesata || 0) > 0 && a.stare === 'NEPROCESAT');

    let stareFinala = 'NEPROCESAT';
    if (total === 0) {
      stareFinala = 'ELIMINAT';
    } else if (importate + eliminate === total) {
      stareFinala = importate > 0 ? 'IMPORTAT_TOTAL' : 'ELIMINAT';
    } else if (importate > 0 || eliminate > 0 || arePartiale) {
      stareFinala = 'IMPORTAT_PARȚIAL';
    }

    await this.prisma.eFacturaFactura.update({
      where: { id: facturaId },
      data: { stare: stareFinala },
    });
  }

  // -------------------------------------------------------------------------
  // GESTIUNE FURNIZORI EXCLUȘI AUTOMAT (TELECOM, UTILITĂȚI, PROTOCOL/BĂUTURI)
  // -------------------------------------------------------------------------
  async getFurnizoriExclusi() {
    const furnizori = await this.prisma.eFacturaFurnizorExclus.findMany({
      orderBy: { createdAt: 'desc' },
    });

    const toateFacturile = await this.prisma.eFacturaFactura.findMany({
      select: { id: true, cifVanzator: true, stare: true, dataFactura: true },
    });

    return furnizori.map((f) => {
      const facturiAsociate = toateFacturile.filter((fact) => {
        const cleanFactCif = (fact.cifVanzator || '').replace(/[^0-9]/g, '');
        return cleanFactCif && (cleanFactCif === f.cif || cleanFactCif.includes(f.cif) || f.cif.includes(cleanFactCif));
      });

      const totalFacturi = facturiAsociate.length;
      const facturiExcluse = facturiAsociate.filter((fact) => fact.stare === 'ELIMINAT').length;
      const ultimaFactura = facturiAsociate.length > 0
        ? facturiAsociate.reduce((max, curr) => curr.dataFactura > max ? curr.dataFactura : max, facturiAsociate[0].dataFactura)
        : null;

      return {
        ...f,
        totalFacturi,
        facturiExcluse,
        ultimaFactura,
      };
    });
  }

  async adaugaFurnizorExclus(data: { cif: string; nume: string; motiv?: string; aplicaRetroactiv?: boolean }) {
    if (!data.cif || !data.nume) {
      throw new BadRequestException('CUI și Denumirea furnizorului sunt obligatorii.');
    }

    const cleanCif = data.cif.replace(/[^0-9]/g, '');
    if (!cleanCif) {
      throw new BadRequestException('Codul fiscal furnizat este invalid.');
    }

    const existent = await this.prisma.eFacturaFurnizorExclus.upsert({
      where: { cif: cleanCif },
      update: {
        cifOriginal: data.cif.trim().toUpperCase(),
        nume: data.nume.trim(),
        motiv: data.motiv?.trim() || 'Servicii / Utilități',
        activ: true,
      },
      create: {
        cif: cleanCif,
        cifOriginal: data.cif.trim().toUpperCase(),
        nume: data.nume.trim(),
        motiv: data.motiv?.trim() || 'Servicii / Utilități',
        activ: true,
      },
    });

    let facturiAfectate = 0;
    if (data.aplicaRetroactiv !== false) {
      const facturiNeprocesate = await this.prisma.eFacturaFactura.findMany({
        where: {
          stare: { not: 'IMPORTAT_TOTAL' },
        },
        select: { id: true, cifVanzator: true },
      });

      const matching = facturiNeprocesate.filter((f) => {
        const c = (f.cifVanzator || '').replace(/[^0-9]/g, '');
        return c && (c === cleanCif || c.includes(cleanCif) || cleanCif.includes(c));
      });

      for (const f of matching) {
        await this.eliminaToataFactura(f.id);
        facturiAfectate++;
      }
    }

    return {
      mesaj: `Furnizorul "${data.nume}" (CUI: ${cleanCif}) a fost adăugat în lista de excludere automată.${facturiAfectate > 0 ? ` S-au exclus retroactiv ${facturiAfectate} facturi existente.` : ''}`,
      furnizor: existent,
      facturiAfectate,
    };
  }

  async eliminaFurnizorExclus(id: string) {
    const existent = await this.prisma.eFacturaFurnizorExclus.findUnique({ where: { id } });
    if (!existent) throw new NotFoundException('Regula de excludere nu a fost găsită.');

    await this.prisma.eFacturaFurnizorExclus.delete({ where: { id } });

    return {
      mesaj: `Furnizorul "${existent.nume}" a fost eliminat din lista de excludere automată. Facturile viitoare vor fi procesate normal.`,
    };
  }

  async toggleFurnizorExclus(id: string) {
    const existent = await this.prisma.eFacturaFurnizorExclus.findUnique({ where: { id } });
    if (!existent) throw new NotFoundException('Regula de excludere nu a fost găsită.');

    const updated = await this.prisma.eFacturaFurnizorExclus.update({
      where: { id },
      data: { activ: !existent.activ },
    });

    return {
      mesaj: `Regula pentru "${updated.nume}" a fost ${updated.activ ? 'ACTIVATĂ' : 'DEZACTIVATĂ'}.`,
      furnizor: updated,
    };
  }

  // =========================================================================
  // ALOCARE DIRECTĂ PE MAȘINĂ / COMANDĂ DE LUCRU (FĂRĂ DEPOZITARE ÎN STOC)
  // =========================================================================

  async getComenziLucruDeschise() {
    const comenziDeschise = await this.prisma.comandaLucru.findMany({
      where: {
        stare: { in: ['IN_LUCRU', 'DEVALIDAT'] },
      },
      include: {
        vehicul: {
          select: {
            id: true,
            numarIntern: true,
            numarInmatriculare: true,
            marca: true,
            model: true,
            categorieEnum: true,
            valoareContorCurent: true,
            tipMasurare: true,
          },
        },
        elementeComanda: {
          select: { id: true, descriere: true, cantitate: true, costTotal: true, pilonCost: true },
        },
      },
      orderBy: { dataDeschidere: 'desc' },
    });

    const vehicule = await this.prisma.vehicul.findMany({
      where: { stare: 'ACTIV' },
      select: {
        id: true,
        numarIntern: true,
        numarInmatriculare: true,
        marca: true,
        model: true,
        categorieEnum: true,
        valoareContorCurent: true,
        tipMasurare: true,
      },
      orderBy: [{ numarIntern: 'asc' }, { numarInmatriculare: 'asc' }],
    });

    const mecanici = await this.prisma.mecanic.findMany({
      select: { id: true, nume: true, functie: true },
      orderBy: { nume: 'asc' },
    });

    return {
      comenziDeschise,
      vehicule,
      mecanici,
    };
  }

  async alocaItemDirectPeMasina(itemId: string, data: {
    modAlocare: 'COMANDA_EXISTENTA' | 'COMANDA_NOUA';
    comandaLucruId?: string;
    vehiculId?: string;
    mecanicResponsabil?: string;
    mecaniciResponsabili?: string[];
    dataComanda?: string | Date;
    valoareContor?: number;
    observatii?: string;
    autoFinalize?: boolean;
    cantitate?: number;
    pretUnitar?: number;
    areGarantie?: boolean;
    luniGarantie?: number;
    kilometriGarantie?: number;
    serieUnica?: string;
    forceNew?: boolean;
    categorie?: string;
    subcategorie?: string;
    tipLichid?: string | null;
    observatiiIntern?: string;
    includeFeeItemIds?: string[];
    tipOperatiuneFluid?: string;
    cantitateLitriReala?: number;
  }) {
    const item = await this.prisma.eFacturaItem.findUnique({
      where: { id: itemId },
      include: { factura: true },
    });

    if (!item) throw new NotFoundException('Articolul din factură nu a fost găsit.');

    const cantitateProcesataAnterior = Number(item.cantitateProcesata || 0);
    const cantitateRamasa = Math.max(0, Number((item.cantitate - cantitateProcesataAnterior).toFixed(4)));

    if (cantitateRamasa <= 0 || item.stare === 'IMPORTAT') {
      throw new BadRequestException('Acest articol a fost deja alocat integral.');
    }

    const isTire = isTireDescription(item.descrierePiesa, item.codArticolFurnizor, data.categorie);
    if (isTire) {
      throw new BadRequestException(
        'Anvelopele nu pot fi montate direct pe Comandă de Lucru! Recepționați anvelopele în depozit / stoc, iar montarea pe vehicul se realizează exclusiv din meniul Anvelope / Harta Axe pe poziția de axă corespunzătoare.'
      );
    }

    await this.ensureCategoryAndSubcategoryInDb(data.categorie || 'Alte', data.subcategorie, data.tipLichid);
    const resolvedDirectTipLichid =
      data.tipLichid?.trim() ||
      (await this.resolveSubcategorieTipLichid(data.categorie || 'Alte', data.subcategorie)) ||
      null;

    const factura = item.factura;
    const cantitateMontata = Number(data.cantitate !== undefined && data.cantitate > 0 ? data.cantitate : cantitateRamasa);
    if (cantitateMontata > cantitateRamasa + 0.0001) {
      throw new BadRequestException(`Cantitatea solicitată (${cantitateMontata}) depășește cantitatea rămasă nealocată pe linie (${cantitateRamasa}).`);
    }

    // Costuri suplimentare opționale (Transport / Curier / Taxe) incluse pe piesa alocată direct
    let extraFeeTotalApplied = 0;
    let extraFeePerUnit = 0;
    const feeConsumptions: Array<{ feeItem: any; takeQty: number }> = [];
    const isFreeCustomPrice = typeof data.pretUnitar === 'number' && data.pretUnitar === 0;

    if (!isFreeCustomPrice && Array.isArray(data.includeFeeItemIds) && data.includeFeeItemIds.length > 0) {
      const requestedFeeSet = new Set(data.includeFeeItemIds.filter((id) => id && id !== itemId));
      if (requestedFeeSet.size > 0) {
        const ratioOfRemaining = cantitateRamasa > 0 ? Math.min(1, cantitateMontata / cantitateRamasa) : 1;
        const candidateFees = await this.prisma.eFacturaItem.findMany({
          where: {
            facturaId: factura.id,
            id: { in: Array.from(requestedFeeSet) },
            stare: 'NEPROCESAT',
          },
        });
        for (const fee of candidateFees) {
          const feeRemQty = Math.max(0, Number((fee.cantitate - Number(fee.cantitateProcesata || 0)).toFixed(4)));
          if (feeRemQty <= 0) continue;
          const takeQty = Math.min(feeRemQty, Number((feeRemQty * ratioOfRemaining).toFixed(4)));
          const feeLineTotal = Number(fee.valoareFaraTVA > 0 ? fee.valoareFaraTVA : (fee.pretUnitar || 0) * fee.cantitate);
          const feeUnitEffective = fee.cantitate > 0 ? feeLineTotal / fee.cantitate : 0;
          extraFeeTotalApplied += takeQty * feeUnitEffective;
          feeConsumptions.push({ feeItem: fee, takeQty });
        }
        if (cantitateMontata > 0 && extraFeeTotalApplied > 0) {
          extraFeePerUnit = Number((extraFeeTotalApplied / cantitateMontata).toFixed(4));
        }
      }
    }

    const pretUnitarPiesa = Number(
      data.pretUnitar !== undefined && data.pretUnitar >= 0
        ? data.pretUnitar
        : Number((Number(item.pretUnitar || 0) + extraFeePerUnit).toFixed(2))
    );
    const costTotalPiesa = Number((cantitateMontata * pretUnitarPiesa).toFixed(2));
    const furnizorNume = factura.numeVanzator || 'Furnizor Factură';
    const numarFactura = factura.numarFactura || 'Fără Număr';

    const fluidVolTag =
      data.cantitateLitriReala && data.cantitateLitriReala > 0
        ? `[VOL:${Number(data.cantitateLitriReala)}L]`
        : '';
    const fluidOpTag =
      data.tipOperatiuneFluid && String(data.tipOperatiuneFluid).toUpperCase().includes('COMPLETARE')
        ? '[COMPLETARE]'
        : '';
    const extraFluidTags = [fluidVolTag, fluidOpTag].filter(Boolean).join(' ');
    const mergedObsIntern = [data.observatiiIntern?.trim(), extraFluidTags].filter(Boolean).join(' ').trim() || undefined;

    const descriereElementFinal = data.observatiiIntern?.trim()
      ? `${item.descrierePiesa} [${data.observatiiIntern.trim()}]`
      : item.descrierePiesa;

    let targetComandaId = '';
    let targetVehiculId = '';
    let numarComandaLucru = '';

    if (data.modAlocare === 'COMANDA_EXISTENTA') {
      if (!data.comandaLucruId) {
        throw new BadRequestException('Trebuie selectată o comandă de lucru deschisă.');
      }

      const comanda = await this.prisma.comandaLucru.findUnique({
        where: { id: data.comandaLucruId },
        include: { vehicul: true },
      });

      if (!comanda) throw new NotFoundException('Comanda de lucru selectată nu există.');
      if (comanda.stare !== 'IN_LUCRU' && comanda.stare !== 'DEVALIDAT') {
        throw new BadRequestException('Comanda selectată nu este deschisă sau devalidată pentru lucru.');
      }

      targetComandaId = comanda.id;
      targetVehiculId = comanda.vehiculId;
      numarComandaLucru = comanda.numarComanda;

      // Adăugare element ca PIESA_DIRECTA pe comanda existentă
      await this.prisma.elementComandaLucru.create({
        data: {
          comandaLucruId: targetComandaId,
          pilonCost: 'PIESA_DIRECTA',
          descriere: descriereElementFinal,
          cantitate: cantitateMontata,
          pretUnitar: pretUnitarPiesa,
          costTotal: costTotalPiesa,
          provenienta: `Achiziție directă Factură ${numarFactura} (${furnizorNume})`,
          furnizor: furnizorNume,
          numarFactura: numarFactura,
          serieUnicaPiesa: data.serieUnica?.trim() || null,
          categorie: data.categorie || 'Alte',
          subcategorie: data.subcategorie || null,
          tipLichid: resolvedDirectTipLichid,
          observatiiIntern: mergedObsIntern || null,
        },
      });

    } else {
      // COMANDĂ NOUĂ
      if (!data.vehiculId) {
        throw new BadRequestException('Trebuie selectat un vehicul pentru deschiderea comenzii noi.');
      }

      const vehicul = await this.prisma.vehicul.findUnique({
        where: { id: data.vehiculId },
      });

      if (!vehicul) throw new NotFoundException('Vehiculul specificat nu a fost găsit.');

      targetVehiculId = vehicul.id;

      let usedExisting = false;
      if (!data.forceNew) {
        const comandaExistenta = await this.prisma.comandaLucru.findFirst({
          where: {
            vehiculId: targetVehiculId,
            stare: { in: ['IN_LUCRU', 'DEVALIDAT'] },
          },
          orderBy: { dataDeschidere: 'desc' },
        });

        if (comandaExistenta) {
          targetComandaId = comandaExistenta.id;
          numarComandaLucru = comandaExistenta.numarComanda;
          usedExisting = true;

          await this.prisma.elementComandaLucru.create({
            data: {
              comandaLucruId: targetComandaId,
              pilonCost: 'PIESA_DIRECTA',
              descriere: descriereElementFinal,
              cantitate: cantitateMontata,
              pretUnitar: pretUnitarPiesa,
              costTotal: costTotalPiesa,
              provenienta: `Achiziție directă Factură ${numarFactura} (${furnizorNume})`,
              furnizor: furnizorNume,
              numarFactura: numarFactura,
              serieUnicaPiesa: data.serieUnica?.trim() || null,
              categorie: data.categorie || 'Alte',
              subcategorie: data.subcategorie || null,
              tipLichid: resolvedDirectTipLichid,
              observatiiIntern: mergedObsIntern || null,
            },
          });
        }
      }

      if (!usedExisting) {
        // Generare număr comandă unic CL-XXXXX
        const allComenzi = await this.prisma.comandaLucru.findMany({ select: { numarComanda: true } });
        let maxNum = 0;
        for (const c of allComenzi) {
          const match = c.numarComanda?.match(/CL-(\d+)/i);
          if (match) {
            const num = parseInt(match[1], 10);
            if (num > maxNum) maxNum = num;
          }
        }
        let nextNum = maxNum + 1;
        let genNumar = `CL-${nextNum.toString().padStart(5, '0')}`;
        while (await this.prisma.comandaLucru.findUnique({ where: { numarComanda: genNumar } })) {
          nextNum++;
          genNumar = `CL-${nextNum.toString().padStart(5, '0')}`;
        }
        numarComandaLucru = genNumar;

        const parsedContorDirect =
          data.valoareContor !== undefined &&
          data.valoareContor !== null &&
          String(data.valoareContor).trim() !== ''
            ? Number(data.valoareContor)
            : 0;
        const contorExec = Number.isFinite(parsedContorDirect) && parsedContorDirect > 0 ? parsedContorDirect : 0;
        
        // Multi-mecanici suport
        let mecanicString = 'Atelier Intern';
        if (Array.isArray(data.mecaniciResponsabili) && data.mecaniciResponsabili.length > 0) {
          mecanicString = data.mecaniciResponsabili.join(', ');
        } else if (data.mecanicResponsabil) {
          mecanicString = data.mecanicResponsabil;
        }

        const dataComandaDeschidere = data.dataComanda ? new Date(data.dataComanda) : new Date();
        const observatiiText = data.observatii || `Achiziție piese direct de pe factură ${numarFactura} (${furnizorNume}) - ${item.descrierePiesa}`;

        // Actualizare contor vehicul DOAR dacă este introdus explicit manual (> 0)
        const primaryTip = normalizeTipContor(vehicul.tipMasurare);
        const dataFinalizareNoua = data.autoFinalize ? new Date() : null;
        let finalContorVal = contorExec;
        let finalSursaContor: SursaContor = 'MANUAL';
        let finalSursaDetalii: string | null = null;

        if (contorExec > 0) {
          if (contorExec >= Number(vehicul.valoareContorCurent || 0)) {
            await this.prisma.vehicul.update({
              where: { id: targetVehiculId },
              data: {
                valoareContorCurent: contorExec,
                dataInregistrareContor: dataComandaDeschidere,
              },
            });
          }

          await this.prisma.istoricContorVehicul.create({
            data: {
              vehiculId: targetVehiculId,
              tipContor: primaryTip,
              valoareContor: contorExec,
              dataInregistrare: dataComandaDeschidere,
              sursa: 'SERVICE',
              operator: mecanicString,
              observatii: `Deschidere Comandă de Lucru ${numarComandaLucru} de pe Factură (${numarFactura})`,
            },
          });
        } else {
          const refDateEst = dataFinalizareNoua || dataComandaDeschidere;
          const est = await resolveCounterForVehicleAtDate(
            this.prisma,
            targetVehiculId,
            refDateEst,
            primaryTip,
          );
          finalContorVal = est.valoare;
          finalSursaContor = est.sursaContor;
          finalSursaDetalii = est.detalii;
        }

        const nouaComanda = await this.prisma.comandaLucru.create({
          data: {
            numarComanda: numarComandaLucru,
            vehiculId: targetVehiculId,
            mecanicResponsabil: mecanicString,
            observatii: observatiiText,
            valoareContorLaExecutie: finalContorVal,
            sursaContor: finalSursaContor,
            sursaContorDetalii: finalSursaDetalii,
            stare: data.autoFinalize ? 'FINALIZAT' : 'IN_LUCRU',
            dataDeschidere: dataComandaDeschidere,
            dataFinalizare: dataFinalizareNoua,
            elementeComanda: {
              create: [
                {
                  pilonCost: 'PIESA_DIRECTA',
                  descriere: descriereElementFinal,
                  cantitate: cantitateMontata,
                  pretUnitar: pretUnitarPiesa,
                  costTotal: costTotalPiesa,
                  provenienta: `Achiziție directă Factură ${numarFactura} (${furnizorNume})`,
                  furnizor: furnizorNume,
                  numarFactura: numarFactura,
                  serieUnicaPiesa: data.serieUnica?.trim() || null,
                  categorie: data.categorie || 'Alte',
                  subcategorie: data.subcategorie || null,
                  tipLichid: resolvedDirectTipLichid,
                  observatiiIntern: mergedObsIntern || null,
                },
              ],
            },
          },
        });

        if (contorExec > 0) {
          await recalculateInterpolatedCountersForVehicle(this.prisma, targetVehiculId, primaryTip);
        }

        targetComandaId = nouaComanda.id;
      }
    }

    // Înregistrare Garanție dacă este cerută
    if (data.areGarantie && targetVehiculId) {
      try {
        let refArticol = await this.prisma.articolStoc.findFirst({
          where: { denumire: item.descrierePiesa },
        });

        if (!refArticol) {
          const primDepozit = await this.prisma.depozit.findFirst();
          refArticol = await this.prisma.articolStoc.create({
            data: {
              codArticol: item.codArticolFurnizor || `ART-${Math.floor(1000 + Math.random() * 9000)}`,
              denumire: item.descrierePiesa,
              categorie: data.categorie || 'Alte',
              subcategorie: data.subcategorie || null,
              observatiiIntern: data.observatiiIntern || null,
              depozitId: primDepozit?.id || 'depozit-default',
              stocCurent: 0,
              pretUnitar: pretUnitarPiesa,
              unitateMasura: item.unitateMasura || 'buc',
              esteSerializat: true,
            },
          });
        }

        const sn = data.serieUnica?.trim() || `SN-${item.codArticolFurnizor || 'PIESA'}-${Date.now().toString().slice(-6)}`;
        await this.prisma.componentaSerializata.upsert({
          where: { serieUnica: sn },
          update: {
            stare: 'MONTAT',
            vehiculId: targetVehiculId,
            luniGarantie: data.luniGarantie || 12,
            kilometriGarantie: data.kilometriGarantie || 50000,
          },
          create: {
            articolStocId: refArticol.id,
            serieUnica: sn,
            dataAchizitie: new Date(),
            luniGarantie: data.luniGarantie || 12,
            kilometriGarantie: data.kilometriGarantie || 50000,
            stare: 'MONTAT',
            vehiculId: targetVehiculId,
            pozitieMontaj: `Montat direct via comanda ${numarComandaLucru}`,
          },
        });
      } catch (err) {
        console.warn('Nu s-a putut salva componenta serializată:', err);
      }
    }

    // Calcul cantitate procesată acumulată și actualizare stare EFacturaItem
    const nouaCantitateProcesata = Number((cantitateProcesataAnterior + cantitateMontata).toFixed(4));
    const esteComplet = nouaCantitateProcesata >= (item.cantitate - 0.0001);

    await this.prisma.eFacturaItem.update({
      where: { id: itemId },
      data: {
        cantitateProcesata: Math.min(item.cantitate, nouaCantitateProcesata),
        stare: esteComplet ? 'IMPORTAT' : 'NEPROCESAT',
        comandaLucruId: targetComandaId,
        observatiiIntern: data.observatiiIntern || item.observatiiIntern,
      },
    });

    // Închidere / consum costuri suplimentare incluse pe piesa alocată direct
    if (feeConsumptions.length > 0 && pretUnitarPiesa > 0) {
      for (const { feeItem, takeQty } of feeConsumptions) {
        const prevProc = Number(feeItem.cantitateProcesata || 0);
        const newProc = Math.min(feeItem.cantitate, Number((prevProc + takeQty).toFixed(4)));
        const feeComplete = newProc >= feeItem.cantitate - 0.0001;
        await this.prisma.eFacturaItem.update({
          where: { id: feeItem.id },
          data: {
            cantitateProcesata: newProc,
            stare: feeComplete ? 'IMPORTAT' : 'NEPROCESAT',
            comandaLucruId: targetComandaId,
            observatiiIntern: feeComplete
              ? `Inclus în piesa "${item.descrierePiesa}" (${numarComandaLucru})`
              : `Inclus parțial în "${item.descrierePiesa}" (${newProc}/${feeItem.cantitate})`,
          },
        });
      }
    }

    // Actualizăm starea facturii mamă
    await this.recalculeazaStareFactura(factura.id);

    // Sincronizare automată în Uleiuri & Fluide dacă comanda a fost finalizată direct
    if (targetComandaId) {
      await syncFluidCompletariForComanda(this.prisma, targetComandaId, {
        tipOperatiuneFluid: data.tipOperatiuneFluid,
        cantitateLitriReala: data.cantitateLitriReala,
      });
    }

    const [updatedArticole, updatedFactura] = await Promise.all([
      this.prisma.eFacturaItem.findMany({
        where: { facturaId: factura.id },
        orderBy: { numarLinie: 'asc' },
      }),
      this.prisma.eFacturaFactura.findUnique({
        where: { id: factura.id },
        select: { id: true, stare: true },
      }),
    ]);

    const cantRamasaDupa = Math.max(0, Number((item.cantitate - nouaCantitateProcesata).toFixed(2)));
    const mesajSucces = esteComplet
      ? `Articolul "${item.descrierePiesa}" (${cantitateMontata} ${item.unitateMasura}) a fost alocat cu succes pe comanda de lucru ${numarComandaLucru}!`
      : `Au fost alocate ${cantitateMontata} ${item.unitateMasura} pe comanda ${numarComandaLucru}. Au rămas ${cantRamasaDupa} ${item.unitateMasura} de procesat!`;

    return {
      success: true,
      mesaj: mesajSucces,
      comandaLucruId: targetComandaId,
      numarComanda: numarComandaLucru,
      articole: updatedArticole,
      facturaStare: updatedFactura?.stare,
    };
  }

  // =========================================================================
  // PROCESARE REDUCERI COMERCIALE / FACTURI NEGATIVE / STORNO
  // =========================================================================
  async proceseazaReducereSauStorno(
    itemId: string,
    data: {
      tipOperatiune: 'REDUCERE_VEHICUL' | 'STOC_AJUSTARE_VALOARE' | 'STOC_RETUR_FIZIC' | 'REDUCERE_FURNIZOR';
      vehiculId?: string;
      comandaLucruId?: string;
      articolStocId?: string;
      cantitateRetur?: number;
      observatii?: string;
    },
  ) {
    const item = await this.prisma.eFacturaItem.findUnique({
      where: { id: itemId },
      include: { factura: true },
    });

    if (!item) throw new NotFoundException('Linia din factură nu a fost găsită.');
    if (item.stare === 'IMPORTAT') {
      throw new BadRequestException('Această linie de reducere / storno a fost deja procesată.');
    }

    const factura = item.factura;
    const rawValFara = Number(item.valoareFaraTVA || 0);
    const fallbackVal = Number((Number(item.pretUnitar || 0) * Number(item.cantitate || 1)).toFixed(2));
    const absValFaraTVA = Number(Math.abs(rawValFara !== 0 ? rawValFara : fallbackVal).toFixed(2));

    if (absValFaraTVA <= 0) {
      throw new BadRequestException('Linia selectată nu are o valoare financiară validă (> 0 RON).');
    }

    const tip = data.tipOperatiune;
    const userNote = data.observatii?.trim();
    let mesajSucces = '';

    await this.prisma.$transaction(async (tx) => {
      if (tip === 'REDUCERE_VEHICUL') {
        let targetComandaId = data.comandaLucruId || '';
        let targetVehiculId = data.vehiculId || '';
        let numarComanda = '';
        let vehiculLabel = '';

        if (targetComandaId) {
          const cmd = await tx.comandaLucru.findUnique({
            where: { id: targetComandaId },
            include: { vehicul: true },
          });
          if (!cmd) throw new NotFoundException('Comanda de lucru selectată nu există.');
          targetComandaId = cmd.id;
          targetVehiculId = cmd.vehiculId;
          numarComanda = cmd.numarComanda;
          vehiculLabel = cmd.vehicul?.numarInmatriculare || cmd.vehicul?.numarIntern || '';
        } else {
          if (!targetVehiculId) {
            throw new BadRequestException('Selectați mașina / utilajul pe care se aplică reducerea.');
          }
          const vehicul = await tx.vehicul.findUnique({ where: { id: targetVehiculId } });
          if (!vehicul) throw new NotFoundException('Vehiculul selectat nu există.');
          vehiculLabel = vehicul.numarInmatriculare || vehicul.numarIntern;

          // Căutăm o comandă deschisă pe vehicul; dacă nu există, creăm o comandă de corecție financiară finalizată
          const openCmd = await tx.comandaLucru.findFirst({
            where: { vehiculId: targetVehiculId, stare: { in: ['IN_LUCRU', 'DEVALIDAT'] } },
            orderBy: { dataDeschidere: 'desc' },
          });

          if (openCmd) {
            targetComandaId = openCmd.id;
            numarComanda = openCmd.numarComanda;
          } else {
            const allCmds = await tx.comandaLucru.findMany({ select: { numarComanda: true } });
            let maxNum = 0;
            for (const c of allCmds) {
              const m = c.numarComanda?.match(/CL-(\d+)/i);
              if (m) {
                const n = parseInt(m[1], 10);
                if (n > maxNum) maxNum = n;
              }
            }
            let nextNum = maxNum + 1;
            let genNumar = `CL-${nextNum.toString().padStart(5, '0')}`;
            while (await tx.comandaLucru.findUnique({ where: { numarComanda: genNumar } })) {
              nextNum++;
              genNumar = `CL-${nextNum.toString().padStart(5, '0')}`;
            }
            numarComanda = genNumar;

            const redRefDate = new Date();
            const redEst = await resolveCounterForVehicleAtDate(tx, targetVehiculId, redRefDate);
            const createdCmd = await tx.comandaLucru.create({
              data: {
                numarComanda: genNumar,
                vehiculId: targetVehiculId,
                mecanicResponsabil: 'Contabilitate / Gestiune',
                observatii: `Reducere / Storno Factură ${factura.numarFactura} (${factura.numeVanzator}) - ${item.descrierePiesa}`,
                valoareContorLaExecutie: redEst.valoare,
                sursaContor: redEst.sursaContor,
                sursaContorDetalii: redEst.detalii,
                stare: 'FINALIZAT',
                dataDeschidere: factura.dataFactura || new Date(),
                dataFinalizare: redRefDate,
              },
            });
            targetComandaId = createdCmd.id;
          }
        }

        await tx.elementComandaLucru.create({
          data: {
            comandaLucruId: targetComandaId,
            pilonCost: 'PIESA_DIRECTA',
            descriere: `[REDUCERE] ${item.descrierePiesa}`,
            cantitate: 1,
            pretUnitar: -absValFaraTVA,
            costTotal: -absValFaraTVA,
            provenienta: `Reducere / Storno Factură ${factura.numarFactura} (${factura.numeVanzator})`,
            furnizor: factura.numeVanzator,
            numarFactura: factura.numarFactura,
            categorie: 'Reduceri / Storno',
            observatiiIntern: userNote || 'Reducere aplicată pe costul mașinii (fără mișcare stoc)',
          },
        });

        await tx.eFacturaItem.update({
          where: { id: itemId },
          data: {
            stare: 'IMPORTAT',
            cantitateProcesata: item.cantitate,
            comandaLucruId: targetComandaId,
            observatiiIntern: `Reducere aplicată pe ${vehiculLabel} (${numarComanda}): -${absValFaraTVA.toFixed(2)} RON${userNote ? ` • ${userNote}` : ''}`,
          },
        });

        mesajSucces = `Reducerea de -${absValFaraTVA.toFixed(2)} RON a fost aplicată pe ${vehiculLabel} (Comanda ${numarComanda})!`;
      } else if (tip === 'STOC_AJUSTARE_VALOARE') {
        if (!data.articolStocId) {
          throw new BadRequestException('Selectați articolul din depozit al cărui preț trebuie redus.');
        }
        const articol = await tx.articolStoc.findUnique({ where: { id: data.articolStocId } });
        if (!articol) throw new NotFoundException('Articolul selectat din depozit nu există.');
        if (articol.stocCurent <= 0) {
          throw new BadRequestException(
            `Articolul "${articol.denumire}" are stoc 0 în depozit (piesa a fost deja consumată). Alegeți „Aplică pe o Mașină” sau „Reducere Generală Furnizor”.`,
          );
        }

        // Reducem valoarea loturilor FIFO rămase proporțional, fără să scădem cantitatea fizică
        const activeLots = await tx.intrareStoc.findMany({
          where: { articolStocId: articol.id, cantitateRamasa: { gt: 0 } },
          orderBy: { dataFactura: 'desc' },
        });

        let leftToReduce = absValFaraTVA;
        if (activeLots.length > 0) {
          for (const lot of activeLots) {
            if (leftToReduce <= 0.005) break;
            const lotQtyRem = Number(lot.cantitateRamasa || 0);
            const lotRemainingVal = Number((lotQtyRem * Math.max(0, lot.pretUnitar)).toFixed(2));
            if (lotRemainingVal <= 0 || lotQtyRem <= 0) continue;
            const reduceFromLot = Math.min(lotRemainingVal, leftToReduce);
            const newLotVal = Math.max(0, Number((lotRemainingVal - reduceFromLot).toFixed(2)));
            const newLotPretUnitar = Number((newLotVal / lotQtyRem).toFixed(4));
            const updatedLotTotal = Number(Math.max(0, (lot.pretTotal || lotRemainingVal) - reduceFromLot).toFixed(2));
            await tx.intrareStoc.update({
              where: { id: lot.id },
              data: {
                pretUnitar: newLotPretUnitar,
                pretTotal: updatedLotTotal,
                observatii: `${lot.observatii ? `${lot.observatii} • ` : ''}Reducere factură ${factura.numarFactura}: -${reduceFromLot.toFixed(2)} RON`,
              },
            });
            leftToReduce = Number((leftToReduce - reduceFromLot).toFixed(2));
          }
        }

        const unitReduction = absValFaraTVA / articol.stocCurent;
        const newArticolPret = Math.max(0, Number((articol.pretUnitar - unitReduction).toFixed(2)));
        await tx.articolStoc.update({
          where: { id: articol.id },
          data: { pretUnitar: newArticolPret },
        });

        await tx.eFacturaItem.update({
          where: { id: itemId },
          data: {
            stare: 'IMPORTAT',
            cantitateProcesata: item.cantitate,
            articolStocId: articol.id,
            observatiiIntern: `Reducere preț stoc "${articol.denumire}" (-${absValFaraTVA.toFixed(2)} RON, stoc neschimbat)${userNote ? ` • ${userNote}` : ''}`,
          },
        });

        mesajSucces = `Prețul articolului "${articol.denumire}" din depozit a fost redus cu -${absValFaraTVA.toFixed(2)} RON (cantitatea în stoc a rămas neschimbată: ${articol.stocCurent} ${articol.unitateMasura}).`;
      } else if (tip === 'STOC_RETUR_FIZIC') {
        const qtyReturn = Number(
          data.cantitateRetur && data.cantitateRetur > 0
            ? data.cantitateRetur
            : Math.abs(Number(item.cantitate || 1)) || 1,
        );
        const isTireReturn = isTireItem({
          denumire: item.descrierePiesa,
          codArticol: item.codArticolFurnizor,
        });

        const articol = data.articolStocId
          ? await tx.articolStoc.findUnique({ where: { id: data.articolStocId } })
          : null;

        // Retur fizic anvelope direct din tabela `Anvelopa` (stare: IN_STOC)
        if (!articol && isTireReturn) {
          const tiresNeeded = Math.max(1, Math.round(qtyReturn));
          const targetDim = parseTireDimensiune(item.descrierePiesa, '').toUpperCase();
          const targetMarca = parseMarca(item.descrierePiesa).toUpperCase();
          const furnizorLower = String(factura.numeVanzator || '').trim().toLowerCase();

          const inStockTires = await tx.anvelopa.findMany({
            where: { stare: 'IN_STOC' },
            orderBy: { createdAt: 'desc' },
          });

          const scored = inStockTires
            .map((t) => {
              let score = 0;
              if (data.articolStocId && t.id === data.articolStocId) score += 100;
              if (furnizorLower && String(t.furnizor || '').trim().toLowerCase() === furnizorLower) score += 10;
              if (targetDim && String(t.dimensiune || '').replace(/\s+/g, '').toUpperCase() === targetDim) score += 5;
              if (
                targetMarca &&
                targetMarca !== 'MARCĂ NESPECIFICATĂ' &&
                String(t.marca || '').toUpperCase().includes(targetMarca)
              ) {
                score += 3;
              }
              return { tire: t, score };
            })
            .filter((entry) => entry.score > 0)
            .sort((a, b) => b.score - a.score);

          if (scored.length < tiresNeeded) {
            throw new BadRequestException(
              `Nu există suficiente anvelope compatibile în stoc (IN_STOC) pentru returul fizic "${item.descrierePiesa}" (găsite: ${scored.length}, cerute: ${tiresNeeded}). Verificați dacă anvelopele nu au fost deja montate pe vehicule.`,
            );
          }

          const toRemove = scored.slice(0, tiresNeeded).map((e) => e.tire);
          await tx.anvelopa.deleteMany({
            where: { id: { in: toRemove.map((t) => t.id) } },
          });

          const removedSerials = toRemove.map((t) => t.serieAnvelopa).join(', ');
          await tx.eFacturaItem.update({
            where: { id: itemId },
            data: {
              stare: 'IMPORTAT',
              cantitateProcesata: item.cantitate,
              articolStocId: null,
              observatiiIntern: `Retur fizic anvelope din Magazie Anvelope (-${tiresNeeded} buc: ${removedSerials}, -${absValFaraTVA.toFixed(2)} RON)${userNote ? ` • ${userNote}` : ''}`,
            },
          });

          mesajSucces = `Retur fizic anvelope înregistrat: eliminate ${tiresNeeded} buc IN_STOC din Magazie Anvelope (${removedSerials}).`;
        } else {
          if (!data.articolStocId) {
            throw new BadRequestException('Selectați articolul din depozit pentru returul fizic.');
          }
          if (!articol) throw new NotFoundException('Articolul selectat din depozit nu există.');

          // Verificăm inclusiv rezervările din comenzile de lucru deschise (IN_LUCRU / DEVALIDAT)
          const reservedRows = await tx.elementComandaLucru.findMany({
            where: {
              pilonCost: 'PIESA_STOC',
              articolStocId: articol.id,
              comandaLucru: { stare: { in: ['IN_LUCRU', 'DEVALIDAT'] } },
            },
            select: { cantitate: true },
          });
          const reservedQty = Number(
            reservedRows.reduce((s, r) => s + Number(r.cantitate || 0), 0).toFixed(4),
          );
          const availableQty = Math.max(0, Number((articol.stocCurent - reservedQty).toFixed(4)));

          if (availableQty < qtyReturn - 0.0001) {
            throw new BadRequestException(
              reservedQty > 0
                ? `Stoc disponibil insuficient pentru returul "${articol.denumire}" (fizic: ${articol.stocCurent} ${articol.unitateMasura}, rezervat în devize deschise: ${reservedQty} ${articol.unitateMasura}, disponibil: ${availableQty} ${articol.unitateMasura}, retur cerut: ${qtyReturn}).`
                : `Stoc insuficient în depozit pentru "${articol.denumire}" (disponibil: ${articol.stocCurent} ${articol.unitateMasura}, retur cerut: ${qtyReturn}).`,
            );
          }

          const newStoc = Math.max(0, Number((articol.stocCurent - qtyReturn).toFixed(4)));
          await tx.articolStoc.update({
            where: { id: articol.id },
            data: { stocCurent: newStoc },
          });

          // Scădem cantitatea din loturile active (prioritar cele de la același furnizor)
          const lots = await tx.intrareStoc.findMany({
            where: { articolStocId: articol.id, cantitateRamasa: { gt: 0 } },
            orderBy: { dataFactura: 'desc' },
          });
          const sortedLots = [...lots].sort((a, b) => {
            const aMatch = (a.furnizor || '').toLowerCase() === (factura.numeVanzator || '').toLowerCase() ? 0 : 1;
            const bMatch = (b.furnizor || '').toLowerCase() === (factura.numeVanzator || '').toLowerCase() ? 0 : 1;
            return aMatch - bMatch;
          });

          let qtyLeft = qtyReturn;
          for (const lot of sortedLots) {
            if (qtyLeft <= 0.0001) break;
            const lotRem = Number(lot.cantitateRamasa || 0);
            const take = Math.min(lotRem, qtyLeft);
            await tx.intrareStoc.update({
              where: { id: lot.id },
              data: {
                cantitateRamasa: Math.max(0, Number((lotRem - take).toFixed(4))),
              },
            });
            qtyLeft = Number((qtyLeft - take).toFixed(4));
          }

          // Dacă articolul returnat este serializat, eliminăm și componentele IN_STOC aferente
          if (articol.esteSerializat) {
            const serialsToRemove = await tx.componentaSerializata.findMany({
              where: { articolStocId: articol.id, stare: 'IN_STOC' },
              orderBy: { createdAt: 'desc' },
              take: Math.max(1, Math.round(qtyReturn)),
            });
            if (serialsToRemove.length > 0) {
              await tx.componentaSerializata.deleteMany({
                where: { id: { in: serialsToRemove.map((s) => s.id) } },
              });
            }
          }

          // Dacă linia/articolul este anvelopă (caz legacy), eliminăm și rândurile Anvelopa IN_STOC corespunzătoare
          if (
            isTireReturn ||
            isTireItem({
              categorie: articol.categorie,
              subcategorie: articol.subcategorie,
              denumire: articol.denumire,
              codArticol: articol.codArticol,
            })
          ) {
            const legacyDim = parseTireDimensiune(`${articol.denumire || ''} ${item.descrierePiesa || ''}`, '');
            const tiresToDelete = legacyDim
              ? await tx.anvelopa.findMany({
                  where: {
                    stare: 'IN_STOC',
                    ...(articol.depozitId ? { depozitId: articol.depozitId } : {}),
                    dimensiune: { equals: legacyDim, mode: 'insensitive' },
                  },
                  orderBy: { createdAt: 'desc' },
                  take: Math.max(1, Math.round(qtyReturn)),
                })
              : [];
            if (tiresToDelete.length > 0) {
              await tx.anvelopa.deleteMany({
                where: { id: { in: tiresToDelete.map((t) => t.id) } },
              });
            }
          }

          // Înregistrare mișcare de stornare în istoricul intrărilor pentru trasabilitate completă
          await tx.intrareStoc.create({
            data: {
              articolStocId: articol.id,
              depozitId: articol.depozitId,
              furnizor: factura.numeVanzator,
              numarFactura: factura.numarFactura,
              dataFactura: factura.dataFactura,
              cantitateIntrata: -qtyReturn,
              cantitateRamasa: 0,
              pretUnitar: -Number((absValFaraTVA / qtyReturn).toFixed(2)),
              pretTotal: -absValFaraTVA,
              observatii: `Storno / Retur fizic e-Factura ${factura.numarFactura}${userNote ? ` • ${userNote}` : ''}`,
            },
          });

          await tx.eFacturaItem.update({
            where: { id: itemId },
            data: {
              stare: 'IMPORTAT',
              cantitateProcesata: item.cantitate,
              articolStocId: articol.id,
              observatiiIntern: `Retur fizic din depozit (-${qtyReturn} ${articol.unitateMasura}, -${absValFaraTVA.toFixed(2)} RON)${userNote ? ` • ${userNote}` : ''}`,
            },
          });

          mesajSucces = `Retur fizic înregistrat: -${qtyReturn} ${articol.unitateMasura} din "${articol.denumire}" (stoc rămas: ${newStoc} ${articol.unitateMasura}).`;
        }
      } else if (tip === 'REDUCERE_FURNIZOR') {
        await tx.eFacturaItem.update({
          where: { id: itemId },
          data: {
            stare: 'IMPORTAT',
            cantitateProcesata: item.cantitate,
            observatiiIntern: `Reducere comercială furnizor (-${absValFaraTVA.toFixed(2)} RON, inclusă în Rapoarte Achiziții)${userNote ? ` • ${userNote}` : ''}`,
          },
        });

        mesajSucces = `Reducerea de -${absValFaraTVA.toFixed(2)} RON de la ${factura.numeVanzator} a fost înregistrată în Rapoartele de Achiziții!`;
      } else {
        throw new BadRequestException('Tip operațiune necunoscut pentru procesarea reducerii.');
      }
    });

    await this.recalculeazaStareFactura(factura.id);

    const [updatedArticole, updatedFactura] = await Promise.all([
      this.prisma.eFacturaItem.findMany({
        where: { facturaId: factura.id },
        orderBy: { numarLinie: 'asc' },
      }),
      this.prisma.eFacturaFactura.findUnique({
        where: { id: factura.id },
        select: { id: true, stare: true },
      }),
    ]);

    return {
      success: true,
      mesaj: mesajSucces,
      articole: updatedArticole,
      facturaStare: updatedFactura?.stare,
    };
  }

  private async resolveSubcategorieTipLichid(categorieNume?: string, subcategorieNume?: string): Promise<string | null> {
    const cleanSub = String(subcategorieNume || '').trim();
    if (!cleanSub) return null;
    const cleanCat = String(categorieNume || '').trim();
    if (cleanCat) {
      const exact = await this.prisma.subcategorieStoc.findFirst({
        where: {
          nume: { equals: cleanSub, mode: 'insensitive' },
          categorieStoc: { nume: { equals: cleanCat, mode: 'insensitive' } },
          tipLichid: { not: null },
        },
        select: { tipLichid: true },
      });
      if (exact?.tipLichid) return exact.tipLichid;
    }
    const subOnly = await this.prisma.subcategorieStoc.findFirst({
      where: {
        nume: { equals: cleanSub, mode: 'insensitive' },
        tipLichid: { not: null },
      },
      select: { tipLichid: true },
    });
    return subOnly?.tipLichid || null;
  }

  /**
   * Ensure the chosen category and optional subcategory exist in CategorieStoc / SubcategorieStoc.
   */
  private async ensureCategoryAndSubcategoryInDb(
    categorieNume?: string,
    subcategorieNume?: string,
    tipLichid?: string | null,
  ) {
    const cleanCat = String(categorieNume || '').trim();
    if (!cleanCat) return;
    try {
      let cat = await this.prisma.categorieStoc.findFirst({
        where: { nume: { equals: cleanCat, mode: 'insensitive' } },
      });
      if (!cat) {
        const isFluid = /lubrifian|ulei|fluid|antigel|adblue|racire|lichid|vaselin/i.test(cleanCat);
        cat = await this.prisma.categorieStoc.create({
          data: {
            nume: cleanCat,
            esteFluid: isFluid,
            stocMinimImplicit: isFluid ? 20 : 5,
          },
        });
      }

      const cleanSub = String(subcategorieNume || '').trim();
      if (cleanSub) {
        const subExists = await this.prisma.subcategorieStoc.findFirst({
          where: {
            categorieStocId: cat.id,
            nume: { equals: cleanSub, mode: 'insensitive' },
          },
        });
        if (!subExists) {
          await this.prisma.subcategorieStoc.create({
            data: {
              nume: cleanSub,
              categorieStocId: cat.id,
              tipLichid: tipLichid?.trim() || null,
            },
          });
        }
      }
    } catch (err: any) {
      this.logger.warn(`ensureCategoryAndSubcategoryInDb warning: ${err?.message || err}`);
    }
  }
}
