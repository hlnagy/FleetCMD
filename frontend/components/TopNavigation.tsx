"use client";

import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import {
  Bell, ShieldAlert, Search, Wrench, Truck, PackageCheck,
  Droplets, FileText, ChevronDown, X, RefreshCw, Menu,
  Users, Settings, LogOut, Sun, Moon, Sparkles, Check,
  ShoppingCart, History, CircleDot, Building2, ShieldCheck, Clock, Gauge,
  Timer, FileCheck, Link2, BarChart3, ClipboardList, Fuel, Layers, UploadCloud
} from 'lucide-react';
import { API_BASE_URL } from '../lib/api';
import { useAuth } from '../lib/AuthContext';
import { useTheme } from '../lib/ThemeContext';
import { useTabWorkspace } from '../lib/TabWorkspaceContext';
import { buildCurrentHref, isOpenInBackgroundTab, matchesNavHref } from '../lib/navMatching';
import {
  fetchLightVehiclesCached,
  isSyncRunningStatus,
  LightVehicleSearchItem,
} from '../lib/navbarDataCache';

const ALERTS_POLL_INTERVAL_MS = 5 * 60 * 1000; // 5 minutes (only when tab is visible)
const ALERTS_VISIBILITY_THROTTLE_MS = 2 * 60 * 1000; // 2 minutes min gap on tab focus
const SYNC_ACTIVE_POLL_INTERVAL_MS = 10 * 1000; // 10 seconds ONLY while ANAF sync is running

interface NavGroup {
  name: string;
  icon: any;
  items: {
    name: string;
    href: string;
    icon: any;
    desc?: string;
  }[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    name: 'Facturi',
    icon: FileText,
    items: [
      { name: 'ANAF e-Factura', href: '/', icon: FileText, desc: 'Preluare automată din SPV & alocare directă' },
      { name: 'Recepție Manuală', href: '/efactura?tab=manual', icon: ShoppingCart, desc: 'Introducere NIR / factură de la furnizori' },
      { name: 'Istoric Facturi', href: '/efactura?tab=istoric', icon: History, desc: 'Arhivă facturi importate, sume și articole' },
    ],
  },
  {
    name: 'Mentenanță',
    icon: Wrench,
    items: [
      { name: 'Deviz de Lucru', href: '/comenzi-lucru', icon: Wrench, desc: 'Devize reparații, mecanici, piese și manoperă' },
      { name: 'Comenzi', href: '/comenzi', icon: ClipboardList, desc: 'Jurnal atelier: probleme, piese de comandat & sarcini' },
      { name: 'Planificator Revizii', href: '/mentenanta', icon: Clock, desc: 'Intervale revizii km/ore, revizii recurente' },
      { name: 'Anvelope', href: '/anvelope', icon: CircleDot, desc: 'Poziționare anvelope pe axe utilaje' },
      { name: 'Uleiuri & Filtre', href: '/fluide', icon: Droplets, desc: 'Monitorizare norme uleiuri, fluide & filtre' },
    ],
  },
  {
    name: 'Flotă',
    icon: Truck,
    items: [
      { name: 'Fișă Tehnică', href: '/fisa-tehnica', icon: Truck, desc: 'Parc auto complet, detalii tehnice, axe' },
      { name: 'Actualizare KM', href: '/import-km', icon: Gauge, desc: 'Import contor din alimentări pompă carburant' },
      { name: 'Ore Funcționare', href: '/ore-functionare', icon: Timer, desc: 'Înregistrare orar mTH / utilaje grele' },
      { name: 'Documente Flotă', href: '/documente', icon: FileCheck, desc: 'ITP, RCA, CASCO, tahograf, roviniete' },
      { name: 'Ansambluri', href: '/ansambluri', icon: Link2, desc: 'Asocieri cap tractor - semiremorcă' },
    ],
  },
  {
    name: 'Stocuri',
    icon: PackageCheck,
    items: [
      { name: 'Depozite', href: '/stocuri?tab=depozite', icon: Building2, desc: 'Ateliere, magazii și transferuri interne' },
      { name: 'Piese', href: '/stocuri?tab=stoc', icon: PackageCheck, desc: 'Nomenclator articole, consumabile, stoc FIFO' },
      { name: 'Magazie Anvelope', href: '/stocuri?tab=anvelope_stoc', icon: CircleDot, desc: 'Anvelope cu serii unice și rulaj' },
      { name: 'Garanții Componente', href: '/stocuri?tab=componente', icon: ShieldCheck, desc: 'Piese montate aflate în perioada de garanție' },
    ],
  },
  {
    name: 'Combustibil',
    icon: Fuel,
    items: [
      { name: 'Panou Combustibil', href: '/combustibil', icon: Fuel, desc: 'Bazine carburant, stocuri firme & snapshot mobil' },
      { name: 'Gestionare Stoc', href: '/combustibil?view=stoc', icon: Layers, desc: 'Operațiuni IN/OUT, duplicate & Undo/Redo' },
      { name: 'Parc Auto (Combustibil)', href: '/combustibil?view=parc', icon: Truck, desc: 'Consum pe categorii & calculator eficiență' },
      { name: 'Analiză Consum (MC)', href: '/combustibil?view=analiza', icon: BarChart3, desc: 'Eficiență producție Budila & Ghidfalău + PDF' },
      { name: 'Import CSV (Seler)', href: '/combustibil?view=import', icon: UploadCloud, desc: 'Import pompă Seler, duplicate & sincronizare KM' },
      { name: 'Rapoarte & Bonuri PDF', href: '/combustibil?view=rapoarte', icon: FileText, desc: 'Anexă bon consum & raport lunar cu serii pompă' },
      { name: 'Administrare Combustibil', href: '/combustibil?view=admin', icon: Settings, desc: 'Firme, vehicule, categorii & gestiuni' },
    ],
  },
  {
    name: 'Rapoarte',
    icon: BarChart3,
    items: [
      { name: 'Rapoarte Flotă', href: '/rapoarte', icon: BarChart3, desc: 'Costuri per km/mTH, consum ulei, grafice' },
      { name: 'Alerte Active', href: '/alerte', icon: ShieldAlert, desc: 'Avertizări depășiri, stoc critic, documente expirate' },
    ],
  },
];

export default function TopNavigation() {
  const { user, logout, isCombustibilOnly } = useAuth();
  const { resolvedTheme, toggleTheme } = useTheme();
  const { tabs, openTab, activeTabId } = useTabWorkspace();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const [activeDropdown, setActiveDropdown] = useState<string | null>(null);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);

  // Search state (lazy-loaded on focus/search with 10-min memory cache)
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [vehicule, setVehicule] = useState<LightVehicleSearchItem[]>([]);
  const [loadingVehicule, setLoadingVehicule] = useState(false);

  // Notifications state
  const [numAlerte, setNumAlerte] = useState(0);
  const [alerteList, setAlerteList] = useState<any[]>([]);
  const [refreshingAlerte, setRefreshingAlerte] = useState(false);
  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false);
  const [activeCategoryFilter, setActiveCategoryFilter] = useState<'TOATE' | 'STOC' | 'MENTENANTA' | 'DOCUMENTE'>('TOATE');
  const lastAlertsFetchRef = useRef<number>(0);

  // User menu state
  const [isUserMenuOpen, setIsUserMenuOpen] = useState(false);

  // Global sync status (checked once on mount; polled every 10s ONLY while running)
  const [globalSyncStatus, setGlobalSyncStatus] = useState<any>(null);

  const activeTabObj = useMemo(
    () => tabs.find((t) => t.id === activeTabId),
    [tabs, activeTabId],
  );

  const currentHref = useMemo(
    () => buildCurrentHref(pathname, searchParams, activeTabObj?.href || activeTabId),
    [pathname, searchParams, activeTabObj?.href, activeTabId],
  );

  const visibleNavGroups = useMemo(
    () => NAV_GROUPS.filter((grp) => !(user?.rol === 'VIEWER' && grp.name.includes('Facturi'))),
    [user?.rol],
  );

  const isSetariActive = matchesNavHref('/setari', currentHref);
  const isSetariOpenInBackground = isOpenInBackgroundTab('/setari', tabs, activeTabId, currentHref);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setActiveDropdown(null);
        setIsNotificationsOpen(false);
        setIsUserMenuOpen(false);
        setIsSearchOpen(false);
        setIsMobileMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const fetchAlerte = useCallback(async (force = false) => {
    if (!force && typeof document !== 'undefined' && document.visibilityState !== 'visible') {
      return;
    }
    setRefreshingAlerte(true);
    try {
      const resAlerte = await fetch(`${API_BASE_URL}/anomalii/alerte-centralizate`);
      if (resAlerte.ok) {
        const alerte = await resAlerte.json();
        const list = Array.isArray(alerte) ? alerte : [];
        setAlerteList(list);
        setNumAlerte(list.length);
        lastAlertsFetchRef.current = Date.now();
      }
    } catch (e) {
      console.log('Error fetching navbar alerts', e);
    } finally {
      setRefreshingAlerte(false);
    }
  }, []);

  const fetchSyncStatus = useCallback(async (force = false) => {
    if (!force && typeof document !== 'undefined' && document.visibilityState !== 'visible') {
      return;
    }
    try {
      const resSync = await fetch(`${API_BASE_URL}/efactura/sync/status`);
      if (resSync.ok) {
        const sData = await resSync.json();
        setGlobalSyncStatus(sData);
      }
    } catch (e) {
      console.log('Error fetching sync status', e);
    }
  }, []);

  const ensureVehiclesLoaded = useCallback(async () => {
    setLoadingVehicule(true);
    try {
      const list = await fetchLightVehiclesCached();
      setVehicule(list);
    } finally {
      setLoadingVehicule(false);
    }
  }, []);

  // 1. Alerts: initial fetch (if visible) + 5-min visibility-gated interval + 2-min throttled visibilitychange
  useEffect(() => {
    if (isCombustibilOnly) return;

    if (typeof document === 'undefined' || document.visibilityState === 'visible') {
      void fetchAlerte();
    }

    const alertsInterval = setInterval(() => {
      if (document.visibilityState === 'visible') {
        void fetchAlerte();
      }
    }, ALERTS_POLL_INTERVAL_MS);

    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - lastAlertsFetchRef.current >= ALERTS_VISIBILITY_THROTTLE_MS) {
        void fetchAlerte();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      clearInterval(alertsInterval);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [isCombustibilOnly, fetchAlerte]);

  // 2. ANAF Sync Status: check ONCE on mount + react to manual sync-start events (no idle polling!)
  useEffect(() => {
    if (isCombustibilOnly || user?.rol === 'VIEWER') return;
    if (typeof document === 'undefined' || document.visibilityState === 'visible') {
      void fetchSyncStatus();
    }

    const onSyncStarted = () => {
      void fetchSyncStatus(true);
    };
    window.addEventListener('fleetcmd:sync-started', onSyncStarted);
    return () => window.removeEventListener('fleetcmd:sync-started', onSyncStarted);
  }, [isCombustibilOnly, user?.rol, fetchSyncStatus]);

  // 3. Conditional 10s polling ONLY while ANAF sync is actively running and tab is visible
  const isGlobalSyncActive = isSyncRunningStatus(globalSyncStatus);
  useEffect(() => {
    if (isCombustibilOnly || !isGlobalSyncActive) return;

    const syncInterval = setInterval(() => {
      if (document.visibilityState === 'visible') {
        void fetchSyncStatus();
      }
    }, SYNC_ACTIVE_POLL_INTERVAL_MS);

    return () => clearInterval(syncInterval);
  }, [isCombustibilOnly, isGlobalSyncActive, fetchSyncStatus]);

  const searchResults = searchQuery.trim()
    ? vehicule.filter(
        (v) =>
          v.numarIntern?.toLowerCase().includes(searchQuery.toLowerCase()) ||
          v.numarInmatriculare?.toLowerCase().includes(searchQuery.toLowerCase()) ||
          v.marca?.toLowerCase().includes(searchQuery.toLowerCase()) ||
          v.model?.toLowerCase().includes(searchQuery.toLowerCase())
      )
    : [];

  const filteredNotifications = alerteList.filter((a) => {
    if (activeCategoryFilter === 'STOC') return a.categorieAlert === 'STOC_CRITIC';
    if (activeCategoryFilter === 'MENTENANTA') return a.categorieAlert === 'MENTENANTA_CONSUMABIL' || a.categorieAlert === 'SCURGERI_ULEI';
    if (activeCategoryFilter === 'DOCUMENTE') return a.categorieAlert === 'DOCUMENTE_FLOTA' || a.categorieAlert === 'LICENTE_CUSTOM';
    return true;
  });

  const numStoc = alerteList.filter((a) => a.categorieAlert === 'STOC_CRITIC').length;
  const numMent = alerteList.filter((a) => a.categorieAlert === 'MENTENANTA_CONSUMABIL' || a.categorieAlert === 'SCURGERI_ULEI').length;
  const numDoc = alerteList.filter((a) => a.categorieAlert === 'DOCUMENTE_FLOTA' || a.categorieAlert === 'LICENTE_CUSTOM').length;

  const openMenuItem = (item: { name: string; href: string }) => {
    openTab({
      href: item.href,
      title: item.href.startsWith('/combustibil') ? 'Combustibil' : item.name,
      iconName: item.href.startsWith('/combustibil') ? 'Fuel' : undefined,
    });
    setActiveDropdown(null);
    setIsMobileMenuOpen(false);
  };

  if (isCombustibilOnly) {
    return (
      <header className="fleet-topbar sticky top-0 z-40 backdrop-blur-md">
        <div className="px-3 sm:px-5 h-14 flex items-center justify-between gap-3">
          {/* BRAND & LOGO (Exclusiv Combustibil) */}
          <div className="flex items-center space-x-3 shrink-0">
            <Link href="/combustibil" className="flex items-center space-x-2.5 text-left group cursor-pointer">
              <div className="w-8 h-8 rounded-xl bg-sapphire-600 dark:bg-sapphire-500 flex items-center justify-center shadow-md shadow-sapphire-600/20 group-hover:scale-105 transition">
                <Fuel className="w-4 h-4 text-white" />
              </div>
              <div>
                <span className="font-black text-sm tracking-tight text-sapphire-900 dark:text-white flex items-center">
                  Fleet<span className="text-sapphire-500 dark:text-cyan-400">CMD</span>
                </span>
                <span className="text-[9px] text-sage-500 font-bold uppercase tracking-wider block -mt-1">
                  Combustibil
                </span>
              </div>
            </Link>
          </div>

          {/* RIGHT: ONLY THEME TOGGLE + USER MENU (LOGOUT ONLY) */}
          <div className="flex items-center space-x-2 shrink-0">
            <button
              type="button"
              onClick={toggleTheme}
              className="fleet-tab-action w-8 h-8"
              title="Comutator Temă (Luminos / Gris / Întunecat)"
            >
              {resolvedTheme === 'dark' ? (
                <Sun className="w-4 h-4 text-amber-400" />
              ) : resolvedTheme === 'gray' ? (
                <Sparkles className="w-4 h-4 text-sky-400" />
              ) : (
                <Moon className="w-4 h-4 text-sapphire-700" />
              )}
            </button>

            <div className="relative">
              <button
                type="button"
                onClick={() => setIsUserMenuOpen(!isUserMenuOpen)}
                className="flex items-center space-x-1.5 p-1 rounded-xl hover:bg-morning-100 dark:hover:bg-slate-800 transition cursor-pointer"
              >
                <div className="w-7 h-7 rounded-lg bg-cyan-600 text-white flex items-center justify-center font-bold text-xs shadow-xs">
                  {user?.nume ? user.nume[0] : 'M'}
                </div>
                <span className="hidden sm:inline text-xs font-bold text-sapphire-900 dark:text-white">
                  {user?.nume}
                </span>
                <ChevronDown className="w-3 h-3 text-sage-400" />
              </button>

              {isUserMenuOpen && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setIsUserMenuOpen(false)} />
                  <div className="fleet-dd-panel absolute right-0 top-full mt-2 w-56 p-2 z-50 text-xs font-bold animate-scale-up">
                    <div className="fleet-dd-header px-2.5 py-2 mb-1.5 space-y-0.5">
                      <p className="font-black text-sapphire-900 dark:text-white">{user?.nume}</p>
                      <p className="text-[10px] text-sage-500 font-mono">@{user?.username || 'motorina'}</p>
                      <span className="inline-block mt-1 text-[9px] font-black uppercase px-1.5 py-0.5 rounded bg-cyan-100 text-cyan-800">
                        COMBUSTIBIL
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setIsUserMenuOpen(false);
                        logout();
                      }}
                      className="fleet-dd-danger text-xs font-bold"
                    >
                      <LogOut className="w-3.5 h-3.5 shrink-0" />
                      <span>Deconectare (Logout)</span>
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </header>
    );
  }

  return (
    <header className="fleet-topbar sticky top-0 z-40 backdrop-blur-md">
      <div className="px-3 sm:px-5 h-14 flex items-center justify-between gap-3">
        {/* BRAND & LOGO */}
        <div className="flex items-center space-x-3 shrink-0">
          <button
            type="button"
            onClick={() => openTab({ href: '/', title: 'ANAF e-Factura', iconName: 'FileText' })}
            className="flex items-center space-x-2.5 text-left group cursor-pointer"
          >
            <div className="w-8 h-8 rounded-xl bg-sapphire-600 dark:bg-sapphire-500 flex items-center justify-center shadow-md shadow-sapphire-600/20 group-hover:scale-105 transition">
              <Truck className="w-4 h-4 text-white" />
            </div>
            <div>
              <span className="font-black text-sm tracking-tight text-sapphire-900 dark:text-white flex items-center">
                Fleet<span className="text-sapphire-500 dark:text-cyan-400">CMD</span>
              </span>
              <span className="text-[9px] text-sage-500 font-bold uppercase tracking-wider block -mt-1">Enterprise CMMS</span>
            </div>
          </button>
        </div>

        {/* MENIU ORIZONTAL PRINCIPAL CU IERARHIE CLARĂ & DROPDOWN-URI */}
        <nav aria-label="Navigare principală" className="hidden lg:flex items-center gap-1 flex-1 max-w-4xl">
          {visibleNavGroups.map((group) => {
            const isOpen = activeDropdown === group.name;
            const hasActiveChild = group.items.some((it) => matchesNavHref(it.href, currentHref));
            const GroupIcon = group.icon;

            const btnStateClass = hasActiveChild
              ? 'fleet-nav-btn--active'
              : isOpen
              ? 'fleet-nav-btn--open'
              : '';

            return (
              <div
                key={group.name}
                className="relative shrink-0"
                onMouseEnter={() => setActiveDropdown(group.name)}
                onMouseLeave={() => setActiveDropdown(null)}
              >
                <button
                  type="button"
                  aria-expanded={isOpen}
                  aria-current={hasActiveChild ? 'true' : undefined}
                  onClick={() => setActiveDropdown(isOpen ? null : group.name)}
                  className={`fleet-nav-btn ${btnStateClass}`}
                >
                  <GroupIcon className="fleet-nav-icon w-3.5 h-3.5 shrink-0" />
                  <span>{group.name}</span>
                  <ChevronDown
                    className={`fleet-nav-chevron w-3 h-3 shrink-0 ${isOpen ? 'rotate-180' : ''}`}
                  />
                </button>

                {/* POPUP ALMENÜ DROPDOWN */}
                {isOpen && (
                  <div className="absolute left-0 top-full pt-1.5 z-50 w-80 animate-scale-up">
                    <div className="fleet-dd-panel p-2">
                      <div className="fleet-dd-header px-2.5 pb-1.5 mb-1.5 flex items-center justify-between">
                        <span className="text-[10px] font-black uppercase tracking-wider flex items-center gap-1.5">
                          <GroupIcon className="w-3 h-3 opacity-80" />
                          <span>{group.name}</span>
                        </span>
                        <span className="text-[10px] font-semibold opacity-75">
                          {group.items.length} {group.items.length === 1 ? 'modul' : 'module'}
                        </span>
                      </div>

                      <div className="space-y-1">
                        {group.items.map((item) => {
                          const ItemIcon = item.icon;
                          const isItemActive = matchesNavHref(item.href, currentHref);
                          const isOpenInBg = isOpenInBackgroundTab(item.href, tabs, activeTabId, currentHref);

                          return (
                            <button
                              key={item.href}
                              type="button"
                              aria-current={isItemActive ? 'page' : undefined}
                              onClick={() => openMenuItem(item)}
                              className={`fleet-dd-item ${isItemActive ? 'fleet-dd-item--active' : ''}`}
                            >
                              <div className="fleet-dd-iconbox p-1.5 rounded-lg shrink-0 mt-0.5">
                                <ItemIcon className="w-3.5 h-3.5" />
                              </div>

                              <div className="min-w-0 flex-1">
                                <div className="flex items-center justify-between gap-2">
                                  <p className={`fleet-dd-title text-xs leading-tight truncate ${isItemActive ? 'font-extrabold' : 'font-bold'}`}>
                                    {item.name}
                                  </p>
                                  {isItemActive ? (
                                    <span className="fleet-dd-active-badge">
                                      <Check className="w-2.5 h-2.5 stroke-[3]" />
                                      <span>Activ</span>
                                    </span>
                                  ) : isOpenInBg ? (
                                    <span
                                      className="fleet-dd-open-dot"
                                      title="Deschis în filă"
                                      aria-label="Deschis în filă"
                                    />
                                  ) : null}
                                </div>
                                {item.desc && (
                                  <p className="fleet-dd-desc text-[10.5px] font-medium leading-snug mt-0.5 line-clamp-1">
                                    {item.desc}
                                  </p>
                                )}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })}

          {/* SETĂRI SISTEM */}
          <button
            type="button"
            aria-current={isSetariActive ? 'page' : undefined}
            onClick={() => openTab({ href: '/setari', title: 'Setări', iconName: 'Settings' })}
            className={`fleet-nav-btn ${isSetariActive ? 'fleet-nav-btn--active' : ''}`}
          >
            <Settings className="fleet-nav-icon w-3.5 h-3.5 shrink-0" />
            <span>Setări</span>
            {isSetariOpenInBackground && (
              <span
                className="fleet-dd-open-dot ml-0.5"
                title="Deschis în filă"
                aria-label="Deschis în filă"
              />
            )}
          </button>
        </nav>

        {/* DREAPTA: CĂUTARE RAPIDĂ, ANAF SYNC, TEMA, NOTIFICĂRI, PROFIL */}
        <div className="flex items-center space-x-2 shrink-0">
          {/* CĂUTARE RAPIDĂ UTILAJ */}
          <div className="relative">
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-sage-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setIsSearchOpen(true);
                  if (vehicule.length === 0) void ensureVehiclesLoaded();
                }}
                onFocus={() => {
                  setIsSearchOpen(true);
                  void ensureVehiclesLoaded();
                }}
                placeholder={loadingVehicule ? 'Se încarcă...' : 'Caută utilaj...'}
                className="w-28 sm:w-44 bg-morning-100 dark:bg-slate-800 border border-morning-200 dark:border-slate-700 rounded-xl pl-8 pr-3 py-1.5 text-xs font-semibold text-sapphire-900 dark:text-white placeholder-sage-400 focus:w-56 focus:bg-white dark:focus:bg-slate-900 transition-all duration-200"
              />
            </div>

            {/* POPUP REZULTATE CĂUTARE */}
            {isSearchOpen && searchResults.length > 0 && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setIsSearchOpen(false)} />
                <div className="fleet-dd-panel absolute top-full right-0 mt-2 p-2 z-50 w-72 max-h-72 overflow-y-auto space-y-1 animate-scale-up">
                  {searchResults.map((v) => (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => {
                        openTab({
                          href: `/fisa-tehnica?id=${v.id}`,
                          title: `${v.numarIntern} (${v.numarInmatriculare})`,
                          iconName: 'Truck',
                        });
                        setIsSearchOpen(false);
                      }}
                      className="fleet-dd-item items-center justify-between text-xs"
                    >
                      <div className="flex items-center space-x-2 min-w-0">
                        <div className="fleet-dd-iconbox p-1.5 rounded-lg shrink-0">
                          <Truck className="w-3.5 h-3.5" />
                        </div>
                        <div className="min-w-0">
                          <p className="fleet-dd-title font-extrabold truncate">{v.numarIntern} ({v.numarInmatriculare})</p>
                          <p className="fleet-dd-desc text-[10px] font-medium truncate">{v.marca} {v.model}</p>
                        </div>
                      </div>
                      <span className="text-[10px] font-mono font-bold text-sapphire-700 dark:text-cyan-300 bg-morning-200 dark:bg-slate-800 px-1.5 py-0.5 rounded shrink-0">
                        {v.valoareContorCurent} {v.tipMasurare}
                      </span>
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>

          {/* GLOBAL ANAF SYNC BADGE */}
          {isGlobalSyncActive && (
            <button
              type="button"
              onClick={() => openTab({ href: '/', title: 'ANAF e-Factura', iconName: 'FileText' })}
              className="flex items-center space-x-1.5 px-2.5 py-1 rounded-xl bg-sapphire-50 dark:bg-slate-800 border border-sapphire-300 dark:border-slate-700 text-sapphire-800 dark:text-cyan-300 transition shadow-2xs animate-pulse cursor-pointer"
              title="Sincronizare ANAF SPV în curs"
            >
              <RefreshCw className="w-3 h-3 animate-spin text-sapphire-600 dark:text-cyan-400 shrink-0" />
              <span className="text-[10px] font-bold font-mono">
                {globalSyncStatus.processed}/{globalSyncStatus.totalMessages || '...'}
              </span>
            </button>
          )}

          {/* TEMA TOGGLE */}
          <button
            type="button"
            onClick={toggleTheme}
            className="fleet-tab-action w-8 h-8"
            title="Comutator Temă (Luminos / Gris / Întunecat)"
          >
            {resolvedTheme === 'dark' ? (
              <Sun className="w-4 h-4 text-amber-400" />
            ) : resolvedTheme === 'gray' ? (
              <Sparkles className="w-4 h-4 text-sky-400" />
            ) : (
              <Moon className="w-4 h-4 text-sapphire-700" />
            )}
          </button>

          {/* NOTIFICĂRI BELL */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setIsNotificationsOpen(!isNotificationsOpen)}
              className={`fleet-tab-action relative w-8 h-8 ${isNotificationsOpen ? 'fleet-tab-action--open' : ''}`}
              title="Alerte Active"
            >
              <Bell className="w-4 h-4" />
              {numAlerte > 0 && (
                <span className="absolute -top-1 -right-1 bg-red-600 text-white font-black text-[9px] min-w-[16px] h-[16px] flex items-center justify-center rounded-full px-0.5 shadow-md border border-white dark:border-slate-900">
                  {numAlerte > 99 ? '99+' : numAlerte}
                </span>
              )}
            </button>

            {/* NOTIFICATIONS DROPDOWN */}
            {isNotificationsOpen && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setIsNotificationsOpen(false)} />
                <div className="fleet-dd-panel absolute right-0 top-full mt-2 w-80 sm:w-96 z-50 overflow-hidden divide-y divide-morning-200 dark:divide-slate-800 animate-scale-up">
                  <div className="p-3 bg-morning-50 dark:bg-slate-800/80 flex items-center justify-between">
                    <div className="flex items-center space-x-2">
                      <Bell className="w-4 h-4 text-sapphire-600 dark:text-cyan-400" />
                      <span className="font-extrabold text-xs text-sapphire-900 dark:text-white">Alerte Flotă</span>
                      <span className="px-1.5 py-0.2 bg-terracotta-500 text-white font-black text-[10px] rounded-full">
                        {numAlerte}
                      </span>
                    </div>
                    <div className="flex items-center space-x-1">
                      <button
                        type="button"
                        disabled={refreshingAlerte}
                        onClick={() => void fetchAlerte(true)}
                        title="Actualizează alertele acum"
                        aria-label="Actualizează alertele acum"
                        className="p-1 rounded-lg text-sage-500 hover:text-sapphire-900 dark:hover:text-white hover:bg-morning-200/70 dark:hover:bg-slate-700 transition cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${refreshingAlerte ? 'animate-spin text-sapphire-600 dark:text-cyan-400' : ''}`} />
                      </button>
                      <button
                        type="button"
                        onClick={() => setIsNotificationsOpen(false)}
                        className="p-1 rounded-lg text-sage-400 hover:text-sapphire-900 dark:hover:text-white text-xs cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Filtre */}
                  <div className="px-3 py-1.5 flex items-center space-x-1 overflow-x-auto text-[10px] font-bold">
                    <button
                      type="button"
                      onClick={() => setActiveCategoryFilter('TOATE')}
                      className={`px-2 py-0.5 rounded-lg whitespace-nowrap cursor-pointer ${
                        activeCategoryFilter === 'TOATE'
                          ? 'bg-sapphire-600 text-white'
                          : 'text-slate-600 dark:text-slate-400 hover:bg-morning-100'
                      }`}
                    >
                      Toate ({alerteList.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveCategoryFilter('STOC')}
                      className={`px-2 py-0.5 rounded-lg whitespace-nowrap cursor-pointer ${
                        activeCategoryFilter === 'STOC'
                          ? 'bg-purple-600 text-white'
                          : 'text-purple-700 bg-purple-50 dark:bg-purple-950/40'
                      }`}
                    >
                      Stoc ({numStoc})
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveCategoryFilter('MENTENANTA')}
                      className={`px-2 py-0.5 rounded-lg whitespace-nowrap cursor-pointer ${
                        activeCategoryFilter === 'MENTENANTA'
                          ? 'bg-sapphire-600 text-white'
                          : 'text-slate-600 dark:text-slate-400 hover:bg-morning-100'
                      }`}
                    >
                      Mentenanță ({numMent})
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveCategoryFilter('DOCUMENTE')}
                      className={`px-2 py-0.5 rounded-lg whitespace-nowrap cursor-pointer ${
                        activeCategoryFilter === 'DOCUMENTE'
                          ? 'bg-amber-600 text-white'
                          : 'text-amber-700 bg-amber-50 dark:bg-amber-950/40'
                      }`}
                    >
                      Acte ({numDoc})
                    </button>
                  </div>

                  {/* Listă Alerte */}
                  <div className="max-h-64 overflow-y-auto divide-y divide-morning-100 dark:divide-slate-800">
                    {filteredNotifications.length > 0 ? (
                      filteredNotifications.map((al) => (
                        <div
                          key={al.id}
                          onClick={() => {
                            openTab({ href: al.categorieAlert === 'STOC_CRITIC' ? '/stocuri?tab=stoc' : '/alerte', title: 'Alerte' });
                            setIsNotificationsOpen(false);
                          }}
                          className="p-2.5 hover:bg-morning-50 dark:hover:bg-slate-800 transition cursor-pointer text-xs"
                        >
                          <div className="flex items-center justify-between">
                            <span className={`text-[9px] font-black uppercase px-1.5 py-0.2 rounded ${
                              al.urgenta === 'CRITIC' ? 'bg-terracotta-100 text-terracotta-700' : 'bg-amber-100 text-amber-800'
                            }`}>
                              {al.urgenta}
                            </span>
                            <span className="text-[10px] text-sage-500 font-mono">{al.vehiculNumar || 'Flotă'}</span>
                          </div>
                          <p className="font-bold text-sapphire-900 dark:text-white mt-1 line-clamp-1">{al.titlu}</p>
                          <p className="text-[11px] text-slate-600 dark:text-slate-400 line-clamp-1">{al.mesaj}</p>
                        </div>
                      ))
                    ) : (
                      <div className="p-4 text-center text-xs text-sage-500">Nu există alerte active.</div>
                    )}
                  </div>
                </div>
              </>
            )}
          </div>

          {/* USER MENU */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setIsUserMenuOpen(!isUserMenuOpen)}
              className={`fleet-tab-action flex items-center space-x-1.5 px-1.5 py-1 ${isUserMenuOpen ? 'fleet-tab-action--open' : ''}`}
            >
              <div className="w-7 h-7 rounded-lg bg-sapphire-600 text-white flex items-center justify-center font-bold text-xs shadow-xs">
                {user?.nume ? user.nume[0] : 'U'}
              </div>
              <ChevronDown className="w-3 h-3 opacity-75" />
            </button>

            {isUserMenuOpen && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setIsUserMenuOpen(false)} />
                <div className="fleet-dd-panel absolute right-0 top-full mt-2 w-56 p-2 z-50 text-xs font-bold animate-scale-up">
                  <div className="fleet-dd-header px-2.5 py-2 mb-1.5 space-y-0.5">
                    <p className="font-black text-sapphire-900 dark:text-white">{user?.nume}</p>
                    <p className="text-[10px] text-sage-500 font-mono">@{user?.username || 'utilizator'}</p>
                    <span className="inline-block mt-1 text-[9px] font-black uppercase px-1.5 py-0.5 rounded bg-sapphire-100 text-sapphire-800">
                      {user?.rol || 'OPERATOR'}
                    </span>
                  </div>

                  <div className="space-y-1">
                    <button
                      type="button"
                      onClick={() => {
                        openTab({ href: '/setari?tab=utilizatori', title: 'Utilizatori & Audit', iconName: 'Users' });
                        setIsUserMenuOpen(false);
                      }}
                      className="fleet-dd-item items-center py-1.5 text-xs font-bold"
                    >
                      <Users className="w-3.5 h-3.5 text-sapphire-600 dark:text-cyan-400 shrink-0" />
                      <span className="fleet-dd-title">Gestiune Utilizatori</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setIsUserMenuOpen(false);
                        logout();
                      }}
                      className="fleet-dd-danger text-xs font-bold"
                    >
                      <LogOut className="w-3.5 h-3.5 shrink-0" />
                      <span>Deconectare (Logout)</span>
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>

          {/* HAMBURGER BUTON MOBIL */}
          <button
            type="button"
            onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
            aria-expanded={isMobileMenuOpen}
            className={`lg:hidden fleet-tab-action w-8 h-8 ${isMobileMenuOpen ? 'fleet-tab-action--open' : ''}`}
            title="Meniu Principal"
          >
            {isMobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </div>

      {/* MOBILE DRAWER */}
      {isMobileMenuOpen && (
        <div className="fleet-mobile-drawer lg:hidden p-3 max-h-[80vh] overflow-y-auto space-y-3 shadow-xl">
          {visibleNavGroups.map((group) => {
            const hasActiveChild = group.items.some((it) => matchesNavHref(it.href, currentHref));
            const GroupIcon = group.icon;

            return (
              <div key={group.name} className="space-y-1">
                <div className="fleet-dd-header px-2 pb-1 mb-1 flex items-center justify-between">
                  <span
                    className={`text-[10px] font-black uppercase tracking-wider flex items-center gap-1.5 ${
                      hasActiveChild ? 'text-sky-600 dark:text-cyan-400' : ''
                    }`}
                  >
                    <GroupIcon className="w-3 h-3" />
                    <span>{group.name}</span>
                  </span>
                  {hasActiveChild && (
                    <span className="fleet-dd-active-badge">Activ</span>
                  )}
                </div>

                {group.items.map((item) => {
                  const ItemIcon = item.icon;
                  const isItemActive = matchesNavHref(item.href, currentHref);
                  const isOpenInBg = isOpenInBackgroundTab(item.href, tabs, activeTabId, currentHref);

                  return (
                    <button
                      key={item.href}
                      type="button"
                      aria-current={isItemActive ? 'page' : undefined}
                      onClick={() => openMenuItem(item)}
                      className={`fleet-dd-item items-center ${isItemActive ? 'fleet-dd-item--active' : ''}`}
                    >
                      <div className="fleet-dd-iconbox p-1.5 rounded-lg shrink-0">
                        <ItemIcon className="w-3.5 h-3.5" />
                      </div>
                      <div className="min-w-0 flex-1 flex items-center justify-between gap-2">
                        <span className={`fleet-dd-title text-xs truncate ${isItemActive ? 'font-extrabold' : 'font-bold'}`}>
                          {item.name}
                        </span>
                        {isItemActive ? (
                          <span className="fleet-dd-active-badge">
                            <Check className="w-2.5 h-2.5 stroke-[3]" />
                            <span>Activ</span>
                          </span>
                        ) : isOpenInBg ? (
                          <span
                            className="fleet-dd-open-dot"
                            title="Deschis în filă"
                            aria-label="Deschis în filă"
                          />
                        ) : null}
                      </div>
                    </button>
                  );
                })}
              </div>
            );
          })}

          {/* SETĂRI ÎN MENIUL MOBIL */}
          <div className="pt-1 border-t border-morning-200 dark:border-slate-800">
            <button
              type="button"
              aria-current={isSetariActive ? 'page' : undefined}
              onClick={() => {
                openTab({ href: '/setari', title: 'Setări', iconName: 'Settings' });
                setIsMobileMenuOpen(false);
              }}
              className={`fleet-dd-item items-center ${isSetariActive ? 'fleet-dd-item--active' : ''}`}
            >
              <div className="fleet-dd-iconbox p-1.5 rounded-lg shrink-0">
                <Settings className="w-3.5 h-3.5" />
              </div>
              <div className="min-w-0 flex-1 flex items-center justify-between gap-2">
                <span className={`fleet-dd-title text-xs truncate ${isSetariActive ? 'font-extrabold' : 'font-bold'}`}>
                  Setări Sistem
                </span>
                {isSetariActive ? (
                  <span className="fleet-dd-active-badge">
                    <Check className="w-2.5 h-2.5 stroke-[3]" />
                    <span>Activ</span>
                  </span>
                ) : isSetariOpenInBackground ? (
                  <span
                    className="fleet-dd-open-dot"
                    title="Deschis în filă"
                    aria-label="Deschis în filă"
                  />
                ) : null}
              </div>
            </button>
          </div>
        </div>
      )}
    </header>
  );
}
