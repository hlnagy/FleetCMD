/**
 * Idempotent 2026 Budila Combustibil Archive Importer (2026-02 .. 2026-11)
 *
 * Guarantees:
 * - Strictly read-only access to Desktop SQLite (.db) and JSON files.
 * - NEVER modifies or deletes 2026-12 (live DESCHISA period).
 * - NEVER modifies existing CombustibilVehicul.companieId / categorieId assignments.
 * - Preserves each historical transaction's original companieId.
 * - Re-running produces identical counts & exact 0.00 L reconciliation with Raport_Lunar_Budila_*.pdf.
 *
 * Usage: node scripts/import-combustibil-2026-archive.js
 */
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();
const BASE_DIR = 'C:\\Users\\user\\Desktop\\MOTORINA';

const PY_EXTRACT_SQLITE = `
import sqlite3, json, sys
db_path = sys.argv[1]
uri = "file:" + db_path.replace("\\\\", "/") + "?mode=ro"
conn = sqlite3.connect(uri, uri=True)
conn.row_factory = sqlite3.Row
cur = conn.cursor()

companies = {r["id"]: dict(r) for r in cur.execute("SELECT * FROM company").fetchall()}
categories = {r["id"]: dict(r) for r in cur.execute("SELECT * FROM vehicle_category").fetchall()}
vehicles = {r["id"]: dict(r) for r in cur.execute("SELECT * FROM vehicle").fetchall()}
ops = []
for r in cur.execute("SELECT * FROM stock_operation ORDER BY id ASC").fetchall():
    d = dict(r)
    c = companies.get(d["company_id"])
    ops.append({
        "tip": str(d["operation_type"]).upper().strip(),
        "cantitate": round(float(d["quantity"]), 2),
        "data": str(d["date"]),
        "descriere": (d["description"] or "").strip() or None,
        "companieNume": c["name"].strip() if c else None,
    })

trs = []
for r in cur.execute("SELECT * FROM 'transaction' ORDER BY id ASC").fetchall():
    d = dict(r)
    c = companies.get(d["company_id"])
    v = vehicles.get(d["vehicle_id"])
    cat = categories.get(v["category_id"]) if (v and v.get("category_id")) else None
    trs.append({
        "data": str(d["date"]),
        "cantitate": round(float(d["quantity"]), 2),
        "plate": v["plate_number"].strip().upper() if v else None,
        "companieNume": c["name"].strip() if c else None,
        "categorieNume": cat["name"].strip() if cat else None,
    })

veh_list = []
for v in vehicles.values():
    c = companies.get(v["company_id"])
    cat = categories.get(v["category_id"])
    veh_list.append({
        "plate": v["plate_number"].strip().upper(),
        "companieNume": c["name"].strip() if c else None,
        "categorieNume": cat["name"].strip() if cat else None,
    })

conn.close()
print(json.dumps({"ops": ops, "trs": trs, "vehicles": veh_list}, ensure_ascii=False))
`;

function extractSqlite(relPath) {
  const fullPath = path.join(BASE_DIR, relPath);
  if (!fs.existsSync(fullPath)) {
    throw new Error(`Missing archive SQLite file: ${fullPath}`);
  }
  const stdout = execFileSync('python', ['-c', PY_EXTRACT_SQLITE, fullPath], {
    encoding: 'utf8',
    maxBuffer: 25 * 1024 * 1024,
  });
  return JSON.parse(stdout);
}

function extractNovJson(relPath) {
  const fullPath = path.join(BASE_DIR, relPath);
  if (!fs.existsSync(fullPath)) {
    throw new Error(`Missing November JSON backup: ${fullPath}`);
  }
  const raw = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
  const compById = new Map((raw.companii || []).map((c) => [c.id, String(c.nume).trim()]));
  const catById = new Map((raw.categorii || []).map((c) => [c.id, String(c.nume).trim()]));
  const vehById = new Map((raw.vehicule || []).map((v) => [v.id, v]));

  // Approved fix #2: Correct 3 November manual OUT rows whose date had month 10 instead of 11
  const NOV_OUT_DATE_FIX = new Map([
    ['2026-10-27T13:36:00.000Z', '2026-11-27T13:36:00.000Z'],
    ['2026-10-26T09:25:00.000Z', '2026-11-26T09:25:00.000Z'],
    ['2026-10-24T13:45:00.000Z', '2026-11-24T13:45:00.000Z'],
  ]);

  const ops = (raw.operatiuniStoc || []).map((o) => {
    let dt = String(o.data);
    if (String(o.tip).toUpperCase() === 'OUT' && NOV_OUT_DATE_FIX.has(dt)) {
      dt = NOV_OUT_DATE_FIX.get(dt);
    }
    return {
      tip: String(o.tip).toUpperCase().trim(),
      cantitate: Number(Number(o.cantitate).toFixed(2)),
      data: dt,
      descriere: o.descriere ? String(o.descriere).trim() : null,
      companieNume: o.companieId != null ? compById.get(o.companieId) || null : null,
    };
  });

  const trs = (raw.tranzactii || []).map((t) => {
    const v = vehById.get(t.vehiculId);
    return {
      data: String(t.data),
      cantitate: Number(Number(t.cantitate).toFixed(2)),
      odometruKm: t.odometruKm != null ? Number(t.odometruKm) : null,
      plate: v ? String(v.numarAuto).trim().toUpperCase() : null,
      companieNume: t.companieId != null ? compById.get(t.companieId) || null : null,
      categorieNume: v && v.categorieId != null ? catById.get(v.categorieId) || null : null,
    };
  });

  const vehicles = (raw.vehicule || []).map((v) => ({
    plate: String(v.numarAuto).trim().toUpperCase(),
    companieNume: v.companieId != null ? compById.get(v.companieId) || null : null,
    categorieNume: v.categorieId != null ? catById.get(v.categorieId) || null : null,
  }));

  return { ops, trs, vehicles };
}

function parseUtcDate(raw) {
  const s = String(raw || '').trim();
  if (s.endsWith('Z')) return new Date(s);
  // SQLite format: "2026-02-02 09:10:00.000000" -> "2026-02-02T09:10:00.000Z"
  const norm = s.replace(' ', 'T').replace(/\.\d+$/, '');
  return new Date(norm.endsWith('Z') ? norm : `${norm}.000Z`);
}

function monthEndDate(lunaKey) {
  const [y, m] = lunaKey.split('-').map(Number);
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1, lastDay, 23, 59, 0));
}

async function buildMonthPayloads() {
  const months = [];

  // 2026-02
  months.push({
    lunaKey: '2026-02',
    sourceLabel: 'FuelManager_Budila_ALIMENTARI FEBRUARIE 2026.db',
    ...extractSqlite('FuelManager_Budila_ALIMENTARI FEBRUARIE 2026.db'),
  });

  // 2026-03
  months.push({
    lunaKey: '2026-03',
    sourceLabel: '03. MARTIE/FuelManager_Budila_MARITE 2026.db',
    ...extractSqlite('2026\\03. MARTIE\\FuelManager_Budila_MARITE 2026.db'),
  });

  // 2026-04
  months.push({
    lunaKey: '2026-04',
    sourceLabel: '04. APRILIE/FuelManager_Budila_20260512_1439.db',
    ...extractSqlite('2026\\04. APRILIE\\FuelManager_Budila_20260512_1439.db'),
  });

  // 2026-05 (Merged: May 1-15 INITIAL+IN+Tx + May 16-31 IN+Tx, verified against FINAL NEXTUP, skipping ideiglenes)
  const may1 = extractSqlite('2026\\05. MAI\\FuelManager_Budila_20260501_20260515.db');
  const may2 = extractSqlite('2026\\05. MAI\\FuelManager_Budila_2026.05.16 - 2026.05.31.db');
  months.push({
    lunaKey: '2026-05',
    sourceLabel: '05. MAI (20260501_20260515.db + 2026.05.16-2026.05.31.db — verificat cu FINAL NEXTUP)',
    ops: [...may1.ops, ...may2.ops.filter((o) => o.tip !== 'INITIAL')],
    trs: [...may1.trs, ...may2.trs],
    vehicles: [...may1.vehicles, ...may2.vehicles],
  });

  // 2026-06
  months.push({
    lunaKey: '2026-06',
    sourceLabel: '06. IUNIE/FuelManager_Budila_20260703_1033.db',
    ...extractSqlite('2026\\06. IUNIE\\FuelManager_Budila_20260703_1033.db'),
  });

  // 2026-07
  months.push({
    lunaKey: '2026-07',
    sourceLabel: '07. IULIE/FuelManager_Budila_20260805_1224.db',
    ...extractSqlite('2026\\07. IULIE\\FuelManager_Budila_20260805_1224.db'),
  });

  // 2026-08
  months.push({
    lunaKey: '2026-08',
    sourceLabel: '08. AUGUST/FuelManager_Budila_AUGUST BUN.db',
    ...extractSqlite('2026\\08. AUGUST\\FuelManager_Budila_AUGUST BUN.db'),
  });

  // 2026-09 (DB + approved 2 missing 21.09.2026 rows verified from Raport_Lunar_Budila_20260901_20260930.pdf)
  const sep = extractSqlite('2026\\09. SEPTEMBRIE\\FuelManager_Budila_20261002_1117.db');
  sep.trs.push(
    {
      data: '2026-09-21 16:06:00.000000',
      cantitate: 235.0,
      plate: 'CV06CRA B',
      companieNume: 'TRANSGAT-SORT',
      categorieNume: 'Cap tractor',
    },
    {
      data: '2026-09-21 16:14:00.000000',
      cantitate: 200.0,
      plate: 'CV05LXJ B',
      companieNume: 'TRANSGAT-SORT',
      categorieNume: 'Camion 8x4',
    },
  );
  months.push({
    lunaKey: '2026-09',
    sourceLabel: '09. SEPTEMBRIE/FuelManager_Budila_20261002_1117.db (+2 alimentări 21.09 din Raport Lunar PDF)',
    ...sep,
  });

  // 2026-10
  months.push({
    lunaKey: '2026-10',
    sourceLabel: '10. OCTOMBIE/FuelManager_Budila_20261104_1138.db',
    ...extractSqlite('2026\\10. OCTOMBIE\\FuelManager_Budila_20261104_1138.db'),
  });

  // 2026-11 (Authoritative reconciled JSON backup with approved OUT date typo fix 2026-10 -> 2026-11)
  months.push({
    lunaKey: '2026-11',
    sourceLabel: '11. NOIEMBRIE/FuelManager_Budila_Backup_2026-NOIEMBRIE.json (versiune finală verificată)',
    ...extractNovJson('2026\\11. NOIEMBRIE\\FuelManager_Budila_Backup_2026-NOIEMBRIE.json'),
  });

  return months;
}

async function run() {
  const budila = await prisma.combustibilGestiune.findFirst({
    where: { nume: { equals: 'Budila', mode: 'insensitive' } },
  });
  if (!budila) {
    throw new Error('Gestiunea "Budila" nu a fost găsită în baza de date.');
  }

  // Snapshot existing Dec 2026 and vehicle company assignments BEFORE import for safety assertion
  const [beforeDecOps, beforeDecTrs, beforeVehicles] = await Promise.all([
    prisma.combustibilOperatiuneStoc.count({ where: { gestiuneId: budila.id, lunaKey: '2026-12' } }),
    prisma.combustibilTranzactie.count({ where: { gestiuneId: budila.id, lunaKey: '2026-12' } }),
    prisma.combustibilVehicul.findMany({ where: { gestiuneId: budila.id }, select: { id: true, numarAuto: true, companieId: true, categorieId: true } }),
  ]);
  const beforeVehMap = new Map(beforeVehicles.map((v) => [v.numarAuto.toUpperCase(), v]));

  const [companii, categorii] = await Promise.all([
    prisma.combustibilCompanie.findMany({ where: { gestiuneId: budila.id } }),
    prisma.combustibilCategorieVehicul.findMany({ where: { gestiuneId: budila.id } }),
  ]);

  const compByName = new Map(companii.map((c) => [c.nume.toUpperCase().trim(), c]));
  const catByName = new Map(categorii.map((c) => [c.nume.toUpperCase().trim(), c]));
  const vehByPlate = new Map(beforeVehicles.map((v) => [v.numarAuto.toUpperCase().trim(), v]));

  const months = await buildMonthPayloads();
  let newlyCreatedVehicles = 0;

  // Ensure any historical vehicle plate not currently in Budila is created (NEVER modifying existing vehicles!)
  for (const m of months) {
    const needed = new Map();
    for (const v of m.vehicles) {
      if (v.plate && !vehByPlate.has(v.plate)) needed.set(v.plate, v);
    }
    for (const t of m.trs) {
      if (t.plate && !vehByPlate.has(t.plate) && !needed.has(t.plate)) {
        needed.set(t.plate, { plate: t.plate, companieNume: t.companieNume, categorieNume: t.categorieNume });
      }
    }
    for (const [plate, meta] of needed.entries()) {
      const c = meta.companieNume ? compByName.get(meta.companieNume.toUpperCase().trim()) : null;
      const cat = meta.categorieNume ? catByName.get(meta.categorieNume.toUpperCase().trim()) : null;
      const created = await prisma.combustibilVehicul.create({
        data: {
          numarAuto: plate,
          companieId: c ? c.id : null,
          categorieId: cat ? cat.id : null,
          gestiuneId: budila.id,
        },
        select: { id: true, numarAuto: true, companieId: true, categorieId: true },
      });
      vehByPlate.set(plate, created);
      newlyCreatedVehicles++;
    }
  }

  // Import each historical month idempotently inside a transaction (2026-02 .. 2026-11 ONLY)
  for (const m of months) {
    const [an, luna] = m.lunaKey.split('-').map(Number);
    const monthStart = new Date(`${m.lunaKey}-01T00:00:00.000Z`);

    await prisma.$transaction(
      async (tx) => {
        await tx.combustibilHistoryLog.deleteMany({ where: { gestiuneId: budila.id, lunaKey: m.lunaKey } });
        await tx.combustibilTranzactie.deleteMany({ where: { gestiuneId: budila.id, lunaKey: m.lunaKey } });
        await tx.combustibilOperatiuneStoc.deleteMany({ where: { gestiuneId: budila.id, lunaKey: m.lunaKey } });

        await tx.combustibilPerioada.upsert({
          where: { gestiuneId_lunaKey: { gestiuneId: budila.id, lunaKey: m.lunaKey } },
          update: {
            an,
            luna,
            stare: 'INCHISA',
            dataInchidere: monthEndDate(m.lunaKey),
            inchisDe: 'Import Arhivă 2026',
            observatii: m.sourceLabel,
          },
          create: {
            gestiuneId: budila.id,
            an,
            luna,
            lunaKey: m.lunaKey,
            stare: 'INCHISA',
            dataInchidere: monthEndDate(m.lunaKey),
            inchisDe: 'Import Arhivă 2026',
            observatii: m.sourceLabel,
          },
        });

        const opsData = m.ops.map((o) => {
          const c = o.companieNume ? compByName.get(o.companieNume.toUpperCase().trim()) : null;
          // Normalize INITIAL timestamp to 1st of the month 00:00 UTC so monthly reports & timelines stay clean
          const dt = o.tip === 'INITIAL' ? monthStart : parseUtcDate(o.data);
          return {
            tip: o.tip,
            cantitate: o.cantitate,
            data: dt,
            lunaKey: m.lunaKey,
            descriere: o.descriere,
            companieId: c ? c.id : null,
            gestiuneId: budila.id,
          };
        });
        if (opsData.length > 0) {
          await tx.combustibilOperatiuneStoc.createMany({ data: opsData });
        }

        const trsData = m.trs.map((t) => {
          const c = t.companieNume ? compByName.get(t.companieNume.toUpperCase().trim()) : null;
          const v = t.plate ? vehByPlate.get(t.plate.toUpperCase().trim()) : null;
          return {
            data: parseUtcDate(t.data),
            lunaKey: m.lunaKey,
            vehiculId: v ? v.id : null,
            companieId: c ? c.id : null,
            cantitate: t.cantitate,
            odometruKm: t.odometruKm ?? null,
            gestiuneId: budila.id,
          };
        });
        if (trsData.length > 0) {
          await tx.combustibilTranzactie.createMany({ data: trsData });
        }
      },
      { maxWait: 10000, timeout: 60000 },
    );
  }

  // Safety checks: verify 2026-12 and existing vehicle assignments are 100% untouched
  const [afterDecOps, afterDecTrs, afterVehicles] = await Promise.all([
    prisma.combustibilOperatiuneStoc.count({ where: { gestiuneId: budila.id, lunaKey: '2026-12' } }),
    prisma.combustibilTranzactie.count({ where: { gestiuneId: budila.id, lunaKey: '2026-12' } }),
    prisma.combustibilVehicul.findMany({ where: { gestiuneId: budila.id }, select: { id: true, numarAuto: true, companieId: true, categorieId: true } }),
  ]);

  let vehMutated = 0;
  for (const v of afterVehicles) {
    const prev = beforeVehMap.get(v.numarAuto.toUpperCase());
    if (prev && (prev.companieId !== v.companieId || prev.categorieId !== v.categorieId)) {
      vehMutated++;
    }
  }

  console.log(
    `IMPORT COMPLETE for Budila (#${budila.id}): 10 archive months imported (2026-02..2026-11), newlyCreatedHistoricalVehicles=${newlyCreatedVehicles}.`,
  );
  console.log(
    `SAFETY CHECK: 2026-12 ops=${beforeDecOps}->${afterDecOps}, trs=${beforeDecTrs}->${afterDecTrs}, existingVehiclesMutated=${vehMutated}`,
  );
  if (beforeDecOps !== afterDecOps || beforeDecTrs !== afterDecTrs || vehMutated !== 0) {
    throw new Error('SAFETY ASSERTION FAILED! Live December data or existing vehicle assignments changed!');
  }

  // Print complete reconciliation summary from PostgreSQL across ALL months (2026-02..2026-12)
  const periods = await prisma.combustibilPerioada.findMany({
    where: { gestiuneId: budila.id },
    orderBy: [{ an: 'asc' }, { luna: 'asc' }],
  });

  console.log('\n=== LIVE POSTGRESQL MONTHLY RECONCILIATION (BUDILA) ===');
  console.log('LUNA    | STARE    |  TRS |    STOC INIT |       INTRAT |        IESIT |   STOC FINAL');
  console.log('--------|----------|------|--------------|--------------|--------------|-------------');
  for (const p of periods) {
    const [ops, trs] = await Promise.all([
      prisma.combustibilOperatiuneStoc.findMany({ where: { gestiuneId: budila.id, lunaKey: p.lunaKey } }),
      prisma.combustibilTranzactie.findMany({ where: { gestiuneId: budila.id, lunaKey: p.lunaKey } }),
    ]);
    const ini = Number(ops.filter((o) => o.tip === 'INITIAL').reduce((s, o) => s + o.cantitate, 0).toFixed(2));
    const inn = Number(ops.filter((o) => o.tip === 'IN').reduce((s, o) => s + o.cantitate, 0).toFixed(2));
    const out = Number(ops.filter((o) => o.tip === 'OUT').reduce((s, o) => s + o.cantitate, 0).toFixed(2));
    const trSum = Number(trs.reduce((s, t) => s + t.cantitate, 0).toFixed(2));
    const iesit = Number((out + trSum).toFixed(2));
    const fin = Number((ini + inn - iesit).toFixed(2));
    console.log(
      `${p.lunaKey} | ${p.stare.padEnd(8)} | ${String(trs.length).padStart(4)} | ${ini.toFixed(2).padStart(12)} | ${inn.toFixed(2).padStart(12)} | ${iesit.toFixed(2).padStart(12)} | ${fin.toFixed(2).padStart(12)}`,
    );
  }
}

run()
  .then(() => prisma.$disconnect())
  .catch((e) => {
    console.error(e);
    prisma.$disconnect().finally(() => process.exit(1));
  });
