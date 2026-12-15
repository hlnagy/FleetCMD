"use client";

import React, { Suspense, useState, useEffect, useCallback, useMemo } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  Fuel, LayoutDashboard, Layers, Truck, BarChart3, UploadCloud,
  FileText, Settings, RefreshCw, MapPin, AlertTriangle, Calendar,
  Lock, ArrowLeft, Unlock, CheckCircle2,
} from 'lucide-react';
import { useAuth } from '@/lib/AuthContext';
import CombustibilDashboardTab from '@/components/combustibil/CombustibilDashboardTab';
import CombustibilStocTab from '@/components/combustibil/CombustibilStocTab';
import CombustibilParcAutoTab from '@/components/combustibil/CombustibilParcAutoTab';
import CombustibilAnalizaTab from '@/components/combustibil/CombustibilAnalizaTab';
import CombustibilImportTab from '@/components/combustibil/CombustibilImportTab';
import CombustibilRapoarteTab from '@/components/combustibil/CombustibilRapoarteTab';
import CombustibilAdminTab from '@/components/combustibil/CombustibilAdminTab';
import CloseMonthModal from '@/components/combustibil/CloseMonthModal';
import {
  CombustibilDashboardData,
  CombustibilGestiune,
  CombustibilPerioadaSummary,
  CombustibilPerioadeResponse,
  CombustibilStocData,
  combustibilFetch,
  fmtDateTimeRo,
  fmtNum,
} from '@/components/combustibil/types';

type TabKey = 'panou' | 'stoc' | 'parc' | 'analiza' | 'import' | 'rapoarte' | 'admin';

const VALID_VIEWS: TabKey[] = ['panou', 'stoc', 'parc', 'analiza', 'import', 'rapoarte', 'admin'];
const GESTIUNE_STORAGE_KEY = 'fleetcmd_combustibil_gestiune_id';

function CombustibilPageInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user } = useAuth();
  const isAdmin = String(user?.rol || '').toUpperCase() === 'ADMIN';

  const viewParam = searchParams.get('view') as TabKey | null;
  const lunaParam = searchParams.get('luna');
  const [activeTab, setActiveTab] = useState<TabKey>(
    viewParam && VALID_VIEWS.includes(viewParam) ? viewParam : 'panou',
  );

  // Sync URL ?view= and ?luna= changes
  useEffect(() => {
    const v = searchParams.get('view') as TabKey | null;
    if (v && VALID_VIEWS.includes(v)) {
      setActiveTab(v);
    } else if (!v) {
      setActiveTab('panou');
    }
  }, [searchParams]);

  const [gestiuni, setGestiuni] = useState<CombustibilGestiune[]>([]);
  const [gestiuneId, setGestiuneId] = useState<number | null>(null);
  const [loadingInit, setLoadingInit] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Monthly periods state
  const [perioade, setPerioade] = useState<CombustibilPerioadaSummary[]>([]);
  const [activeLunaKey, setActiveLunaKey] = useState<string | null>(null);
  const [selectedLunaKey, setSelectedLunaKey] = useState<string | null>(
    lunaParam && /^\d{4}-(0[1-9]|1[0-2])$/.test(lunaParam) ? lunaParam : null,
  );
  const [closeModalOpen, setCloseModalOpen] = useState(false);
  const [closeSuccessMsg, setCloseSuccessMsg] = useState<string | null>(null);
  const [reopening, setReopening] = useState(false);

  // Shared loaded datasets for active gestiune + selected month
  const [dashboardData, setDashboardData] = useState<CombustibilDashboardData | null>(null);
  const [stocData, setStocData] = useState<CombustibilStocData | null>(null);
  const [parcData, setParcData] = useState<any[]>([]);
  const [loadingData, setLoadingData] = useState(false);

  // Cross-tab handoff state
  const [activeStockCompanyId, setActiveStockCompanyId] = useState<number | -1 | null>(null);
  const [reportInitialCompanyId, setReportInitialCompanyId] = useState<number | null>(null);
  const [adminInitialSubTab, setAdminInitialSubTab] = useState<'companii' | 'nealocate' | 'categorii' | 'gestiuni' | 'perioade'>('companii');

  const updateUrl = useCallback(
    (nextTab: TabKey, nextLuna: string | null, currentActiveLuna: string | null) => {
      const qs = new URLSearchParams();
      if (nextTab !== 'panou') qs.set('view', nextTab);
      if (nextLuna && currentActiveLuna && nextLuna !== currentActiveLuna) {
        qs.set('luna', nextLuna);
      }
      const query = qs.toString();
      router.replace(query ? `/combustibil?${query}` : '/combustibil', { scroll: false });
    },
    [router],
  );

  const switchTab = (next: TabKey) => {
    setActiveTab(next);
    updateUrl(next, selectedLunaKey, activeLunaKey);
  };

  const loadGestiuni = useCallback(async (preferredId?: number): Promise<number | null> => {
    try {
      const list: CombustibilGestiune[] = await combustibilFetch('/gestiuni');
      setGestiuni(list);
      if (list.length === 0) {
        setGestiuneId(null);
        return null;
      }

      let chosen = preferredId;
      if (!chosen && typeof window !== 'undefined') {
        const stored = parseInt(localStorage.getItem(GESTIUNE_STORAGE_KEY) || '', 10);
        if (!isNaN(stored) && list.some((g) => g.id === stored)) {
          chosen = stored;
        }
      }
      if (!chosen || !list.some((g) => g.id === chosen)) {
        chosen = list[0].id;
      }
      setGestiuneId(chosen);
      if (typeof window !== 'undefined') {
        localStorage.setItem(GESTIUNE_STORAGE_KEY, String(chosen));
      }
      return chosen;
    } catch (err: any) {
      setErrorMsg(err?.message || 'Nu s-au putut încărca gestiunile de combustibil.');
      return null;
    } finally {
      setLoadingInit(false);
    }
  }, []);

  const loadPerioade = useCallback(
    async (gId: number, preferredLuna?: string | null): Promise<{ resolvedLuna: string | null; activeKey: string | null }> => {
      const res = await combustibilFetch<CombustibilPerioadeResponse>(`/perioade?gestiuneId=${gId}`);
      const list = Array.isArray(res.perioade) ? res.perioade : [];
      const activeKey = res.activeLunaKey || list[0]?.lunaKey || null;
      setPerioade(list);
      setActiveLunaKey(activeKey);

      const candidate = preferredLuna && list.some((p) => p.lunaKey === preferredLuna) ? preferredLuna : activeKey;
      setSelectedLunaKey(candidate);
      return { resolvedLuna: candidate, activeKey };
    },
    [],
  );

  const loadMonthDatasets = useCallback(async (gId: number, lunaKey: string | null) => {
    setLoadingData(true);
    setErrorMsg(null);
    try {
      const lunaQs = lunaKey ? `&luna=${encodeURIComponent(lunaKey)}` : '';
      const [dash, stoc, parc] = await Promise.all([
        combustibilFetch<CombustibilDashboardData>(`/dashboard?gestiuneId=${gId}${lunaQs}`),
        combustibilFetch<CombustibilStocData>(`/stoc?gestiuneId=${gId}${lunaQs}`),
        combustibilFetch<any[]>(`/parc-auto?gestiuneId=${gId}${lunaQs}`),
      ]);
      setDashboardData(dash);
      setStocData(stoc);
      setParcData(Array.isArray(parc) ? parc : []);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Eroare la încărcarea datelor de combustibil.');
    } finally {
      setLoadingData(false);
    }
  }, []);

  useEffect(() => {
    loadGestiuni();
  }, [loadGestiuni]);

  // Whenever gestiuneId changes, load its periods (respecting ?luna= on initial entry if valid, otherwise active month!)
  useEffect(() => {
    if (gestiuneId === null) return;
    let active = true;
    setActiveStockCompanyId(null);
    const initialWantedLuna =
      lunaParam && /^\d{4}-(0[1-9]|1[0-2])$/.test(lunaParam) ? lunaParam : null;
    loadPerioade(gestiuneId, initialWantedLuna)
      .then(({ resolvedLuna }) => {
        if (!active) return;
        return loadMonthDatasets(gestiuneId, resolvedLuna);
      })
      .catch((err: any) => {
        if (active) setErrorMsg(err?.message || 'Eroare la încărcarea perioadelor lunare.');
      });
    return () => {
      active = false;
    };
  }, [gestiuneId]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleSelectGestiune = (newId: number) => {
    setCloseSuccessMsg(null);
    setSelectedLunaKey(null);
    setGestiuneId(newId);
    if (typeof window !== 'undefined') {
      localStorage.setItem(GESTIUNE_STORAGE_KEY, String(newId));
    }
    updateUrl(activeTab, null, null);
  };

  const handleSelectLuna = async (nextLunaKey: string) => {
    if (!gestiuneId || !nextLunaKey) return;
    setCloseSuccessMsg(null);
    setSelectedLunaKey(nextLunaKey);
    updateUrl(activeTab, nextLunaKey, activeLunaKey);
    await loadMonthDatasets(gestiuneId, nextLunaKey);
  };

  const handleGoToActiveMonth = async () => {
    if (!activeLunaKey) return;
    await handleSelectLuna(activeLunaKey);
  };

  const handleRefreshAll = async (switchToGestiuneId?: number, overrideLunaKey?: string | null) => {
    const resolvedId = await loadGestiuni(switchToGestiuneId ?? gestiuneId ?? undefined);
    if (resolvedId !== null) {
      const targetLuna = overrideLunaKey !== undefined ? overrideLunaKey : selectedLunaKey;
      const { resolvedLuna, activeKey } = await loadPerioade(resolvedId, targetLuna);
      updateUrl(activeTab, resolvedLuna, activeKey);
      await loadMonthDatasets(resolvedId, resolvedLuna);
    }
  };

  const handleReopenMonth = async (targetLunaKey: string) => {
    if (!gestiuneId || !isAdmin) return;
    const pObj = perioade.find((p) => p.lunaKey === targetLunaKey);
    const label = pObj?.label || targetLunaKey;
    if (
      !confirm(
        `Sigur doriți să redeschideți luna ${label} (${targetLunaKey}) pentru corecții?\n\nAtenție: stocul inițial al lunii următoare nu se modifică automat; dacă schimbați stocul final, verificați manual și luna următoare.`,
      )
    ) {
      return;
    }
    setReopening(true);
    try {
      const res = await combustibilFetch('/perioade/redeschide', {
        method: 'POST',
        body: JSON.stringify({ gestiuneId, lunaKey: targetLunaKey }),
      });
      setCloseSuccessMsg(res?.mesaj || `Luna ${label} a fost redeschisă.`);
      await handleRefreshAll(gestiuneId, targetLunaKey);
    } catch (err: any) {
      alert(err?.message || 'Eroare la redeschiderea lunii.');
    } finally {
      setReopening(false);
    }
  };

  const activeGestiune = gestiuni.find((g) => g.id === gestiuneId) || dashboardData?.gestiune || null;

  const selectedPeriod = useMemo(
    () => perioade.find((p) => p.lunaKey === selectedLunaKey) || dashboardData?.perioada || null,
    [perioade, selectedLunaKey, dashboardData?.perioada],
  );
  const activePeriod = useMemo(
    () => perioade.find((p) => p.lunaKey === activeLunaKey) || null,
    [perioade, activeLunaKey],
  );
  const isReadOnlyArchive = Boolean(selectedPeriod?.stare === 'INCHISA' || dashboardData?.isReadOnly);
  const effectiveLunaKey = selectedPeriod?.lunaKey || selectedLunaKey || activeLunaKey || '';

  const tabs: Array<{
    key: TabKey;
    label: string;
    icon: any;
    badge?: number | string;
    badgeTone?: 'amber' | 'rose';
    locked?: boolean;
  }> = [
    { key: 'panou', label: 'Panou General', icon: LayoutDashboard },
    {
      key: 'stoc',
      label: 'Gestionare Stoc',
      icon: Layers,
      badge: (stocData?.duplicateCount || 0) > 0
        ? stocData!.duplicateCount
        : (dashboardData?.unallocated.count || 0) > 0
          ? dashboardData!.unallocated.count
          : undefined,
      badgeTone: (stocData?.duplicateCount || 0) > 0 ? 'rose' : 'amber',
    },
    { key: 'parc', label: 'Parc Auto', icon: Truck },
    { key: 'analiza', label: 'Analiză Consum', icon: BarChart3 },
    { key: 'import', label: 'Import CSV', icon: UploadCloud, locked: isReadOnlyArchive },
    { key: 'rapoarte', label: 'Rapoarte PDF', icon: FileText },
    { key: 'admin', label: 'Administrare', icon: Settings },
  ];

  return (
    <div className="min-h-screen bg-morning-50 dark:bg-slate-950 p-4 sm:p-6 space-y-5">
      {/* HEADER BAR */}
      <div className="bg-white dark:bg-slate-900 border border-morning-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 shadow-xs">
        <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-sapphire-600 to-cyan-500 text-white flex items-center justify-center shadow-md shadow-sapphire-600/20 shrink-0">
              <Fuel className="w-6 h-6" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-lg sm:text-xl font-black text-sapphire-900 dark:text-white tracking-tight">
                  Combustibil
                </h1>
                {activeGestiune && (
                  <span className="px-2 py-0.5 rounded-lg bg-sapphire-50 dark:bg-slate-800 border border-sapphire-200 dark:border-slate-700 text-[11px] font-extrabold text-sapphire-700 dark:text-cyan-300">
                    {activeGestiune.tipCombustibil || 'Motorină'}
                  </span>
                )}
                {selectedPeriod && (
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-extrabold border ${
                      isReadOnlyArchive
                        ? 'bg-amber-50 dark:bg-amber-950/50 border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-300'
                        : 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-300 dark:border-emerald-700 text-emerald-800 dark:text-emerald-300'
                    }`}
                  >
                    {isReadOnlyArchive ? <Lock className="w-3 h-3" /> : <span className="w-2 h-2 rounded-full bg-emerald-500" />}
                    <span>
                      {selectedPeriod.label} • {isReadOnlyArchive ? 'Arhivă' : 'Activă'}
                    </span>
                  </span>
                )}
              </div>
              <p className="text-xs text-sage-600 dark:text-slate-400 font-medium truncate">
                Gestiune bazine carburant, perioade lunare &amp; arhivă, stocuri pe firme, import pompă Seler &amp; rapoarte PDF
              </p>
            </div>
          </div>

          {/* RIGHT CONTROLS: GESTIUNE SWITCHER + MONTH SWITCHER + QUICK STOCK SUMMARY + REFRESH */}
          <div className="flex flex-wrap items-center gap-2.5">
            {/* Gestiune Selector Pills / Dropdown */}
            {gestiuni.length > 0 && (
              <div className="flex items-center gap-1.5 bg-morning-100 dark:bg-slate-800 p-1 rounded-xl border border-morning-200 dark:border-slate-700">
                <span className="flex items-center gap-1 pl-2 pr-1 text-[10px] font-black uppercase tracking-wider text-sage-600 dark:text-slate-400">
                  <MapPin className="w-3 h-3 text-sapphire-600 dark:text-cyan-400" />
                  Gestiune
                </span>
                {gestiuni.length <= 4 ? (
                  gestiuni.map((g) => {
                    const active = g.id === gestiuneId;
                    return (
                      <button
                        key={g.id}
                        type="button"
                        onClick={() => handleSelectGestiune(g.id)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-extrabold transition cursor-pointer ${
                          active
                            ? 'bg-sapphire-600 text-white shadow-xs'
                            : 'text-slate-700 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-700'
                        }`}
                      >
                        {g.nume}
                      </button>
                    );
                  })
                ) : (
                  <select
                    value={gestiuneId ?? ''}
                    onChange={(e) => handleSelectGestiune(Number(e.target.value))}
                    className="bg-white dark:bg-slate-900 border border-morning-200 dark:border-slate-700 rounded-lg px-2.5 py-1 text-xs font-extrabold text-sapphire-900 dark:text-white"
                  >
                    {gestiuni.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.nume}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            )}

            {/* Monthly Period Selector */}
            {perioade.length > 0 && (
              <div
                className={`flex items-center gap-1.5 p-1 rounded-xl border ${
                  isReadOnlyArchive
                    ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-300 dark:border-amber-700'
                    : 'bg-morning-100 dark:bg-slate-800 border-morning-200 dark:border-slate-700'
                }`}
              >
                <span className="flex items-center gap-1 pl-2 pr-0.5 text-[10px] font-black uppercase tracking-wider text-sage-600 dark:text-slate-400">
                  <Calendar
                    className={`w-3 h-3 ${
                      isReadOnlyArchive ? 'text-amber-600 dark:text-amber-400' : 'text-sapphire-600 dark:text-cyan-400'
                    }`}
                  />
                  Lună
                </span>
                <select
                  aria-label="Selectează luna de combustibil"
                  value={effectiveLunaKey}
                  onChange={(e) => handleSelectLuna(e.target.value)}
                  className="bg-white dark:bg-slate-900 border border-morning-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-extrabold text-sapphire-900 dark:text-white cursor-pointer"
                >
                  {perioade.map((p) => {
                    const isAct = p.lunaKey === activeLunaKey && p.stare === 'DESCHISA';
                    const badge = p.stare === 'INCHISA' ? ' 🔒' : isAct ? ' • Activă' : ' • Deschisă';
                    return (
                      <option key={p.lunaKey} value={p.lunaKey}>
                        {p.label}
                        {badge}
                      </option>
                    );
                  })}
                </select>
              </div>
            )}

            {/* Quick Live Summary Pill */}
            {dashboardData && (
              <div className="hidden 2xl:flex items-center gap-3 px-3.5 py-1.5 rounded-xl bg-morning-50 dark:bg-slate-800/80 border border-morning-200 dark:border-slate-700 text-xs">
                <div>
                  <span className="text-[10px] font-bold uppercase text-sage-500 block leading-none">
                    {isReadOnlyArchive ? 'Stoc Final' : 'Stoc Total'}
                  </span>
                  <span className="font-mono font-black text-sapphire-900 dark:text-white">
                    {fmtNum(dashboardData.totalStock, 2)} L
                  </span>
                </div>
                <div className="w-px h-6 bg-morning-200 dark:bg-slate-700" />
                <div>
                  <span className="text-[10px] font-bold uppercase text-sage-500 block leading-none">Loc Liber</span>
                  <span
                    className={`font-mono font-black ${
                      dashboardData.isOverloaded
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-emerald-700 dark:text-emerald-400'
                    }`}
                  >
                    {dashboardData.isOverloaded
                      ? `+${fmtNum(dashboardData.overloadQty, 2)} L`
                      : `${fmtNum(dashboardData.freeSpace, 2)} L`}
                  </span>
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={() => handleRefreshAll()}
              disabled={loadingData}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl border border-morning-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-morning-100 dark:hover:bg-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 transition cursor-pointer disabled:opacity-50"
              title="Reîncarcă datele"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingData ? 'animate-spin text-sapphire-600' : ''}`} />
              <span className="hidden sm:inline">Actualizează</span>
            </button>
          </div>
        </div>

        {/* NAVIGATION TABS STRIP */}
        <div className="mt-4 pt-3 border-t border-morning-100 dark:border-slate-800 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          {tabs.map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.key;
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => switchTab(t.key)}
                className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-extrabold whitespace-nowrap transition cursor-pointer ${
                  active
                    ? 'bg-sapphire-600 text-white shadow-sm shadow-sapphire-600/20'
                    : 'text-slate-700 dark:text-slate-300 hover:bg-morning-100 dark:hover:bg-slate-800'
                }`}
              >
                <Icon className={`w-3.5 h-3.5 ${active ? 'text-white' : 'text-sage-500 dark:text-slate-400'}`} />
                <span>{t.label}</span>
                {t.locked && (
                  <Lock className={`w-3 h-3 ${active ? 'text-white/85' : 'text-amber-600 dark:text-amber-400'}`} />
                )}
                {t.badge !== undefined && (
                  <span
                    className={`px-1.5 py-0.5 rounded-full text-[10px] font-black leading-none ${
                      active
                        ? 'bg-white/25 text-white'
                        : t.badgeTone === 'rose'
                          ? 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
                          : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                    }`}
                  >
                    {t.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* READ-ONLY HISTORICAL ARCHIVE BANNER */}
      {isReadOnlyArchive && selectedPeriod && (
        <div className="rounded-2xl border-2 border-amber-400/80 dark:border-amber-600/70 bg-amber-50 dark:bg-amber-950/35 px-4 py-3.5 flex flex-wrap items-center justify-between gap-3 shadow-xs">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-amber-500/20 border border-amber-500/40 text-amber-700 dark:text-amber-300 flex items-center justify-center shrink-0">
              <Lock className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="text-xs sm:text-sm font-black text-amber-950 dark:text-amber-100">
                Arhivă istorică — {selectedPeriod.label} (Lună închisă, doar citire)
              </div>
              <div className="text-[11px] font-semibold text-amber-800 dark:text-amber-200/85">
                Puteți consulta toate stocurile, alimentările, parcul auto și genera rapoarte PDF. Modificările, ștergerile și importul CSV sunt blocate.
                {selectedPeriod.dataInchidere ? ` • Închisă la ${fmtDateTimeRo(selectedPeriod.dataInchidere)}` : ''}
                {selectedPeriod.inchisDe ? ` (${selectedPeriod.inchisDe})` : ''}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {isAdmin && (
              <button
                type="button"
                disabled={reopening}
                onClick={() => handleReopenMonth(selectedPeriod.lunaKey)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white dark:bg-slate-800 hover:bg-amber-100 dark:hover:bg-slate-700 border border-amber-400 dark:border-amber-600 text-xs font-extrabold text-amber-900 dark:text-amber-200 transition cursor-pointer disabled:opacity-50"
                title="Doar ADMIN — redeschide luna pentru corecții excepționale"
              >
                <Unlock className="w-3.5 h-3.5" />
                <span>{reopening ? 'Se redeschide...' : 'Redeschide lună'}</span>
              </button>
            )}
            {activeLunaKey && activeLunaKey !== selectedPeriod.lunaKey && (
              <button
                type="button"
                onClick={handleGoToActiveMonth}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-sapphire-600 hover:bg-sapphire-700 text-white text-xs font-extrabold shadow-xs transition cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Înapoi la luna activă{activePeriod ? ` (${activePeriod.label})` : ''}</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* PERIOD ACTION SUCCESS BANNER */}
      {closeSuccessMsg && (
        <div className="rounded-2xl border border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/35 px-4 py-3 flex items-center justify-between gap-3 text-xs font-extrabold text-emerald-900 dark:text-emerald-200">
          <div className="flex items-center gap-2.5">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span>{closeSuccessMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setCloseSuccessMsg(null)}
            className="px-2 py-1 rounded-lg hover:bg-emerald-100 dark:hover:bg-emerald-900/40 cursor-pointer"
          >
            Închide
          </button>
        </div>
      )}

      {/* ERROR BANNER */}
      {errorMsg && (
        <div className="bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900 rounded-2xl p-4 flex items-center justify-between gap-3 text-xs text-rose-800 dark:text-rose-200 font-bold">
          <div className="flex items-center gap-2.5">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{errorMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => handleRefreshAll()}
            className="px-3 py-1.5 rounded-lg bg-rose-600 text-white hover:bg-rose-700 cursor-pointer shrink-0"
          >
            Reîncearcă
          </button>
        </div>
      )}

      {/* INITIAL LOADING */}
      {loadingInit ? (
        <div className="bg-white dark:bg-slate-900 border border-morning-200 dark:border-slate-800 rounded-2xl p-12 text-center text-sm font-bold text-sage-600 animate-pulse">
          Se încarcă modulul Combustibil...
        </div>
      ) : gestiuneId === null ? (
        <div className="bg-white dark:bg-slate-900 border border-morning-200 dark:border-slate-800 rounded-2xl p-12 text-center space-y-3">
          <Fuel className="w-10 h-10 mx-auto text-sage-400" />
          <p className="text-sm font-bold text-sapphire-900 dark:text-white">
            Nu există gestiuni de combustibil configurate.
          </p>
        </div>
      ) : (
        /* ACTIVE TAB CONTENT */
        <div>
          {activeTab === 'panou' && (
            <CombustibilDashboardTab
              data={dashboardData}
              loading={loadingData}
              isReadOnly={isReadOnlyArchive}
              onRefresh={() => handleRefreshAll()}
              onOpenCloseMonth={() => setCloseModalOpen(true)}
              onOpenCompanyStock={(compId) => {
                setActiveStockCompanyId(compId);
                switchTab('stoc');
              }}
            />
          )}

          {activeTab === 'stoc' && (
            <CombustibilStocTab
              data={stocData}
              loading={loadingData}
              lunaKey={effectiveLunaKey}
              isReadOnly={isReadOnlyArchive}
              activeCompanyId={activeStockCompanyId}
              onSelectCompany={(id) => setActiveStockCompanyId(id)}
              onRefresh={() => handleRefreshAll()}
              onJumpToReports={(compId) => {
                setReportInitialCompanyId(compId);
                switchTab('rapoarte');
              }}
            />
          )}

          {activeTab === 'parc' && (
            <CombustibilParcAutoTab
              categories={parcData}
              loading={loadingData}
              periodLabel={selectedPeriod?.label}
              onOpenAdminCategories={() => {
                setAdminInitialSubTab('categorii');
                switchTab('admin');
              }}
            />
          )}

          {activeTab === 'analiza' && (
            <CombustibilAnalizaTab
              gestiuneId={gestiuneId}
              lunaKey={effectiveLunaKey}
              isReadOnly={isReadOnlyArchive}
            />
          )}

          {activeTab === 'import' && (
            <CombustibilImportTab
              gestiune={activeGestiune}
              lunaKey={effectiveLunaKey}
              periodLabel={selectedPeriod?.label}
              isReadOnly={isReadOnlyArchive}
              onGoToActiveMonth={handleGoToActiveMonth}
              onImportDone={() => handleRefreshAll()}
            />
          )}

          {activeTab === 'rapoarte' && (
            <CombustibilRapoarteTab
              gestiune={activeGestiune}
              companies={dashboardData?.stocks || []}
              initialCompanyId={reportInitialCompanyId}
              lunaKey={effectiveLunaKey}
              periodLabel={selectedPeriod?.label}
            />
          )}

          {activeTab === 'admin' && (
            <CombustibilAdminTab
              gestiuneId={gestiuneId}
              gestiuni={gestiuni}
              perioade={perioade}
              activeLunaKey={activeLunaKey}
              selectedLunaKey={effectiveLunaKey}
              isAdmin={isAdmin}
              initialSubTab={adminInitialSubTab}
              onSelectLuna={(lk) => {
                handleSelectLuna(lk);
                switchTab('panou');
              }}
              onOpenCloseMonth={(lk) => {
                if (lk && lk !== effectiveLunaKey) {
                  setSelectedLunaKey(lk);
                }
                setCloseModalOpen(true);
              }}
              onReopenMonth={(lk) => handleReopenMonth(lk)}
              onRefreshAll={(switchToId) => handleRefreshAll(switchToId)}
            />
          )}
        </div>
      )}

      {/* CLOSE MONTH & OPEN NEXT MONTH MODAL */}
      {gestiuneId !== null && effectiveLunaKey && (
        <CloseMonthModal
          open={closeModalOpen}
          gestiuneId={gestiuneId}
          lunaKey={effectiveLunaKey}
          onClose={() => setCloseModalOpen(false)}
          onClosedSuccess={async (nextLunaKey) => {
            setCloseModalOpen(false);
            setCloseSuccessMsg(
              `Luna a fost închisă cu succes, iar noua lună (${nextLunaKey}) a fost deschisă automat cu stocurile finale preluate pe fiecare firmă.`,
            );
            await handleRefreshAll(gestiuneId, nextLunaKey);
          }}
        />
      )}
    </div>
  );
}

export default function CombustibilPage() {
  return (
    <Suspense
      fallback={
        <div className="p-10 text-center text-sm font-bold text-sage-600 animate-pulse">
          Se încarcă modulul Combustibil...
        </div>
      }
    >
      <CombustibilPageInner />
    </Suspense>
  );
}
