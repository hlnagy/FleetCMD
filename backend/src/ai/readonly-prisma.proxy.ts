import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AiUserContext } from './ai.types';

/**
 * Exhaustive access policy for all 49 Prisma models in backend/prisma/schema.prisma:
 * - 47 exposed (with RBAC scoping and column-level redaction)
 * - 2 strictly excluded: EFacturaConfig (ANAF OAuth2 secrets) & BackupArchiveChunk (raw DB binary blobs)
 */
export type ModelAccessTier = 'ALL_AI_ROLES' | 'ADMIN_OPERATOR' | 'ADMIN_ONLY' | 'EXCLUDED';

export interface ModelPolicy {
  prismaName: string; // PascalCase Prisma model name (matches PostgreSQL table name)
  delegateName: string; // camelCase PrismaClient delegate name
  tier: ModelAccessTier;
  blockedColumns: string[];
  adminDirectoryOptionalColumns?: string[];
  notes?: string;
}

const toDelegateName = (prismaName: string): string =>
  prismaName.charAt(0).toLowerCase() + prismaName.slice(1);

export const MODEL_POLICIES: ModelPolicy[] = [
  // Fleet & Telemetry (7)
  { prismaName: 'CategorieVehicul', delegateName: 'categorieVehicul', tier: 'ALL_AI_ROLES', blockedColumns: [] },
  { prismaName: 'Vehicul', delegateName: 'vehicul', tier: 'ALL_AI_ROLES', blockedColumns: [] },
  { prismaName: 'IstoricCuplare', delegateName: 'istoricCuplare', tier: 'ALL_AI_ROLES', blockedColumns: [] },
  { prismaName: 'IstoricContorVehicul', delegateName: 'istoricContorVehicul', tier: 'ALL_AI_ROLES', blockedColumns: [] },
  { prismaName: 'PerioadaFunctionareMth', delegateName: 'perioadaFunctionareMth', tier: 'ALL_AI_ROLES', blockedColumns: [] },
  { prismaName: 'ConfigurareUleiVehicul', delegateName: 'configurareUleiVehicul', tier: 'ALL_AI_ROLES', blockedColumns: [] },
  { prismaName: 'ConfigurareUleiCategorie', delegateName: 'configurareUleiCategorie', tier: 'ALL_AI_ROLES', blockedColumns: [] },

  // Maintenance & Workshop (9)
  { prismaName: 'ProfilMentenanta', delegateName: 'profilMentenanta', tier: 'ALL_AI_ROLES', blockedColumns: [] },
  { prismaName: 'ProfilMentenantaVehicul', delegateName: 'profilMentenantaVehicul', tier: 'ALL_AI_ROLES', blockedColumns: [] },
  { prismaName: 'SarcinaMentenanta', delegateName: 'sarcinaMentenanta', tier: 'ALL_AI_ROLES', blockedColumns: [] },
  { prismaName: 'ComandaLucru', delegateName: 'comandaLucru', tier: 'ALL_AI_ROLES', blockedColumns: [] },
  { prismaName: 'ElementComandaLucru', delegateName: 'elementComandaLucru', tier: 'ALL_AI_ROLES', blockedColumns: [] },
  { prismaName: 'Mecanic', delegateName: 'mecanic', tier: 'ALL_AI_ROLES', blockedColumns: [] },
  { prismaName: 'ComponentaSerializata', delegateName: 'componentaSerializata', tier: 'ALL_AI_ROLES', blockedColumns: [] },
  { prismaName: 'CompletareLichid', delegateName: 'completareLichid', tier: 'ALL_AI_ROLES', blockedColumns: [] },
  { prismaName: 'NotaAtelier', delegateName: 'notaAtelier', tier: 'ALL_AI_ROLES', blockedColumns: [] },

  // Tires & Axles (4)
  { prismaName: 'Anvelopa', delegateName: 'anvelopa', tier: 'ALL_AI_ROLES', blockedColumns: [] },
  { prismaName: 'PozitieAx', delegateName: 'pozitieAx', tier: 'ALL_AI_ROLES', blockedColumns: [] },
  { prismaName: 'MasurareUzuraAnvelopa', delegateName: 'masurareUzuraAnvelopa', tier: 'ALL_AI_ROLES', blockedColumns: [] },
  { prismaName: 'IstoricPermutareAnvelopa', delegateName: 'istoricPermutareAnvelopa', tier: 'ALL_AI_ROLES', blockedColumns: [] },

  // Warehouse & FIFO (6)
  { prismaName: 'Depozit', delegateName: 'depozit', tier: 'ALL_AI_ROLES', blockedColumns: [] },
  { prismaName: 'CategorieStoc', delegateName: 'categorieStoc', tier: 'ALL_AI_ROLES', blockedColumns: [] },
  { prismaName: 'SubcategorieStoc', delegateName: 'subcategorieStoc', tier: 'ALL_AI_ROLES', blockedColumns: [] },
  { prismaName: 'ArticolStoc', delegateName: 'articolStoc', tier: 'ALL_AI_ROLES', blockedColumns: [] },
  { prismaName: 'TransferStoc', delegateName: 'transferStoc', tier: 'ALL_AI_ROLES', blockedColumns: [] },
  { prismaName: 'IntrareStoc', delegateName: 'intrareStoc', tier: 'ALL_AI_ROLES', blockedColumns: [] },

  // Compliance, Rules & Fluids (6)
  { prismaName: 'DocumentVehicul', delegateName: 'documentVehicul', tier: 'ALL_AI_ROLES', blockedColumns: [] },
  {
    prismaName: 'DocumentFisier',
    delegateName: 'documentFisier',
    tier: 'ALL_AI_ROLES',
    blockedColumns: ['continut'],
    notes: 'Metadata only; binary Bytes blob excluded',
  },
  { prismaName: 'RegulaAlertaMentenanta', delegateName: 'regulaAlertaMentenanta', tier: 'ALL_AI_ROLES', blockedColumns: [] },
  { prismaName: 'AlertaPersonalizata', delegateName: 'alertaPersonalizata', tier: 'ALL_AI_ROLES', blockedColumns: [] },
  { prismaName: 'ExecutieRegulaVehicul', delegateName: 'executieRegulaVehicul', tier: 'ALL_AI_ROLES', blockedColumns: [] },
  { prismaName: 'TipFluid', delegateName: 'tipFluid', tier: 'ALL_AI_ROLES', blockedColumns: [] },

  // ANAF e-Factura (4)
  {
    prismaName: 'EFacturaConfig',
    delegateName: 'eFacturaConfig',
    tier: 'EXCLUDED',
    blockedColumns: ['clientSecret', 'accessToken', 'refreshToken', 'clientId'],
    notes: 'Contains ANAF OAuth2 credentials/tokens; strictly excluded',
  },
  {
    prismaName: 'EFacturaFactura',
    delegateName: 'eFacturaFactura',
    tier: 'ADMIN_OPERATOR',
    blockedColumns: ['xmlRawContent'],
    notes: 'ADMIN & OPERATOR only (matches EFacturaController); xmlRawContent excluded',
  },
  {
    prismaName: 'EFacturaItem',
    delegateName: 'eFacturaItem',
    tier: 'ADMIN_OPERATOR',
    blockedColumns: [],
  },
  {
    prismaName: 'EFacturaFurnizorExclus',
    delegateName: 'eFacturaFurnizorExclus',
    tier: 'ADMIN_OPERATOR',
    blockedColumns: [],
  },

  // Auth, Audit, AI & Backup (5)
  {
    prismaName: 'User',
    delegateName: 'user',
    tier: 'ADMIN_ONLY',
    blockedColumns: ['parola'],
    adminDirectoryOptionalColumns: ['email', 'telefon'],
    notes: 'ADMIN only; parola strictly excluded; email/telefon redacted by default',
  },
  {
    prismaName: 'AuditLog',
    delegateName: 'auditLog',
    tier: 'ADMIN_ONLY',
    blockedColumns: ['ipAdresa'],
    notes: 'ADMIN only; ipAdresa excluded',
  },
  {
    prismaName: 'AiMemory',
    delegateName: 'aiMemory',
    tier: 'ALL_AI_ROLES',
    blockedColumns: [],
    notes: 'Read-only fleet configuration/glossary; never written from chat',
  },
  {
    prismaName: 'BackupLog',
    delegateName: 'backupLog',
    tier: 'ADMIN_ONLY',
    blockedColumns: ['filePath', 'sha256'],
    notes: 'ADMIN only; filePath & sha256 excluded',
  },
  {
    prismaName: 'BackupArchiveChunk',
    delegateName: 'backupArchiveChunk',
    tier: 'EXCLUDED',
    blockedColumns: ['data'],
    notes: 'Raw/encrypted database binary chunks; strictly excluded',
  },

  // Combustibil (9)
  { prismaName: 'CombustibilGestiune', delegateName: 'combustibilGestiune', tier: 'ALL_AI_ROLES', blockedColumns: [] },
  { prismaName: 'CombustibilPerioada', delegateName: 'combustibilPerioada', tier: 'ALL_AI_ROLES', blockedColumns: [] },
  { prismaName: 'CombustibilCompanie', delegateName: 'combustibilCompanie', tier: 'ALL_AI_ROLES', blockedColumns: [] },
  { prismaName: 'CombustibilCategorieVehicul', delegateName: 'combustibilCategorieVehicul', tier: 'ALL_AI_ROLES', blockedColumns: [] },
  { prismaName: 'CombustibilVehicul', delegateName: 'combustibilVehicul', tier: 'ALL_AI_ROLES', blockedColumns: [] },
  { prismaName: 'CombustibilOperatiuneStoc', delegateName: 'combustibilOperatiuneStoc', tier: 'ALL_AI_ROLES', blockedColumns: [] },
  { prismaName: 'CombustibilTranzactie', delegateName: 'combustibilTranzactie', tier: 'ALL_AI_ROLES', blockedColumns: [] },
  { prismaName: 'CombustibilSetare', delegateName: 'combustibilSetare', tier: 'ALL_AI_ROLES', blockedColumns: [] },
  { prismaName: 'CombustibilHistoryLog', delegateName: 'combustibilHistoryLog', tier: 'ALL_AI_ROLES', blockedColumns: [] },
];

export const ALLOWED_READ_OPERATIONS = new Set([
  'findMany',
  'findFirst',
  'findUnique',
  'count',
  'aggregate',
  'groupBy',
]);

export const FORBIDDEN_PRISMA_METHODS = new Set([
  '$transaction',
  '$queryRaw',
  '$queryRawUnsafe',
  '$executeRaw',
  '$executeRawUnsafe',
  '$runCommandRaw',
  '$connect',
  '$disconnect',
  '$on',
  '$use',
  '$extends',
]);

export const FORBIDDEN_WRITE_OPERATIONS = new Set([
  'create',
  'createMany',
  'createManyAndReturn',
  'update',
  'updateMany',
  'upsert',
  'delete',
  'deleteMany',
]);

export const GLOBAL_BLOCKED_COLUMNS = new Set([
  'parola',
  'continut',
  'xmlRawContent',
  'ipAdresa',
  'filePath',
  'sha256',
  'clientSecret',
  'accessToken',
  'refreshToken',
]);

export const REDACTED_TABLE_NAMES = new Set([
  'User',
  'DocumentFisier',
  'EFacturaFactura',
  'AuditLog',
  'BackupLog',
]);

const POLICY_BY_LOWER_NAME = new Map<string, ModelPolicy>();
for (const p of MODEL_POLICIES) {
  POLICY_BY_LOWER_NAME.set(p.prismaName.toLowerCase(), p);
  POLICY_BY_LOWER_NAME.set(p.delegateName.toLowerCase(), p);
}

// Friendly plural / shorthand aliases for LLM resilience
const MODEL_ALIASES: Record<string, string> = {
  vehicule: 'Vehicul',
  categorie: 'CategorieVehicul',
  categorii: 'CategorieVehicul',
  cuplari: 'IstoricCuplare',
  contoare: 'IstoricContorVehicul',
  mth: 'PerioadaFunctionareMth',
  ore: 'PerioadaFunctionareMth',
  comenzi: 'ComandaLucru',
  devize: 'ComandaLucru',
  elemente: 'ElementComandaLucru',
  mecanici: 'Mecanic',
  componente: 'ComponentaSerializata',
  garantii: 'ComponentaSerializata',
  fluide: 'CompletareLichid',
  lichide: 'CompletareLichid',
  note: 'NotaAtelier',
  anvelope: 'Anvelopa',
  axe: 'PozitieAx',
  uzura: 'MasurareUzuraAnvelopa',
  permutari: 'IstoricPermutareAnvelopa',
  depozite: 'Depozit',
  stoc: 'ArticolStoc',
  stocuri: 'ArticolStoc',
  articole: 'ArticolStoc',
  transferuri: 'TransferStoc',
  intrari: 'IntrareStoc',
  documente: 'DocumentVehicul',
  reguli: 'RegulaAlertaMentenanta',
  alerte: 'AlertaPersonalizata',
  facturi: 'EFacturaFactura',
  efactura: 'EFacturaFactura',
  facturiitems: 'EFacturaItem',
  furnizoriexclusi: 'EFacturaFurnizorExclus',
  utilizatori: 'User',
  users: 'User',
  audit: 'AuditLog',
  backups: 'BackupLog',
  combustibil: 'CombustibilTranzactie',
  alimentari: 'CombustibilTranzactie',
  motorina: 'CombustibilTranzactie',
};

export function resolveModelPolicy(rawModelName: string): ModelPolicy | null {
  const key = String(rawModelName || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!key) return null;
  const direct = POLICY_BY_LOWER_NAME.get(key);
  if (direct) return direct;
  const aliased = MODEL_ALIASES[key];
  if (aliased) return POLICY_BY_LOWER_NAME.get(aliased.toLowerCase()) || null;
  return null;
}

export function isModelAccessibleForRole(policy: ModelPolicy, role: string): boolean {
  const normalizedRole = String(role || '').toUpperCase();
  if (!normalizedRole || normalizedRole === 'COMBUSTIBIL') return false;
  if (policy.tier === 'EXCLUDED') return false;
  if (policy.tier === 'ADMIN_ONLY') return normalizedRole === 'ADMIN';
  if (policy.tier === 'ADMIN_OPERATOR') return normalizedRole === 'ADMIN' || normalizedRole === 'OPERATOR';
  if (policy.tier === 'ALL_AI_ROLES') {
    return normalizedRole === 'ADMIN' || normalizedRole === 'OPERATOR' || normalizedRole === 'VIEWER';
  }
  return false;
}

export function getBlockedColumnsForPolicy(
  policy: ModelPolicy,
  options?: { includeAdminDirectoryPii?: boolean },
): Set<string> {
  const blocked = new Set<string>(policy.blockedColumns);
  if (!options?.includeAdminDirectoryPii && policy.adminDirectoryOptionalColumns) {
    for (const c of policy.adminDirectoryOptionalColumns) {
      blocked.add(c);
    }
  }
  return blocked;
}

interface DmmfModelMeta {
  name: string;
  scalarFields: Set<string>;
  relationFields: Map<string, string>; // fieldName -> targetModelName
}

let cachedDmmfMap: Map<string, DmmfModelMeta> | null = null;

export function getDmmfModelMap(): Map<string, DmmfModelMeta> {
  if (cachedDmmfMap) return cachedDmmfMap;
  const map = new Map<string, DmmfModelMeta>();
  const models = Prisma.dmmf?.datamodel?.models || [];
  for (const m of models) {
    const scalarFields = new Set<string>();
    const relationFields = new Map<string, string>();
    for (const f of m.fields) {
      if (f.kind === 'object') {
        relationFields.set(f.name, f.type);
      } else {
        scalarFields.add(f.name);
      }
    }
    map.set(m.name, { name: m.name, scalarFields, relationFields });
  }
  cachedDmmfMap = map;
  return map;
}

/**
 * Generates an always-in-sync, RBAC-filtered compact Prisma schema dictionary
 * directly from Prisma.dmmf.datamodel (zero hardcoded/stale column names!).
 */
export function buildDynamicDmmfSchemaSummary(role: string): string {
  const dmmfMap = getDmmfModelMap();
  const lines: string[] = [];

  for (const policy of MODEL_POLICIES) {
    if (!isModelAccessibleForRole(policy, role)) continue;
    const meta = dmmfMap.get(policy.prismaName);
    if (!meta) continue;

    const blocked = getBlockedColumnsForPolicy(policy);
    const visibleScalars = Array.from(meta.scalarFields).filter((f) => !blocked.has(f));
    const visibleRels = Array.from(meta.relationFields.entries())
      .filter(([, targetName]) => {
        const targetPolicy = resolveModelPolicy(targetName);
        return targetPolicy ? isModelAccessibleForRole(targetPolicy, role) : false;
      })
      .map(([relName, targetName]) => `${relName}->${targetName}`);

    const relSuffix = visibleRels.length > 0 ? ` | rel: ${visibleRels.join(', ')}` : '';
    lines.push(`- ${policy.prismaName}: ${visibleScalars.join(', ')}${relSuffix}`);
  }

  return lines.join('\n');
}

function buildSafeScalarSelect(
  modelName: string,
  blocked: Set<string>,
): Record<string, boolean> {
  const meta = getDmmfModelMap().get(modelName);
  const select: Record<string, boolean> = {};
  if (!meta) return select;
  for (const field of meta.scalarFields) {
    if (!blocked.has(field)) {
      select[field] = true;
    }
  }
  return select;
}

function sanitizeFilterObject(
  obj: any,
  modelName: string,
  role: string,
  includeAdminDirectoryPii: boolean,
  depth = 0,
): any {
  if (depth > 8) return undefined;
  if (obj === null || obj === undefined || typeof obj !== 'object') return obj;
  if (obj instanceof Date) return obj;
  if (Array.isArray(obj)) {
    return obj
      .map((item) => sanitizeFilterObject(item, modelName, role, includeAdminDirectoryPii, depth + 1))
      .filter((item) => item !== undefined);
  }

  const policy = resolveModelPolicy(modelName);
  if (!policy || !isModelAccessibleForRole(policy, role)) {
    throw new Error(`Acces refuzat la modelul ${modelName} pentru rolul ${role}.`);
  }
  const blocked = getBlockedColumnsForPolicy(policy, { includeAdminDirectoryPii });
  const meta = getDmmfModelMap().get(policy.prismaName);

  const out: Record<string, any> = {};
  for (const [key, val] of Object.entries(obj)) {
    // Logical operators
    if (key === 'AND' || key === 'OR' || key === 'NOT') {
      out[key] = sanitizeFilterObject(val, modelName, role, includeAdminDirectoryPii, depth + 1);
      continue;
    }

    if (blocked.has(key) || GLOBAL_BLOCKED_COLUMNS.has(key)) {
      throw new Error(`Câmp restricționat în filtru: ${policy.prismaName}.${key}`);
    }

    // Relation filter traversal (some/every/none/is/isNot or nested where)
    const targetRelModel = meta?.relationFields.get(key);
    if (targetRelModel) {
      const targetPolicy = resolveModelPolicy(targetRelModel);
      if (!targetPolicy || !isModelAccessibleForRole(targetPolicy, role)) {
        throw new Error(`Traversare relație nepermisă către ${targetRelModel} pentru rolul ${role}.`);
      }
      if (val && typeof val === 'object') {
        const relOut: Record<string, any> = {};
        for (const [rk, rv] of Object.entries(val)) {
          if (['some', 'every', 'none', 'is', 'isNot'].includes(rk)) {
            relOut[rk] = sanitizeFilterObject(rv, targetRelModel, role, includeAdminDirectoryPii, depth + 1);
          } else {
            // Direct nested where on 1-to-1 relation
            relOut[rk] = sanitizeFilterObject(
              { [rk]: rv },
              targetRelModel,
              role,
              includeAdminDirectoryPii,
              depth + 1,
            )[rk];
          }
        }
        out[key] = relOut;
      }
      continue;
    }

    // Validate scalar key exists on model (prevents schema hallucinations cleanly)
    if (meta && !meta.scalarFields.has(key)) {
      continue;
    }
    out[key] = val;
  }

  return out;
}

function sanitizeOrderBy(
  orderBy: any,
  modelName: string,
  role: string,
  includeAdminDirectoryPii: boolean,
): any {
  if (!orderBy) return undefined;
  if (Array.isArray(orderBy)) {
    return orderBy
      .map((item) => sanitizeOrderBy(item, modelName, role, includeAdminDirectoryPii))
      .filter(Boolean);
  }
  if (typeof orderBy !== 'object') return undefined;

  const policy = resolveModelPolicy(modelName);
  if (!policy) return undefined;
  const blocked = getBlockedColumnsForPolicy(policy, { includeAdminDirectoryPii });
  const meta = getDmmfModelMap().get(policy.prismaName);

  const out: Record<string, any> = {};
  for (const [key, val] of Object.entries(orderBy)) {
    if (blocked.has(key) || GLOBAL_BLOCKED_COLUMNS.has(key)) {
      throw new Error(`Sortare interzisă pe câmpul restricționat ${policy.prismaName}.${key}`);
    }
    const targetRelModel = meta?.relationFields.get(key);
    if (targetRelModel) {
      const targetPolicy = resolveModelPolicy(targetRelModel);
      if (!targetPolicy || !isModelAccessibleForRole(targetPolicy, role)) {
        throw new Error(`Sortare pe relație nepermisă: ${targetRelModel}`);
      }
      out[key] = sanitizeOrderBy(val, targetRelModel, role, includeAdminDirectoryPii);
    } else if (!meta || meta.scalarFields.has(key)) {
      out[key] = val === 'asc' || val === 'desc' ? val : 'desc';
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function sanitizeSelectOrInclude(
  spec: any,
  modelName: string,
  role: string,
  includeAdminDirectoryPii: boolean,
  depth = 0,
): Record<string, any> {
  const policy = resolveModelPolicy(modelName);
  if (!policy || !isModelAccessibleForRole(policy, role)) {
    throw new Error(`Acces interzis la modelul ${modelName} pentru rolul ${role}.`);
  }
  const blocked = getBlockedColumnsForPolicy(policy, { includeAdminDirectoryPii });
  const meta = getDmmfModelMap().get(policy.prismaName);
  if (depth > 3) {
    return buildSafeScalarSelect(policy.prismaName, blocked);
  }

  if (!spec || typeof spec !== 'object') {
    return buildSafeScalarSelect(policy.prismaName, blocked);
  }

  const out: Record<string, any> = {};
  for (const [key, val] of Object.entries(spec)) {
    if (!val) continue;
    if (blocked.has(key) || GLOBAL_BLOCKED_COLUMNS.has(key)) {
      continue;
    }
    if (key === '_count') {
      out._count = val === true ? true : typeof val === 'object' ? val : undefined;
      continue;
    }

    const targetRelModel = meta?.relationFields.get(key);
    if (targetRelModel) {
      const targetPolicy = resolveModelPolicy(targetRelModel);
      if (!targetPolicy || !isModelAccessibleForRole(targetPolicy, role)) {
        continue;
      }
      const targetBlocked = getBlockedColumnsForPolicy(targetPolicy, { includeAdminDirectoryPii });
      if (val === true) {
        out[key] = { select: buildSafeScalarSelect(targetPolicy.prismaName, targetBlocked) };
      } else if (typeof val === 'object') {
        const subObj = val as Record<string, any>;
        const nestedSelect = subObj.select
          ? sanitizeSelectOrInclude(subObj.select, targetPolicy.prismaName, role, includeAdminDirectoryPii, depth + 1)
          : buildSafeScalarSelect(targetPolicy.prismaName, targetBlocked);
        const subSpec: Record<string, any> = { select: nestedSelect };
        if (subObj.where) {
          subSpec.where = sanitizeFilterObject(subObj.where, targetPolicy.prismaName, role, includeAdminDirectoryPii);
        }
        if (subObj.orderBy) {
          subSpec.orderBy = sanitizeOrderBy(subObj.orderBy, targetPolicy.prismaName, role, includeAdminDirectoryPii);
        }
        if (typeof subObj.take === 'number') {
          subSpec.take = Math.min(Math.max(1, Math.floor(subObj.take)), 50);
        }
        out[key] = subSpec;
      }
      continue;
    }

    if (meta && meta.scalarFields.has(key)) {
      out[key] = true;
    }
  }

  if (Object.keys(out).length === 0) {
    return buildSafeScalarSelect(policy.prismaName, blocked);
  }
  return out;
}

function sanitizeScalarFieldList(
  fields: any,
  policy: ModelPolicy,
  includeAdminDirectoryPii: boolean,
): string[] {
  const blocked = getBlockedColumnsForPolicy(policy, { includeAdminDirectoryPii });
  const meta = getDmmfModelMap().get(policy.prismaName);
  const arr = Array.isArray(fields) ? fields : typeof fields === 'string' ? [fields] : [];
  const safe: string[] = [];
  for (const f of arr) {
    const name = String(f || '').trim();
    if (!name) continue;
    if (blocked.has(name) || GLOBAL_BLOCKED_COLUMNS.has(name)) {
      throw new Error(`Câmp restricționat în agregare/grupare: ${policy.prismaName}.${name}`);
    }
    if (!meta || meta.scalarFields.has(name)) {
      safe.push(name);
    }
  }
  return safe;
}

function sanitizeAggregationObject(
  aggObj: any,
  policy: ModelPolicy,
  includeAdminDirectoryPii: boolean,
): Record<string, boolean> | undefined {
  if (!aggObj || typeof aggObj !== 'object') return undefined;
  const blocked = getBlockedColumnsForPolicy(policy, { includeAdminDirectoryPii });
  const meta = getDmmfModelMap().get(policy.prismaName);
  const out: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(aggObj)) {
    if (!v) continue;
    if (k === '_all') {
      out._all = true;
      continue;
    }
    if (blocked.has(k) || GLOBAL_BLOCKED_COLUMNS.has(k)) {
      throw new Error(`Câmp restricționat în agregare: ${policy.prismaName}.${k}`);
    }
    if (!meta || meta.scalarFields.has(k)) {
      out[k] = true;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * Post-query recursive sanitizer: guarantees no blocked columns or binary buffers ever leak out.
 */
export function postSanitizeRecords<T>(
  data: T,
  extraBlockedColumns: Set<string> = new Set(),
  depth = 0,
): T {
  if (depth > 10 || data === null || data === undefined) return data;
  if (data instanceof Date) return data;
  if (Buffer.isBuffer(data) || data instanceof Uint8Array) {
    return '[BINARY_REDACTED]' as any;
  }
  if (typeof data === 'bigint') {
    return Number(data) as any;
  }
  if (Array.isArray(data)) {
    return data.map((item) => postSanitizeRecords(item, extraBlockedColumns, depth + 1)) as any;
  }
  if (typeof data === 'object') {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(data as Record<string, any>)) {
      if (GLOBAL_BLOCKED_COLUMNS.has(k) || extraBlockedColumns.has(k)) {
        continue;
      }
      out[k] = postSanitizeRecords(v, extraBlockedColumns, depth + 1);
    }
    return out as T;
  }
  return data;
}

export interface SafePrismaQueryArgs {
  where?: Record<string, any>;
  select?: Record<string, any>;
  include?: Record<string, any>;
  orderBy?: any;
  take?: number;
  skip?: number;
  distinct?: string[];
  by?: string[];
  having?: Record<string, any>;
  _count?: boolean | Record<string, boolean>;
  _sum?: Record<string, boolean>;
  _avg?: Record<string, boolean>;
  _min?: Record<string, boolean>;
  _max?: Record<string, boolean>;
}

/**
 * Strictly read-only, RBAC-enforced, column-redacting Prisma proxy for Robi AI.
 * - Exposes ONLY findMany, findFirst, findUnique, count, aggregate, groupBy on the 47 allowlisted models.
 * - Immediately throws on any write delegate or raw/transaction method ($transaction, $queryRaw*, $executeRaw*).
 */
export function createReadOnlyAiPrismaClient(
  prisma: PrismaService,
  user: AiUserContext,
  options?: { includeAdminDirectoryPii?: boolean },
): Record<string, any> {
  const role = String(user?.rol || '').toUpperCase();
  const includeAdminDirectoryPii = Boolean(options?.includeAdminDirectoryPii && role === 'ADMIN');

  if (!role || role === 'COMBUSTIBIL') {
    throw new Error('Acces interzis: rolul curent nu are permisiune de interogare prin Robi AI.');
  }

  return new Proxy(
    {},
    {
      get(_target, prop: string | symbol) {
        if (typeof prop !== 'string') return undefined;

        if (FORBIDDEN_PRISMA_METHODS.has(prop) || prop.startsWith('$')) {
          throw new Error(`Operațiune Prisma interzisă în modul read-only AI: ${prop}`);
        }

        const policy = resolveModelPolicy(prop);
        if (!policy) {
          throw new Error(`Model Prisma necunoscut sau neautorizat pentru AI: ${prop}`);
        }
        if (!isModelAccessibleForRole(policy, role)) {
          throw new Error(`Acces refuzat (RBAC): modelul ${policy.prismaName} nu este disponibil pentru rolul ${role}.`);
        }

        const realDelegate = (prisma as any)[policy.delegateName];
        if (!realDelegate) {
          throw new Error(`Delegatul Prisma ${policy.delegateName} nu există în runtime.`);
        }

        const blockedCols = getBlockedColumnsForPolicy(policy, { includeAdminDirectoryPii });

        return new Proxy(
          {},
          {
            get(_mTarget, op: string | symbol) {
              if (typeof op !== 'string') return undefined;
              if (FORBIDDEN_WRITE_OPERATIONS.has(op) || !ALLOWED_READ_OPERATIONS.has(op)) {
                throw new Error(
                  `Operațiune de scriere/nepermisă blocată (read-only AI): ${policy.prismaName}.${op}`,
                );
              }

              return async (rawArgs: SafePrismaQueryArgs = {}) => {
                const args: Record<string, any> = {};

                if (rawArgs.where) {
                  args.where = sanitizeFilterObject(
                    rawArgs.where,
                    policy.prismaName,
                    role,
                    includeAdminDirectoryPii,
                  );
                }

                if (op === 'findMany' || op === 'findFirst' || op === 'findUnique') {
                  if (rawArgs.select) {
                    args.select = sanitizeSelectOrInclude(
                      rawArgs.select,
                      policy.prismaName,
                      role,
                      includeAdminDirectoryPii,
                    );
                  } else if (rawArgs.include) {
                    // Convert include + safe scalars into an explicit select so blocked columns are NEVER fetched
                    const safeScalars = buildSafeScalarSelect(policy.prismaName, blockedCols);
                    const safeRelations = sanitizeSelectOrInclude(
                      rawArgs.include,
                      policy.prismaName,
                      role,
                      includeAdminDirectoryPii,
                    );
                    args.select = { ...safeScalars, ...safeRelations };
                  } else {
                    args.select = buildSafeScalarSelect(policy.prismaName, blockedCols);
                  }

                  if (op !== 'findUnique') {
                    if (rawArgs.orderBy) {
                      args.orderBy = sanitizeOrderBy(
                        rawArgs.orderBy,
                        policy.prismaName,
                        role,
                        includeAdminDirectoryPii,
                      );
                    }
                    if (op === 'findMany') {
                      args.take = Math.min(Math.max(1, Number(rawArgs.take || 50)), 250);
                      if (typeof rawArgs.skip === 'number' && rawArgs.skip > 0) {
                        args.skip = Math.floor(rawArgs.skip);
                      }
                      if (rawArgs.distinct) {
                        const safeDistinct = sanitizeScalarFieldList(
                          rawArgs.distinct,
                          policy,
                          includeAdminDirectoryPii,
                        );
                        if (safeDistinct.length > 0) args.distinct = safeDistinct;
                      }
                    }
                  }
                } else if (op === 'count') {
                  if (rawArgs.select && typeof rawArgs.select === 'object') {
                    args.select = sanitizeAggregationObject(rawArgs.select, policy, includeAdminDirectoryPii);
                  }
                } else if (op === 'aggregate' || op === 'groupBy') {
                  if (op === 'groupBy') {
                    const safeBy = sanitizeScalarFieldList(rawArgs.by, policy, includeAdminDirectoryPii);
                    if (safeBy.length === 0) {
                      throw new Error(`groupBy pe ${policy.prismaName} necesită cel puțin un câmp valid în 'by'.`);
                    }
                    args.by = safeBy;
                    if (rawArgs.having) {
                      args.having = sanitizeFilterObject(
                        rawArgs.having,
                        policy.prismaName,
                        role,
                        includeAdminDirectoryPii,
                      );
                    }
                    if (rawArgs.orderBy) {
                      args.orderBy = sanitizeOrderBy(
                        rawArgs.orderBy,
                        policy.prismaName,
                        role,
                        includeAdminDirectoryPii,
                      );
                    }
                    if (typeof rawArgs.take === 'number') {
                      args.take = Math.min(Math.max(1, Math.floor(rawArgs.take)), 100);
                    }
                  }
                  if (rawArgs._count === true) args._count = true;
                  else if (rawArgs._count && typeof rawArgs._count === 'object') {
                    args._count = sanitizeAggregationObject(rawArgs._count, policy, includeAdminDirectoryPii);
                  }
                  const safeSum = sanitizeAggregationObject(rawArgs._sum, policy, includeAdminDirectoryPii);
                  if (safeSum) args._sum = safeSum;
                  const safeAvg = sanitizeAggregationObject(rawArgs._avg, policy, includeAdminDirectoryPii);
                  if (safeAvg) args._avg = safeAvg;
                  const safeMin = sanitizeAggregationObject(rawArgs._min, policy, includeAdminDirectoryPii);
                  if (safeMin) args._min = safeMin;
                  const safeMax = sanitizeAggregationObject(rawArgs._max, policy, includeAdminDirectoryPii);
                  if (safeMax) args._max = safeMax;
                }

                const result = await realDelegate[op](args);
                return postSanitizeRecords(result, blockedCols);
              };
            },
          },
        );
      },
    },
  );
}
