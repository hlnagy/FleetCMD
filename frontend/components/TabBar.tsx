"use client";

import React, { useState, useRef, useEffect, useMemo } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import {
  LayoutDashboard, FileText, ShoppingCart, History, Wrench, Clock, Truck,
  Gauge, Timer, FileCheck, Link2, PackageCheck, CircleDot, Building2,
  ShieldCheck, Droplets, ShieldAlert, BarChart3, Settings, X, Plus,
  MoreVertical, ClipboardList, Fuel, Check, Trash2, Layers
} from 'lucide-react';
import { useTabWorkspace } from '../lib/TabWorkspaceContext';
import { useAuth } from '../lib/AuthContext';
import { buildCurrentHref, isOpenInBackgroundTab, matchesNavHref } from '../lib/navMatching';

const ICON_MAP: Record<string, any> = {
  LayoutDashboard,
  FileText,
  ShoppingCart,
  History,
  Wrench,
  ClipboardList,
  Clock,
  Truck,
  Gauge,
  Timer,
  FileCheck,
  Link2,
  PackageCheck,
  CircleDot,
  Building2,
  ShieldCheck,
  Droplets,
  Fuel,
  ShieldAlert,
  BarChart3,
  Settings,
};

interface QuickModule {
  title: string;
  href: string;
  icon: any;
  isInvoiceModule?: boolean;
}

const QUICK_MODULES: QuickModule[] = [
  { title: 'ANAF e-Factura', href: '/', icon: FileText, isInvoiceModule: true },
  { title: 'Recepție Manuală', href: '/efactura?tab=manual', icon: ShoppingCart, isInvoiceModule: true },
  { title: 'Istoric Facturi', href: '/efactura?tab=istoric', icon: History, isInvoiceModule: true },
  { title: 'Deviz de Lucru', href: '/comenzi-lucru', icon: Wrench },
  { title: 'Comenzi', href: '/comenzi', icon: ClipboardList },
  { title: 'Planificator Revizii', href: '/mentenanta', icon: Clock },
  { title: 'Anvelope', href: '/anvelope', icon: CircleDot },
  { title: 'Uleiuri & Filtre', href: '/fluide', icon: Droplets },
  { title: 'Fișă Tehnică', href: '/fisa-tehnica', icon: Truck },
  { title: 'Actualizare KM', href: '/import-km', icon: Gauge },
  { title: 'Ore Funcționare', href: '/ore-functionare', icon: Timer },
  { title: 'Documente Flotă', href: '/documente', icon: FileCheck },
  { title: 'Ansambluri', href: '/ansambluri', icon: Link2 },
  { title: 'Depozite', href: '/stocuri?tab=depozite', icon: Building2 },
  { title: 'Piese', href: '/stocuri?tab=stoc', icon: PackageCheck },
  { title: 'Magazie Anvelope', href: '/stocuri?tab=anvelope_stoc', icon: CircleDot },
  { title: 'Garanții Componente', href: '/stocuri?tab=componente', icon: ShieldCheck },
  { title: 'Combustibil', href: '/combustibil', icon: Fuel },
  { title: 'Rapoarte Flotă', href: '/rapoarte', icon: BarChart3 },
  { title: 'Alerte Active', href: '/alerte', icon: ShieldAlert },
  { title: 'Setări', href: '/setari', icon: Settings },
];

export default function TabBar() {
  const { tabs, activeTabId, openTab, closeTab, closeOtherTabs, closeAllTabs } = useTabWorkspace();
  const { user } = useAuth();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const [isQuickMenuOpen, setIsQuickMenuOpen] = useState(false);
  const [quickMenuAlignRight, setQuickMenuAlignRight] = useState(false);
  const [isTabOptionsOpen, setIsTabOptionsOpen] = useState(false);

  const tabListRef = useRef<HTMLDivElement>(null);
  const tabRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const plusBtnRef = useRef<HTMLButtonElement>(null);

  const activeTabObj = useMemo(
    () => tabs.find((t) => t.id === activeTabId),
    [tabs, activeTabId],
  );

  const currentHref = useMemo(
    () => buildCurrentHref(pathname, searchParams, activeTabObj?.href || activeTabId),
    [pathname, searchParams, activeTabObj?.href, activeTabId],
  );

  const visibleQuickModules = useMemo(
    () => QUICK_MODULES.filter((m) => !(user?.rol === 'VIEWER' && m.isInvoiceModule)),
    [user?.rol],
  );

  // Auto-scroll active tab into view whenever activeTabId or tabs list changes
  useEffect(() => {
    const activeEl = tabRefs.current[activeTabId];
    if (activeEl && typeof activeEl.scrollIntoView === 'function') {
      activeEl.scrollIntoView({
        inline: 'nearest',
        block: 'nearest',
        behavior: 'smooth',
      });
    }
  }, [activeTabId, tabs.length]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsQuickMenuOpen(false);
        setIsTabOptionsOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const getIcon = (iconName: string) => {
    const Component = ICON_MAP[iconName] || FileText;
    return <Component className="w-3.5 h-3.5 shrink-0" />;
  };

  const handleWheel = (e: React.WheelEvent) => {
    if (tabListRef.current && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      tabListRef.current.scrollLeft += e.deltaY;
    }
  };

  const handleToggleQuickMenu = () => {
    if (!isQuickMenuOpen && plusBtnRef.current) {
      const rect = plusBtnRef.current.getBoundingClientRect();
      setQuickMenuAlignRight(window.innerWidth - rect.left < 312);
    }
    setIsTabOptionsOpen(false);
    setIsQuickMenuOpen((prev) => !prev);
  };

  return (
    <div
      role="tablist"
      aria-label="File deschise"
      className="fleet-tabbar px-3 sm:px-5 flex items-end justify-between gap-2 select-none relative z-30 shrink-0"
    >
      {/* STÂNGA + CENTRU: FÜLEK SÁVJA + ÚJ FÜL (+) GOMB (SOHASEM VÁGJA LE AZ OVERFLOW!) */}
      <div className="flex items-end flex-1 min-w-0 gap-1">
        <div
          ref={tabListRef}
          onWheel={handleWheel}
          className="fleet-tabbar-scroll flex items-end overflow-x-auto no-scrollbar scroll-smooth min-w-0 max-w-full"
        >
          {tabs.map((tab, idx) => {
            const isActive = tab.id === activeTabId;
            const nextTab = tabs[idx + 1];
            const isNextActive = nextTab ? nextTab.id === activeTabId : false;
            const isDashboard = tab.id === '/' || tab.href === '/';

            return (
              <React.Fragment key={tab.id}>
                <div
                  ref={(el) => {
                    tabRefs.current[tab.id] = el;
                  }}
                  role="tab"
                  aria-selected={isActive}
                  tabIndex={0}
                  onClick={() => openTab(tab)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      openTab(tab);
                    }
                  }}
                  onAuxClick={(e) => {
                    // Middle click closes tab (except permanent Home tab)
                    if (e.button === 1 && !isDashboard) {
                      e.preventDefault();
                      closeTab(tab.id);
                    }
                  }}
                  className={`group fleet-tab ${isActive ? 'fleet-tab--active' : 'fleet-tab--inactive'}`}
                  title={
                    isDashboard
                      ? 'Facturi ANAF e-Factura (Pagină Principală Permanentă)'
                      : `${tab.title} (Clic mijloc pentru închidere)`
                  }
                >
                  <span className="fleet-tab-icon">{getIcon(tab.iconName)}</span>
                  <span className="truncate max-w-[140px] sm:max-w-[190px] text-[11.5px] sm:text-xs">
                    {tab.title}
                  </span>
                  {tab.badge && (
                    <span className="px-1.5 py-0.2 bg-terracotta-500 text-white rounded-full text-[9px] font-black">
                      {tab.badge}
                    </span>
                  )}
                  {/* Dashboard tab cannot be closed: no X button */}
                  {!isDashboard && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        closeTab(tab.id);
                      }}
                      className={`fleet-tab-close ml-0.5 ${
                        isActive ? 'opacity-90 hover:opacity-100' : 'opacity-45 group-hover:opacity-100'
                      }`}
                      title="Închide fila"
                      aria-label={`Închide fila ${tab.title}`}
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>

                {/* Subtle divider between adjacent inactive tabs */}
                {nextTab && !isActive && !isNextActive && (
                  <span className="fleet-tab-divider" aria-hidden="true" />
                )}
              </React.Fragment>
            );
          })}
        </div>

        {/* PLUS BUTTON (+ DESCHIDE TAB NOU) — outside overflow-x-auto so popup never clips */}
        <div className="relative shrink-0 mb-1.5 ml-0.5">
          <button
            ref={plusBtnRef}
            type="button"
            onClick={handleToggleQuickMenu}
            aria-expanded={isQuickMenuOpen}
            className={`fleet-tab-action w-7 h-7 ${isQuickMenuOpen ? 'fleet-tab-action--open' : ''}`}
            title="Deschide modul nou în filă"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>

          {/* POPUP LISTĂ MODULE PENTRU DESCHIDERE RAPIDĂ */}
          {isQuickMenuOpen && (
            <>
              <div className="fixed inset-0 z-40" onClick={() => setIsQuickMenuOpen(false)} />
              <div
                className={`fleet-dd-panel absolute top-full mt-2 w-72 p-2 z-50 max-h-[26rem] overflow-y-auto animate-scale-up ${
                  quickMenuAlignRight ? 'right-0' : 'left-0'
                }`}
              >
                <div className="fleet-dd-header px-2.5 pb-1.5 mb-1.5 flex items-center justify-between">
                  <span className="text-[10px] font-black uppercase tracking-wider">
                    Deschide Modul în Filă
                  </span>
                  <span className="text-[10px] font-semibold opacity-75">
                    {tabs.length} {tabs.length === 1 ? 'deschisă' : 'deschise'}
                  </span>
                </div>

                <div className="space-y-0.5">
                  {visibleQuickModules.map((m) => {
                    const ModIcon = m.icon;
                    const matchOpts = { matchAnyCombustibilView: true };
                    const isItemActive = matchesNavHref(m.href, currentHref, matchOpts);
                    const isOpenInBg = isOpenInBackgroundTab(m.href, tabs, activeTabId, currentHref, matchOpts);

                    return (
                      <button
                        key={m.href}
                        type="button"
                        aria-current={isItemActive ? 'page' : undefined}
                        onClick={() => {
                          openTab({ href: m.href, title: m.title });
                          setIsQuickMenuOpen(false);
                        }}
                        className={`fleet-dd-item items-center py-1.5 ${isItemActive ? 'fleet-dd-item--active' : ''}`}
                      >
                        <div className="fleet-dd-iconbox p-1.5 rounded-lg shrink-0">
                          <ModIcon className="w-3.5 h-3.5" />
                        </div>
                        <div className="min-w-0 flex-1 flex items-center justify-between gap-2">
                          <span className={`fleet-dd-title text-xs truncate ${isItemActive ? 'font-extrabold' : 'font-bold'}`}>
                            {m.title}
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
              </div>
            </>
          )}
        </div>
      </div>

      {/* DREAPTA: OPȚIUNI FILE (ÎNCHIDE CELELALTE / TOATE) */}
      <div className="relative shrink-0 mb-1.5">
        <button
          type="button"
          onClick={() => {
            setIsQuickMenuOpen(false);
            setIsTabOptionsOpen((prev) => !prev);
          }}
          aria-expanded={isTabOptionsOpen}
          className={`fleet-tab-action w-7 h-7 ${isTabOptionsOpen ? 'fleet-tab-action--open' : ''}`}
          title="Opțiuni File"
        >
          <MoreVertical className="w-3.5 h-3.5" />
        </button>

        {isTabOptionsOpen && (
          <>
            <div className="fixed inset-0 z-40" onClick={() => setIsTabOptionsOpen(false)} />
            <div className="fleet-dd-panel absolute right-0 top-full mt-2 w-52 p-1.5 z-50 text-xs font-bold space-y-1 animate-scale-up">
              <div className="fleet-dd-header px-2.5 py-1 mb-1 text-[10px] font-black uppercase tracking-wider">
                Gestionare File ({tabs.length})
              </div>
              <button
                type="button"
                onClick={() => {
                  closeOtherTabs(activeTabId);
                  setIsTabOptionsOpen(false);
                }}
                className="fleet-dd-item items-center py-1.5 text-xs font-bold"
              >
                <Layers className="w-3.5 h-3.5 opacity-75 shrink-0" />
                <span className="fleet-dd-title">Închide celelalte file</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  closeAllTabs();
                  setIsTabOptionsOpen(false);
                }}
                className="fleet-dd-danger text-xs font-bold"
              >
                <Trash2 className="w-3.5 h-3.5 shrink-0" />
                <span>Închide toate filele</span>
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
