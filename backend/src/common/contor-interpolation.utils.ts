import {
  isDualMthVehicle,
  isMthTipMasurare,
  recalculateVehicleNormBaselineFromHistory,
  syncFluidCompletariForComanda,
} from './fluid.utils';

export type SursaContor = 'MANUAL' | 'ULTIMUL_CUNOSCUT' | 'INTERPOLAT' | 'NESPECIFICAT';
export type TipContorNorm = 'KM' | 'MTH';

export interface CounterAnchor {
  date: Date | string;
  value: number;
  isPeriodStart?: boolean;
}

export interface CounterEstimateResult {
  valoare: number;
  sursaContor: SursaContor;
  detalii: string | null;
  prevAnchor?: { dateRo: string; value: number };
  nextAnchor?: { dateRo: string; value: number };
}

export interface RecalculateVehicleSummary {
  updatedComenzi: number;
  updatedCompletari: number;
  updatedPermutari: number;
  updatedAnvelope: number;
  updatedSarcini: number;
  updatedReguli: number;
}

const bucharestDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Bucharest',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function isEstimatedCounterSource(sursa?: string | null): boolean {
  return sursa === 'ULTIMUL_CUNOSCUT' || sursa === 'INTERPOLAT';
}

export function normalizeTipContor(tip?: string | null): TipContorNorm {
  return isMthTipMasurare(tip) ? 'MTH' : 'KM';
}

export function roundCounterValue(value: number, tipContor: TipContorNorm): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return tipContor === 'MTH' ? Math.round(value * 10) / 10 : Math.round(value);
}

export function formatCounterDisplay(value: number, tipContor: TipContorNorm): string {
  const rounded = roundCounterValue(value, tipContor);
  if (tipContor === 'MTH') {
    const hasDecimal = Math.abs(rounded - Math.round(rounded)) > 1e-6;
    return rounded.toLocaleString('ro-RO', {
      minimumFractionDigits: hasDecimal ? 1 : 0,
      maximumFractionDigits: 1,
    });
  }
  return Math.round(rounded).toLocaleString('ro-RO');
}

export function toBucharestDayKey(raw: Date | string | null | undefined): string | null {
  if (!raw) return null;
  if (typeof raw === 'string') {
    const ymd = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw.trim());
    if (ymd) return `${ymd[1]}-${ymd[2]}-${ymd[3]}`;
  }
  const d = raw instanceof Date ? raw : new Date(raw);
  if (Number.isNaN(d.getTime())) return null;
  return bucharestDateFormatter.format(d);
}

export function dayKeyToUtcMs(dayKey: string): number {
  const [y, m, d] = dayKey.split('-').map((n) => parseInt(n, 10));
  return Date.UTC(y, m - 1, d);
}

export function dayKeyToRoDate(dayKey: string): string {
  const [y, m, d] = dayKey.split('-');
  return `${d}.${m}.${y}`;
}

interface NormalizedAnchor {
  dayKey: string;
  dayMs: number;
  tsMs: number;
  value: number;
  isPeriodStart: boolean;
}

/**
 * Calculează estimarea / interpolarea liniară proporțională cu timpul pentru o dată de referință,
 * folosind exclusiv puncte-ancoră autentice (IstoricContorVehicul + PerioadaFunctionareMth).
 *
 * Reguli:
 * - KM: rotunjit la întreg (Math.round).
 * - MTH: rotunjit la 1 zecimală (Math.round(v * 10) / 10).
 * - Fără punct precedent (`prev`): întoarce 0 (`NESPECIFICAT`) — nu extrapolează înapoi.
 * - Dacă `next.value < prev.value` (schimb bord / reset contor): NU interpolează înapoi, rămâne `prev` (`ULTIMUL_CUNOSCUT`).
 * - Dacă există `prev` și `next` cu `next.dayMs > prev.dayMs` și `next.value >= prev.value` și `refDayMs > prev.dayMs`:
 *   interpolare liniară -> `INTERPOLAT`.
 * - Dacă există doar `prev` (sau `refDayMs === prev.dayMs`): `prev` -> `ULTIMUL_CUNOSCUT`.
 */
export function calculateCounterEstimate(
  anchors: CounterAnchor[],
  refDate: Date | string | null | undefined,
  tipContor: TipContorNorm,
): CounterEstimateResult {
  const refDayKey = toBucharestDayKey(refDate);
  if (!refDayKey) {
    return { valoare: 0, sursaContor: 'NESPECIFICAT', detalii: null };
  }
  const refDayMs = dayKeyToUtcMs(refDayKey);
  const unitLabel = tipContor === 'MTH' ? 'mTH' : 'KM';

  const normalized: NormalizedAnchor[] = [];
  for (const a of anchors) {
    const val = Number(a.value);
    if (!Number.isFinite(val) || val <= 0) continue;
    const dayKey = toBucharestDayKey(a.date);
    if (!dayKey) continue;
    const dObj = a.date instanceof Date ? a.date : new Date(a.date);
    normalized.push({
      dayKey,
      dayMs: dayKeyToUtcMs(dayKey),
      tsMs: Number.isNaN(dObj.getTime()) ? dayKeyToUtcMs(dayKey) : dObj.getTime(),
      value: val,
      isPeriodStart: Boolean(a.isPeriodStart),
    });
  }

  if (normalized.length === 0) {
    return { valoare: 0, sursaContor: 'NESPECIFICAT', detalii: null };
  }

  // 1. Căutăm `prev`: cel mai recent punct autentic cu dayMs <= refDayMs
  let prev: NormalizedAnchor | null = null;
  for (const a of normalized) {
    if (a.dayMs > refDayMs) continue;
    if (!prev) {
      prev = a;
      continue;
    }
    if (a.dayMs > prev.dayMs) {
      prev = a;
    } else if (a.dayMs === prev.dayMs) {
      // Pe aceeași zi: sfârșit de perioadă / timestamp mai târziu / valoare mai mare
      if (prev.isPeriodStart && !a.isPeriodStart) {
        prev = a;
      } else if (prev.isPeriodStart === a.isPeriodStart) {
        if (a.tsMs > prev.tsMs || (a.tsMs === prev.tsMs && a.value > prev.value)) {
          prev = a;
        }
      }
    }
  }

  // Fără punct precedent -> NU extrapolăm înapoi
  if (!prev) {
    return { valoare: 0, sursaContor: 'NESPECIFICAT', detalii: null };
  }

  // 2. Căutăm `next`: cel mai devreme punct autentic cu dayMs > refDayMs
  let next: NormalizedAnchor | null = null;
  for (const a of normalized) {
    if (a.dayMs <= refDayMs) continue;
    if (!next) {
      next = a;
      continue;
    }
    if (a.dayMs < next.dayMs) {
      next = a;
    } else if (a.dayMs === next.dayMs) {
      // Pe aceeași zi: început de perioadă / timestamp mai devreme / valoare mai mică
      if (!next.isPeriodStart && a.isPeriodStart) {
        next = a;
      } else if (next.isPeriodStart === a.isPeriodStart) {
        if (a.tsMs < next.tsMs || (a.tsMs === next.tsMs && a.value < next.value)) {
          next = a;
        }
      }
    }
  }

  const prevDateRo = dayKeyToRoDate(prev.dayKey);
  const prevRounded = roundCounterValue(prev.value, tipContor);

  // Caz 3: Nu există încă măsurătoare ulterioară SAU data de referință este exact în ziua ancorei `prev`
  if (!next || refDayMs === prev.dayMs) {
    return {
      valoare: prevRounded,
      sursaContor: 'ULTIMUL_CUNOSCUT',
      detalii: `Estimat temporar (ultimul contor: ${formatCounterDisplay(prevRounded, tipContor)} ${unitLabel} din ${prevDateRo})`,
      prevAnchor: { dateRo: prevDateRo, value: prevRounded },
    };
  }

  const nextDateRo = dayKeyToRoDate(next.dayKey);
  const nextRounded = roundCounterValue(next.value, tipContor);

  // Caz 2: Protecție la scădere contor (schimb bord / reset manual) -> nu interpolăm înapoi
  if (next.value < prev.value) {
    return {
      valoare: prevRounded,
      sursaContor: 'ULTIMUL_CUNOSCUT',
      detalii: `Estimat temporar (ultimul contor: ${formatCounterDisplay(prevRounded, tipContor)} ${unitLabel} din ${prevDateRo}; neinterpolat din cauza resetării contorului)`,
      prevAnchor: { dateRo: prevDateRo, value: prevRounded },
      nextAnchor: { dateRo: nextDateRo, value: nextRounded },
    };
  }

  // Caz 1: Interpolare liniară proporțională cu timpul între `prev` și `next`
  const spanMs = next.dayMs - prev.dayMs;
  if (spanMs <= 0) {
    return {
      valoare: prevRounded,
      sursaContor: 'ULTIMUL_CUNOSCUT',
      detalii: `Estimat temporar (ultimul contor: ${formatCounterDisplay(prevRounded, tipContor)} ${unitLabel} din ${prevDateRo})`,
      prevAnchor: { dateRo: prevDateRo, value: prevRounded },
    };
  }

  const ratio = (refDayMs - prev.dayMs) / spanMs;
  const interpolated = roundCounterValue(prev.value + ratio * (next.value - prev.value), tipContor);

  return {
    valoare: interpolated,
    sursaContor: 'INTERPOLAT',
    detalii: `Calculat automat prin interpolare: ${formatCounterDisplay(interpolated, tipContor)} ${unitLabel} (între ${formatCounterDisplay(prev.value, tipContor)} din ${prevDateRo} și ${formatCounterDisplay(next.value, tipContor)} din ${nextDateRo})`,
    prevAnchor: { dateRo: prevDateRo, value: prevRounded },
    nextAnchor: { dateRo: nextDateRo, value: nextRounded },
  };
}

/**
 * Colectează toate punctele-ancoră autentice (IstoricContorVehicul + PerioadaFunctionareMth)
 * pentru un vehicul și un tip de contor (`KM` sau `MTH`), cu suport complet pentru vehicule duale (KM + mTH).
 */
export async function collectAuthenticCounterAnchors(
  db: any,
  vehicul: {
    id: string;
    tipMasurare?: string | null;
    valoareContorCurent?: number | null;
    dataInregistrareContor?: Date | string | null;
    oreFunctionareCurent?: number | null;
    dataInregistrareMth?: Date | string | null;
  },
  tipContor: TipContorNorm,
): Promise<CounterAnchor[]> {
  const vehIsMth = isMthTipMasurare(vehicul.tipMasurare);
  const anchors: CounterAnchor[] = [];

  const histRows = await db.istoricContorVehicul.findMany({
    where: {
      vehiculId: vehicul.id,
      valoareContor: { gt: 0 },
    },
    select: {
      tipContor: true,
      valoareContor: true,
      dataInregistrare: true,
    },
  });

  for (const r of histRows) {
    const val = Number(r.valoareContor || 0);
    if (!Number.isFinite(val) || val <= 0 || !r.dataInregistrare) continue;
    const rowTip = String(r.tipContor || 'KM').trim().toUpperCase();

    if (vehIsMth && tipContor === 'MTH') {
      // Pe utilaje pur mTH, includem toate înregistrările autentice (inclusiv cele istorice salvate fără tipContor explicit)
      anchors.push({ date: r.dataInregistrare, value: val });
    } else if (!vehIsMth && tipContor === 'KM') {
      // Pe vehicule KM (inclusiv duale), excludem explicit intrările mTH
      if (rowTip !== 'MTH') {
        anchors.push({ date: r.dataInregistrare, value: val });
      }
    } else if (tipContor === 'MTH') {
      // Contor secundar mTH pe vehicule duale (ex: CAP_TRACTOR)
      if (rowTip === 'MTH') {
        anchors.push({ date: r.dataInregistrare, value: val });
      }
    }
  }

  if (tipContor === 'MTH') {
    const perioade = await db.perioadaFunctionareMth.findMany({
      where: { vehiculId: vehicul.id },
      select: {
        dataStart: true,
        dataEnd: true,
        indexContorStart: true,
        indexContorEnd: true,
      },
    });
    for (const p of perioade) {
      const sVal = Number(p.indexContorStart || 0);
      const eVal = Number(p.indexContorEnd || 0);
      if (sVal > 0 && p.dataStart) {
        anchors.push({ date: p.dataStart, value: sVal, isPeriodStart: true });
      }
      if (eVal > 0 && p.dataEnd) {
        anchors.push({ date: p.dataEnd, value: eVal, isPeriodStart: false });
      }
    }
  }

  // Fallback unic: dacă nu există încă nicio intrare în istoric / perioade, folosim contorul curent al vehiculului
  // (Vehicul.valoareContorCurent / oreFunctionareCurent nu este niciodată suprascris de estimări, deci zero feedback loop)
  if (anchors.length === 0) {
    if ((vehIsMth && tipContor === 'MTH') || (!vehIsMth && tipContor === 'KM')) {
      const curVal = Number(vehicul.valoareContorCurent || 0);
      if (curVal > 0 && vehicul.dataInregistrareContor) {
        anchors.push({ date: vehicul.dataInregistrareContor, value: curVal });
      }
    } else if (!vehIsMth && tipContor === 'MTH') {
      const curMth = Number(vehicul.oreFunctionareCurent || 0);
      if (curMth > 0 && vehicul.dataInregistrareMth) {
        anchors.push({ date: vehicul.dataInregistrareMth, value: curMth });
      }
    }
  }

  return anchors;
}

/**
 * Rezolvă valoarea estimată/interpolată a contorului unui vehicul la o dată de referință dată.
 */
export async function resolveCounterForVehicleAtDate(
  db: any,
  vehiculId: string,
  refDate: Date | string | null | undefined,
  explicitTipContor?: TipContorNorm,
): Promise<CounterEstimateResult & { tipContor: TipContorNorm }> {
  const vehicul = await db.vehicul.findUnique({
    where: { id: vehiculId },
    select: {
      id: true,
      tipMasurare: true,
      valoareContorCurent: true,
      dataInregistrareContor: true,
      oreFunctionareCurent: true,
      dataInregistrareMth: true,
    },
  });
  if (!vehicul) {
    return {
      valoare: 0,
      sursaContor: 'NESPECIFICAT',
      detalii: null,
      tipContor: explicitTipContor || 'KM',
    };
  }
  const tipContor: TipContorNorm = explicitTipContor || normalizeTipContor(vehicul.tipMasurare);
  const anchors = await collectAuthenticCounterAnchors(db, vehicul, tipContor);
  const res = calculateCounterEstimate(anchors, refDate, tipContor);
  return { ...res, tipContor };
}

const UNMOUNT_DEST_RE = /STOC|CASAT|DE[ȘS]EU|RE[ȘS]AP/i;
const MOUNT_SRC_RE = /STOC|ACHIZI[ȚT]IE|DEPOZIT|NEMONTAT/i;

/**
 * Recalculează `kilometrajMontare` / `oreMontare` (doar dacă nu este MANUAL), `sursaContorMontare`
 * și `rulajTotalKm` pe baza istoricului cronologic de permutări al anvelopei.
 */
export async function recalculateTireMileageFromHistory(
  db: any,
  anvelopaId: string,
): Promise<boolean> {
  const anvelopa = await db.anvelopa.findUnique({
    where: { id: anvelopaId },
    include: {
      vehicul: { select: { id: true, tipMasurare: true } },
      istoricPermutari: {
        include: {
          vehicul: { select: { id: true, tipMasurare: true } },
        },
        orderBy: [{ dataPermutare: 'asc' }, { id: 'asc' }],
      },
    },
  });

  if (!anvelopa || !anvelopa.istoricPermutari || anvelopa.istoricPermutari.length === 0) {
    return false;
  }

  let activeMount: {
    vehiculId: string;
    counter: number;
    sursa: SursaContor;
    detalii: string | null;
    isMth: boolean;
  } | null = null;
  let completedMileage = 0;
  let hasClosedSegment = false;

  for (const p of anvelopa.istoricPermutari) {
    const pIsMth = isMthTipMasurare(p.vehicul?.tipMasurare);
    const pTip: TipContorNorm = pIsMth ? 'MTH' : 'KM';
    const pVal = Number(p.valoareContor || 0);
    const pSursa = (p.sursaContor as SursaContor) || 'NESPECIFICAT';
    const pDetalii = p.sursaContorDetalii || null;
    const isUnmount = UNMOUNT_DEST_RE.test(String(p.pozitieDestCod || ''));
    const isMountFromStock = MOUNT_SRC_RE.test(String(p.pozitieSursaCod || ''));

    if (isUnmount) {
      if (activeMount && activeMount.vehiculId === p.vehiculId) {
        hasClosedSegment = true;
        if (activeMount.counter > 0 && pVal > activeMount.counter) {
          completedMileage += roundCounterValue(pVal - activeMount.counter, pTip);
        }
      }
      activeMount = null;
    } else if (isMountFromStock) {
      activeMount = {
        vehiculId: p.vehiculId,
        counter: pVal,
        sursa: pSursa,
        detalii: pDetalii,
        isMth: pIsMth,
      };
    } else {
      // Permutare / rotire între poziții pe axă
      if (activeMount && activeMount.vehiculId === p.vehiculId) {
        hasClosedSegment = true;
        if (activeMount.counter > 0 && pVal > activeMount.counter) {
          completedMileage += roundCounterValue(pVal - activeMount.counter, pTip);
        }
      }
      activeMount = {
        vehiculId: p.vehiculId,
        counter: pVal,
        sursa: pSursa,
        detalii: pDetalii,
        isMth: pIsMth,
      };
    }
  }

  const updateData: Record<string, any> = {};

  // Actualizăm punctul de montaj activ DOAR dacă anvelopa este montată pe acel vehicul și montajul nu este MANUAL
  if (
    anvelopa.stare === 'MONTATA' &&
    activeMount &&
    anvelopa.vehiculId === activeMount.vehiculId &&
    anvelopa.sursaContorMontare !== 'MANUAL'
  ) {
    const targetKm = activeMount.isMth ? 0 : activeMount.counter;
    const targetOre = activeMount.isMth ? activeMount.counter : 0;
    if (
      Number(anvelopa.kilometrajMontare || 0) !== targetKm ||
      Number(anvelopa.oreMontare || 0) !== targetOre ||
      anvelopa.sursaContorMontare !== activeMount.sursa ||
      (anvelopa.sursaContorMontareDetalii || null) !== activeMount.detalii
    ) {
      updateData.kilometrajMontare = targetKm;
      updateData.oreMontare = targetOre;
      updateData.sursaContorMontare = activeMount.sursa;
      updateData.sursaContorMontareDetalii = activeMount.detalii;
    }
  }

  if (hasClosedSegment) {
    const roundedTotal = Math.round(completedMileage);
    if (Math.round(Number(anvelopa.rulajTotalKm || 0)) !== roundedTotal) {
      updateData.rulajTotalKm = roundedTotal;
    }
  }

  if (Object.keys(updateData).length === 0) {
    return false;
  }

  await db.anvelopa.update({
    where: { id: anvelopaId },
    data: updateData,
  });
  return true;
}

/**
 * Motorul central de recalculare a contoarelor estimate/interpolate pentru un vehicul.
 * Se apelează automat la orice creare / modificare / ștergere de punct autentic KM sau mTH,
 * precum și la modificarea/finalizarea Devizelor sau operațiunilor de anvelope.
 *
 * NU suprascrie niciodată înregistrările `MANUAL` și NU scrie niciodată valori estimate în
 * `IstoricContorVehicul` sau `Vehicul.valoareContorCurent` / `oreFunctionareCurent`.
 */
export async function recalculateInterpolatedCountersForVehicle(
  db: any,
  vehiculId: string,
  filterTipContor?: TipContorNorm,
): Promise<RecalculateVehicleSummary> {
  const summary: RecalculateVehicleSummary = {
    updatedComenzi: 0,
    updatedCompletari: 0,
    updatedPermutari: 0,
    updatedAnvelope: 0,
    updatedSarcini: 0,
    updatedReguli: 0,
  };

  if (!vehiculId) return summary;

  const vehicul = await db.vehicul.findUnique({
    where: { id: vehiculId },
    select: {
      id: true,
      tipMasurare: true,
      categorieEnum: true,
      areContorDualMth: true,
      valoareContorCurent: true,
      dataInregistrareContor: true,
      oreFunctionareCurent: true,
      dataInregistrareMth: true,
    },
  });
  if (!vehicul) return summary;

  const primaryTip: TipContorNorm = normalizeTipContor(vehicul.tipMasurare);
  const dualMth = isDualMthVehicle(vehicul);

  // Încărcăm ancorele o singură dată pe tip de contor necesar
  const anchorsCache = new Map<TipContorNorm, CounterAnchor[]>();
  const getAnchors = async (tip: TipContorNorm): Promise<CounterAnchor[]> => {
    if (!anchorsCache.has(tip)) {
      anchorsCache.set(tip, await collectAuthenticCounterAnchors(db, vehicul, tip));
    }
    return anchorsCache.get(tip)!;
  };

  const shouldRecalcPrimary = !filterTipContor || filterTipContor === primaryTip;

  // 1. Recalculare ComandaLucru (doar non-MANUAL, non-ANULAT)
  const updatedFinalizedComenzi: Array<{
    id: string;
    numarComanda: string;
    valoareContorLaExecutie: number;
    dataFinalizare: Date | null;
    dataDeschidere: Date;
  }> = [];

  if (shouldRecalcPrimary) {
    const primaryAnchors = await getAnchors(primaryTip);
    const comenzi = await db.comandaLucru.findMany({
      where: {
        vehiculId,
        stare: { not: 'ANULAT' },
        sursaContor: { not: 'MANUAL' },
      },
      select: {
        id: true,
        numarComanda: true,
        stare: true,
        dataDeschidere: true,
        dataFinalizare: true,
        createdAt: true,
        valoareContorLaExecutie: true,
        sursaContor: true,
        sursaContorDetalii: true,
      },
    });

    for (const cl of comenzi) {
      // Referință obligatorie: dataFinalizare (sau dataDeschidere cât timp nu e finalizat)
      const refDate = cl.dataFinalizare || cl.dataDeschidere || cl.createdAt;
      const est = calculateCounterEstimate(primaryAnchors, refDate, primaryTip);

      const changed =
        est.valoare !== Number(cl.valoareContorLaExecutie || 0) ||
        est.sursaContor !== cl.sursaContor ||
        (est.detalii || null) !== (cl.sursaContorDetalii || null);

      if (changed) {
        await db.comandaLucru.update({
          where: { id: cl.id },
          data: {
            valoareContorLaExecutie: est.valoare,
            sursaContor: est.sursaContor,
            sursaContorDetalii: est.detalii,
          },
        });
        summary.updatedComenzi++;
        if (cl.stare === 'FINALIZAT') {
          updatedFinalizedComenzi.push({
            id: cl.id,
            numarComanda: cl.numarComanda,
            valoareContorLaExecutie: est.valoare,
            dataFinalizare: cl.dataFinalizare,
            dataDeschidere: cl.dataDeschidere,
          });
        }
      }
    }
  }

  // 2. Propagare în cascadă din ComandaLucru finalizate actualizate -> CompletareLichid + SarcinaMentenanta + ExecutieRegulaVehicul
  const syncedComandaIds = new Set<string>();
  const touchedSarcinaIds = new Set<string>();

  for (const cl of updatedFinalizedComenzi) {
    syncedComandaIds.add(cl.id);
    await syncFluidCompletariForComanda(db, cl.id);

    // 2a. SarcinaMentenanta legate de elementele comenzii
    const linkedElems = await db.elementComandaLucru.findMany({
      where: {
        comandaLucruId: cl.id,
        sarcinaMentenantaId: { not: null },
      },
      select: { sarcinaMentenantaId: true },
    });
    for (const el of linkedElems) {
      if (el.sarcinaMentenantaId) touchedSarcinaIds.add(el.sarcinaMentenantaId);
    }

    // 2b. ExecutieRegulaVehicul resetate de această comandă
    if (cl.valoareContorLaExecutie > 0) {
      const execRows = await db.executieRegulaVehicul.findMany({
        where: {
          vehiculId,
          observatii: { contains: cl.numarComanda },
        },
        include: { regulaAlerta: true },
      });
      for (const ex of execRows) {
        const regTrigger = String(ex.regulaAlerta?.tipTrigger || '').toUpperCase();
        let targetVal = cl.valoareContorLaExecutie;
        if (regTrigger === 'MTH' && dualMth && primaryTip === 'KM') {
          const mthAnchors = await getAnchors('MTH');
          const mthEst = calculateCounterEstimate(
            mthAnchors,
            cl.dataFinalizare || cl.dataDeschidere,
            'MTH',
          );
          if (mthEst.valoare > 0) targetVal = mthEst.valoare;
        }
        if (Number(ex.ultimulSchimbContor || 0) !== targetVal) {
          await db.executieRegulaVehicul.update({
            where: { id: ex.id },
            data: { ultimulSchimbContor: targetVal },
          });
          summary.updatedReguli++;
        }
      }
    }
  }

  // Recalculăm `ultimulRulajExecutie` pe fiecare SarcinaMentenanta atinsă din cea mai recentă comandă finalizată
  for (const sarcinaId of touchedSarcinaIds) {
    const latestElem = await db.elementComandaLucru.findFirst({
      where: {
        sarcinaMentenantaId: sarcinaId,
        comandaLucru: {
          vehiculId,
          stare: 'FINALIZAT',
          valoareContorLaExecutie: { gt: 0 },
        },
      },
      include: {
        comandaLucru: { select: { valoareContorLaExecutie: true, dataFinalizare: true, dataDeschidere: true } },
        sarcinaMentenanta: { include: { sarciniSubordonate: true } },
      },
      orderBy: [
        { comandaLucru: { dataFinalizare: 'desc' } },
        { comandaLucru: { dataDeschidere: 'desc' } },
      ],
    });
    if (latestElem?.comandaLucru && latestElem.sarcinaMentenanta) {
      const nextVal = Number(latestElem.comandaLucru.valoareContorLaExecutie || 0);
      if (nextVal > 0) {
        await db.sarcinaMentenanta.update({
          where: { id: sarcinaId },
          data: { ultimulRulajExecutie: nextVal },
        });
        summary.updatedSarcini++;
        if (
          latestElem.sarcinaMentenanta.tipSarcina === 'SCHIMB_PIESA' &&
          latestElem.sarcinaMentenanta.sarciniSubordonate?.length > 0
        ) {
          for (const sub of latestElem.sarcinaMentenanta.sarciniSubordonate) {
            await db.sarcinaMentenanta.update({
              where: { id: sub.id },
              data: { ultimulRulajExecutie: nextVal },
            });
            summary.updatedSarcini++;
          }
        }
      }
    }
  }

  // 2c. Dacă vehiculul este dual-MTH și s-au actualizat ancorele MTH, verificăm și ExecutieRegulaVehicul cu tipTrigger = MTH
  if (dualMth && (!filterTipContor || filterTipContor === 'MTH')) {
    const mthAnchors = await getAnchors('MTH');
    const mthExecRows = await db.executieRegulaVehicul.findMany({
      where: {
        vehiculId,
        observatii: { contains: 'Comandă de Lucru ' },
        regulaAlerta: { tipTrigger: 'MTH' },
      },
    });
    for (const ex of mthExecRows) {
      const m = String(ex.observatii || '').match(/Comandă de Lucru\s+(CL-\d+)/i);
      if (!m) continue;
      const cl = await db.comandaLucru.findFirst({
        where: { vehiculId, numarComanda: m[1], stare: 'FINALIZAT' },
        select: { dataFinalizare: true, dataDeschidere: true },
      });
      if (!cl) continue;
      const est = calculateCounterEstimate(mthAnchors, cl.dataFinalizare || cl.dataDeschidere, 'MTH');
      if (est.valoare > 0 && Number(ex.ultimulSchimbContor || 0) !== est.valoare) {
        await db.executieRegulaVehicul.update({
          where: { id: ex.id },
          data: { ultimulSchimbContor: est.valoare },
        });
        summary.updatedReguli++;
      }
    }
  }

  // 3. Recalculare CompletareLichid (non-MANUAL — atât independente cât și cele mTH pe vehicule duale)
  const completari = await db.completareLichid.findMany({
    where: {
      vehiculId,
      sursaContor: { not: 'MANUAL' },
    },
    select: {
      id: true,
      tipLichid: true,
      tipOperatiune: true,
      valoareContor: true,
      unitateContor: true,
      sursaContor: true,
      sursaContorDetalii: true,
      dataCompletare: true,
      comandaLucruId: true,
    },
  });

  const touchedFluidTips = new Set<string>();
  for (const row of completari) {
    if (row.comandaLucruId && syncedComandaIds.has(row.comandaLucruId)) {
      // Deja sincronizat mai sus din ComandaLucru
      continue;
    }
    const rowTip: TipContorNorm = row.unitateContor
      ? normalizeTipContor(row.unitateContor)
      : primaryTip;
    if (filterTipContor && filterTipContor !== rowTip) continue;

    const anchors = await getAnchors(rowTip);
    const est = calculateCounterEstimate(anchors, row.dataCompletare, rowTip);
    const changed =
      est.valoare !== Number(row.valoareContor || 0) ||
      est.sursaContor !== row.sursaContor ||
      (est.detalii || null) !== (row.sursaContorDetalii || null);

    if (changed) {
      await db.completareLichid.update({
        where: { id: row.id },
        data: {
          valoareContor: est.valoare,
          sursaContor: est.sursaContor,
          sursaContorDetalii: est.detalii,
        },
      });
      summary.updatedCompletari++;
      if (String(row.tipOperatiune || '').toUpperCase().includes('SCHIMB')) {
        touchedFluidTips.add(row.tipLichid);
      }
    }
  }

  for (const tipLichid of touchedFluidTips) {
    await recalculateVehicleNormBaselineFromHistory(db, vehiculId, tipLichid);
  }

  // 4. Recalculare IstoricPermutareAnvelopa (non-MANUAL) + cascadă pe Anvelopa (`kilometrajMontare`/`oreMontare` & `rulajTotalKm`)
  if (shouldRecalcPrimary) {
    const primaryAnchors = await getAnchors(primaryTip);
    const permutari = await db.istoricPermutareAnvelopa.findMany({
      where: {
        vehiculId,
        sursaContor: { not: 'MANUAL' },
      },
      select: {
        id: true,
        anvelopaId: true,
        valoareContor: true,
        sursaContor: true,
        sursaContorDetalii: true,
        dataPermutare: true,
      },
    });

    const affectedTireIds = new Set<string>();
    for (const perm of permutari) {
      const est = calculateCounterEstimate(primaryAnchors, perm.dataPermutare, primaryTip);
      const changed =
        est.valoare !== Number(perm.valoareContor || 0) ||
        est.sursaContor !== perm.sursaContor ||
        (est.detalii || null) !== (perm.sursaContorDetalii || null);

      if (changed) {
        await db.istoricPermutareAnvelopa.update({
          where: { id: perm.id },
          data: {
            valoareContor: est.valoare,
            sursaContor: est.sursaContor,
            sursaContorDetalii: est.detalii,
          },
        });
        summary.updatedPermutari++;
        affectedTireIds.add(perm.anvelopaId);
      }
    }

    // Includem și anvelopele montate curent pe acest vehicul cu sursaContorMontare non-MANUAL
    const mountedNonManual = await db.anvelopa.findMany({
      where: {
        vehiculId,
        stare: 'MONTATA',
        sursaContorMontare: { not: 'MANUAL' },
      },
      select: { id: true },
    });
    for (const t of mountedNonManual) {
      affectedTireIds.add(t.id);
    }

    for (const tireId of affectedTireIds) {
      const updated = await recalculateTireMileageFromHistory(db, tireId);
      if (updated) summary.updatedAnvelope++;
    }
  }

  return summary;
}
