import { API_BASE_URL } from './api';

export interface LightVehicleSearchItem {
  id: string;
  numarIntern: string;
  numarInmatriculare: string;
  marca: string;
  model: string;
  categorieEnum?: string;
  tipMasurare?: string;
  valoareContorCurent?: number;
  oreFunctionareCurent?: number;
  stare?: string;
}

const VEHICLE_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
let cachedVehicles: LightVehicleSearchItem[] | null = null;
let cachedAt = 0;
let inFlightVehicles: Promise<LightVehicleSearchItem[]> | null = null;

/**
 * Fetches lightweight vehicle metadata (`GET /vehicule?light=true`) on-demand
 * and caches it in memory for 10 minutes to minimize origin transfer.
 */
export async function fetchLightVehiclesCached(force = false): Promise<LightVehicleSearchItem[]> {
  const now = Date.now();
  if (!force && cachedVehicles && now - cachedAt < VEHICLE_CACHE_TTL_MS) {
    return cachedVehicles;
  }
  if (inFlightVehicles) {
    return inFlightVehicles;
  }

  inFlightVehicles = (async () => {
    try {
      const res = await fetch(`${API_BASE_URL}/vehicule?light=true`);
      if (!res.ok) return cachedVehicles || [];
      const data = await res.json();
      const list: LightVehicleSearchItem[] = Array.isArray(data) ? data : data?.data || [];
      cachedVehicles = list;
      cachedAt = Date.now();
      return list;
    } catch {
      return cachedVehicles || [];
    } finally {
      inFlightVehicles = null;
    }
  })();

  return inFlightVehicles;
}

export function isSyncRunningStatus(status: any): boolean {
  return Boolean(status?.inProgress || status?.isRunning);
}
