import { Parser } from 'node-sql-parser';
import { PrismaService } from '../prisma/prisma.service';
import { AiUserContext } from './ai.types';
import {
  GLOBAL_BLOCKED_COLUMNS,
  REDACTED_TABLE_NAMES,
  getBlockedColumnsForPolicy,
  isModelAccessibleForRole,
  postSanitizeRecords,
  resolveModelPolicy,
} from './readonly-prisma.proxy';

const MAX_SQL_LIMIT = 200;

const DANGEROUS_SQL_FUNCTIONS = new Set([
  'pg_sleep',
  'pg_sleep_for',
  'pg_sleep_until',
  'dblink',
  'dblink_exec',
  'dblink_connect',
  'dblink_connect_u',
  'lo_import',
  'lo_export',
  'lo_unlink',
  'lo_get',
  'lo_put',
  'pg_read_file',
  'pg_read_binary_file',
  'pg_ls_dir',
  'pg_stat_file',
  'current_setting',
  'set_config',
  'pg_terminate_backend',
  'pg_cancel_backend',
  'pg_reload_conf',
  'pg_rotate_logfile',
  'query_to_xml',
  'query_to_json',
  'table_to_xml',
  'database_to_xml',
  'txid_current',
]);

const FORBIDDEN_SQL_PREFIX_RE =
  /^\s*(?:EXPLAIN|ANALYZE|COPY|CALL|DO|SET|SHOW|RESET|INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|LOCK|VACUUM|CLUSTER|REINDEX|PREPARE|EXECUTE|DEALLOCATE|LISTEN|NOTIFY|DISCARD|BEGIN|COMMIT|ROLLBACK|SAVEPOINT)\b/i;

const FORBIDDEN_LOCKING_OR_INTO_RE = /\b(?:FOR\s+(?:UPDATE|NO\s+KEY\s+UPDATE|SHARE|KEY\s+SHARE)|INTO\s+(?:TEMP|TEMPORARY|UNLOGGED)?\s*TABLE|SELECT\b[\s\S]*?\bINTO\b)\b/i;

const FORBIDDEN_SYSTEM_SCHEMA_RE = /\b(?:pg_catalog|information_schema|pg_toast|pg_temp|auth)\s*\./i;

export interface SqlValidationResult {
  valid: boolean;
  sanitizedSql?: string;
  effectiveLimit?: number;
  referencedTables?: string[];
  reason?: string;
}

export interface SqlExecutionResult {
  rows: Record<string, any>[];
  rowCount: number;
  truncated: boolean;
  effectiveLimit: number;
  referencedTables: string[];
}

function stripSqlCommentsAndCheckMultiStatement(sql: string): { cleaned: string; error?: string } {
  const trimmed = String(sql || '').trim();
  if (!trimmed) return { cleaned: '', error: 'Interogarea SQL este goală.' };
  if (trimmed.length > 6000) return { cleaned: '', error: 'Interogarea SQL depășește limita de 6000 de caractere.' };

  // Strip trailing single semicolon only; reject any internal semicolons outside string literals
  let inSingle = false;
  let inDouble = false;
  let inLineComment = false;
  let inBlockComment = false;
  let cleaned = '';

  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    const next = trimmed[i + 1];

    if (inLineComment) {
      if (ch === '\n') {
        inLineComment = false;
        cleaned += ' ';
      }
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i++;
        cleaned += ' ';
      }
      continue;
    }

    if (!inSingle && !inDouble) {
      if (ch === '-' && next === '-') {
        inLineComment = true;
        i++;
        continue;
      }
      if (ch === '/' && next === '*') {
        inBlockComment = true;
        i++;
        continue;
      }
      if (ch === '$' && (next === '$' || /[a-zA-Z_]/.test(next || ''))) {
        return { cleaned: '', error: 'Dollar-quoted SQL strings ($$) nu sunt permise.' };
      }
      if (ch === ';') {
        const rest = trimmed.slice(i + 1).trim();
        if (rest.length > 0) {
          return { cleaned: '', error: 'Sunt interzise interogările multiple (stacked statements cu ;).' };
        }
        break;
      }
    }

    if (ch === "'" && !inDouble) {
      if (inSingle && next === "'") {
        cleaned += "''";
        i++;
        continue;
      }
      inSingle = !inSingle;
    } else if (ch === '"' && !inSingle) {
      if (inDouble && next === '"') {
        cleaned += '""';
        i++;
        continue;
      }
      inDouble = !inDouble;
    }

    cleaned += ch;
  }

  if (inSingle || inDouble || inBlockComment) {
    return { cleaned: '', error: 'Interogare SQL incompletă (ghilimele sau comentariu neînchis).' };
  }

  return { cleaned: cleaned.trim() };
}

function extractNodeName(val: any): string {
  if (!val) return '';
  if (typeof val === 'string') return val;
  if (typeof val === 'object') {
    if (typeof val.value === 'string') return val.value;
    if (Array.isArray(val.name)) {
      return val.name.map((n: any) => extractNodeName(n)).filter(Boolean).join('.');
    }
    if (typeof val.name === 'string') return val.name;
    if (typeof val.column === 'string') return val.column;
    if (val.column && typeof val.column === 'object') return extractNodeName(val.column);
  }
  return '';
}

function walkAst(
  node: any,
  visitor: (n: any) => void,
  seen = new Set<any>(),
): void {
  if (!node || typeof node !== 'object') return;
  if (seen.has(node)) return;
  seen.add(node);

  if (Array.isArray(node)) {
    for (const item of node) walkAst(item, visitor, seen);
    return;
  }

  visitor(node);
  for (const val of Object.values(node)) {
    if (val && typeof val === 'object') {
      walkAst(val, visitor, seen);
    }
  }
}

/**
 * Validates a PostgreSQL SELECT query against strict read-only, RBAC, table, column, function, and LIMIT guardrails.
 */
export function validateReadOnlySql(
  rawSql: string,
  user: AiUserContext,
  options?: { includeAdminDirectoryPii?: boolean },
): SqlValidationResult {
  const role = String(user?.rol || '').toUpperCase();
  if (!role || role === 'COMBUSTIBIL') {
    return { valid: false, reason: 'Acces interzis: rolul curent nu are permisiune SQL AI.' };
  }

  const { cleaned, error } = stripSqlCommentsAndCheckMultiStatement(rawSql);
  if (error) return { valid: false, reason: error };

  if (FORBIDDEN_SQL_PREFIX_RE.test(cleaned)) {
    return { valid: false, reason: 'Doar interogările SELECT de citire sunt permise.' };
  }
  if (FORBIDDEN_LOCKING_OR_INTO_RE.test(cleaned)) {
    return { valid: false, reason: 'Clauzele FOR UPDATE/SHARE și SELECT INTO sunt interzise.' };
  }
  if (FORBIDDEN_SYSTEM_SCHEMA_RE.test(cleaned)) {
    return { valid: false, reason: 'Accesul la schemele sistem PostgreSQL (pg_catalog, information_schema, auth) este interzis.' };
  }

  const parser = new Parser();
  let astRaw: any;
  let tableList: string[] = [];
  let columnList: string[] = [];

  try {
    astRaw = parser.astify(cleaned, { database: 'Postgresql' });
    tableList = parser.tableList(cleaned, { database: 'Postgresql' }) || [];
    columnList = parser.columnList(cleaned, { database: 'Postgresql' }) || [];
  } catch (err: any) {
    return { valid: false, reason: `Sintaxă PostgreSQL invalidă sau neacceptată: ${err?.message || 'parse error'}` };
  }

  const statements = Array.isArray(astRaw) ? astRaw : [astRaw];
  if (statements.length !== 1) {
    return { valid: false, reason: 'Este permisă exact o singură instrucțiune SELECT.' };
  }

  const rootAst = statements[0];
  if (!rootAst || rootAst.type !== 'select') {
    return { valid: false, reason: `Tip instrucțiune interzis: ${rootAst?.type || 'unknown'}. Doar SELECT este permis.` };
  }

  // Collect CTE names so they are recognized as local temporary relations rather than missing DB tables
  const cteNames = new Set<string>();
  let astViolation: string | null = null;
  let hasStarProjection = false;

  walkAst(rootAst, (node) => {
    if (astViolation) return;

    // 1. Ensure NO nested statement anywhere (CTE, subquery, UNION) is a mutation or DDL
    if (
      typeof node.type === 'string' &&
      ['insert', 'update', 'delete', 'replace', 'alter', 'create', 'drop', 'truncate', 'call', 'set', 'show', 'use'].includes(
        node.type.toLowerCase(),
      )
    ) {
      astViolation = `Sub-instrucțiune de scriere/DDL detectată în AST: ${node.type}`;
      return;
    }

    // 2. Reject SELECT INTO or row-locking clauses in AST
    if (node.into && node.into.position) {
      astViolation = 'Clauza SELECT INTO este interzisă.';
      return;
    }
    if (node.locking_read) {
      astViolation = 'Clauzele de blocare (FOR UPDATE/SHARE) sunt interzise.';
      return;
    }

    // 3. Collect CTE names
    if (Array.isArray(node.with)) {
      for (const cte of node.with) {
        const name = extractNodeName(cte?.name).toLowerCase();
        if (name) cteNames.add(name);
      }
    }

    // 4. Reject dangerous PostgreSQL functions (aggr_func / function)
    if (node.type === 'function' || node.type === 'aggr_func') {
      const fnName = extractNodeName(node.name).toLowerCase().split('.').pop() || '';
      if (DANGEROUS_SQL_FUNCTIONS.has(fnName) || fnName.startsWith('pg_') || fnName.startsWith('lo_') || fnName.startsWith('dblink')) {
        astViolation = `Funcție PostgreSQL interzisă în modul read-only AI: ${fnName}`;
        return;
      }
    }

    // 5. Detect wildcard star projections (SELECT * or table.*)
    if (node.type === 'star' || node.column === '*' || (node.expr && node.expr.type === 'star') || (node.expr && node.expr.column === '*')) {
      // Allow COUNT(*) explicitly
      if (node.type !== 'aggr_func') {
        hasStarProjection = true;
      }
    }

    // 6. Inspect column_ref nodes across ALL clauses (SELECT, WHERE, JOIN ON, GROUP BY, HAVING, ORDER BY, CTEs, subqueries)
    if (node.type === 'column_ref') {
      const colName = extractNodeName(node.column).replace(/^"+|"+$/g, '');
      if (colName === '*') {
        hasStarProjection = true;
      } else if (colName) {
        const colLower = colName.toLowerCase();
        for (const blocked of GLOBAL_BLOCKED_COLUMNS) {
          if (blocked.toLowerCase() === colLower) {
            astViolation = `Coloană restricționată detectată în interogare: ${colName}`;
            return;
          }
        }
      }
    }
  });

  if (astViolation) {
    return { valid: false, reason: astViolation };
  }

  // Verify every table reference in tableList (`type::db::table`)
  const referencedTables = new Set<string>();
  const blockedColumnsFromReferencedTables = new Set<string>();
  let touchesRedactedTable = false;

  for (const entry of tableList) {
    const parts = String(entry || '').split('::');
    const op = (parts[0] || '').toLowerCase();
    const schema = (parts[1] || '').toLowerCase();
    const rawTable = (parts[2] || '').replace(/^"+|"+$/g, '');

    if (op && op !== 'select') {
      return { valid: false, reason: `Operațiune nepermisă asupra tabelei ${rawTable}: ${op}` };
    }
    if (schema && schema !== 'null' && schema !== 'public') {
      return { valid: false, reason: `Schema PostgreSQL nepermisă: ${schema}` };
    }
    if (!rawTable || cteNames.has(rawTable.toLowerCase())) {
      continue;
    }

    const policy = resolveModelPolicy(rawTable);
    if (!policy) {
      return { valid: false, reason: `Tabel neautorizat sau necunoscut: ${rawTable}` };
    }
    if (!isModelAccessibleForRole(policy, role)) {
      return {
        valid: false,
        reason: `Acces refuzat (RBAC): tabelul ${policy.prismaName} nu este disponibil pentru rolul ${role}.`,
      };
    }

    referencedTables.add(policy.prismaName);
    if (REDACTED_TABLE_NAMES.has(policy.prismaName)) {
      touchesRedactedTable = true;
    }
    const tableBlocked = getBlockedColumnsForPolicy(policy, {
      includeAdminDirectoryPii: Boolean(options?.includeAdminDirectoryPii && role === 'ADMIN'),
    });
    for (const c of tableBlocked) blockedColumnsFromReferencedTables.add(c.toLowerCase());
  }

  // Also check node-sql-parser columnList for any blocked column (including table-specific optional redactions like User.email/telefon)
  for (const entry of columnList) {
    const parts = String(entry || '').split('::');
    const colRaw = (parts[2] || '').replace(/^"+|"+$/g, '');
    if (!colRaw) continue;
    if (colRaw === '(.*)' || colRaw === '*') {
      // Check whether this star belongs to SELECT * vs COUNT(*)
      continue;
    }
    const colLower = colRaw.toLowerCase();
    if (blockedColumnsFromReferencedTables.has(colLower)) {
      return { valid: false, reason: `Coloană restricționată/redacted în interogare: ${colRaw}` };
    }
    for (const g of GLOBAL_BLOCKED_COLUMNS) {
      if (g.toLowerCase() === colLower) {
        return { valid: false, reason: `Coloană sensibilă interzisă: ${colRaw}` };
      }
    }
  }

  // Re-check SELECT * specifically on AST columns list (ignoring COUNT(*))
  let hasNonCountSelectStar = false;
  const checkSelectStar = (selNode: any) => {
    if (!selNode || typeof selNode !== 'object') return;
    if (selNode.type === 'select' && Array.isArray(selNode.columns)) {
      for (const col of selNode.columns) {
        if (col === '*' || col?.expr?.type === 'star' || col?.expr?.column === '*') {
          hasNonCountSelectStar = true;
        }
      }
    }
    if (selNode.columns === '*') {
      hasNonCountSelectStar = true;
    }
    if (Array.isArray(selNode.with)) {
      for (const cte of selNode.with) {
        checkSelectStar(cte?.stmt?.ast || cte?.stmt);
      }
    }
    if (selNode._next) checkSelectStar(selNode._next);
  };
  checkSelectStar(rootAst);

  if (touchesRedactedTable && (hasNonCountSelectStar || hasStarProjection)) {
    // Allow COUNT(*) cleanly if no SELECT * exists
    if (hasNonCountSelectStar) {
      return {
        valid: false,
        reason:
          'SELECT * / table.* este interzis pe tabelele cu coloane sensibile (User, DocumentFisier, EFacturaFactura, AuditLog, BackupLog). Specificați explicit coloanele permise.',
      };
    }
  }

  // Extract and cap top-level LIMIT to <= MAX_SQL_LIMIT (200)
  let requestedLimit = MAX_SQL_LIMIT;
  const limitVal = rootAst?.limit?.value;
  if (Array.isArray(limitVal) && limitVal.length > 0) {
    const first = Number(limitVal[0]?.value);
    if (Number.isFinite(first) && first > 0) {
      requestedLimit = Math.min(Math.floor(first), MAX_SQL_LIMIT);
    }
  }

  // Wrap query in a safe outer projection with LIMIT (requestedLimit + 1) to reliably detect truncation
  // without altering Postgres quoted identifiers via sqlify quirks!
  const fetchLimit = requestedLimit + 1;
  const wrappedSql = `SELECT * FROM (${cleaned}) AS _robi_sub LIMIT ${fetchLimit}`;

  return {
    valid: true,
    sanitizedSql: wrappedSql,
    effectiveLimit: requestedLimit,
    referencedTables: Array.from(referencedTables),
  };
}

/**
 * Executes a validated PostgreSQL SELECT query inside a strictly READ ONLY transaction
 * with a 5000ms local statement timeout.
 */
export async function executeReadOnlySqlAnalytics(
  prisma: PrismaService,
  user: AiUserContext,
  rawSql: string,
  options?: { includeAdminDirectoryPii?: boolean },
): Promise<SqlExecutionResult> {
  const validation = validateReadOnlySql(rawSql, user, options);
  if (!validation.valid || !validation.sanitizedSql) {
    throw new Error(validation.reason || 'Interogare SQL respinsă de validatorul read-only.');
  }

  const effectiveLimit = validation.effectiveLimit || MAX_SQL_LIMIT;
  const rawRows: any[] = await prisma.$transaction(async (tx) => {
    // Fixed read-only pragmas only
    await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
    await tx.$executeRawUnsafe("SET LOCAL statement_timeout = '5000'");
    return (await tx.$queryRawUnsafe(validation.sanitizedSql!)) as any[];
  });

  const truncated = rawRows.length > effectiveLimit;
  const sliced = truncated ? rawRows.slice(0, effectiveLimit) : rawRows;

  // Post-sanitize all returned rows (strips any blocked column name + converts BigInt/Buffers safely)
  const extraBlocked = new Set<string>();
  for (const table of validation.referencedTables || []) {
    const policy = resolveModelPolicy(table);
    if (policy) {
      for (const col of getBlockedColumnsForPolicy(policy, options)) {
        extraBlocked.add(col);
      }
    }
  }

  const rows = postSanitizeRecords(sliced, extraBlocked);
  return {
    rows,
    rowCount: rows.length,
    truncated,
    effectiveLimit,
    referencedTables: validation.referencedTables || [],
  };
}
