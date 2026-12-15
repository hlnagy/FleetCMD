import type { WorkspaceTab } from './TabWorkspaceContext';

interface ParsedHref {
  pathname: string;
  params: URLSearchParams;
}

function parseHref(raw: string): ParsedHref {
  const safe = (raw || '/').trim() || '/';
  const [pathPart, queryPart] = safe.split('?');
  const normalizedPath = pathPart.length > 1 && pathPart.endsWith('/') ? pathPart.slice(0, -1) : pathPart || '/';
  return {
    pathname: normalizedPath,
    params: new URLSearchParams(queryPart || ''),
  };
}

/**
 * Determines whether a navigation menu item (`itemHref`) matches the active route (`currentHref`),
 * including query-parameterized routes such as:
 * - `/` vs `/efactura`, `/efactura?tab=efactura`, `/efactura?tab=manual`, `/efactura?tab=istoric`
 * - `/stocuri` (defaulting to `tab=depozite`) vs `/stocuri?tab=stoc|anvelope_stoc|componente`
 * - `/combustibil` (defaulting to `view='' | 'panou'`) vs `/combustibil?view=stoc|parc|analiza|import|rapoarte|admin`
 * - `/fisa-tehnica?id=...`, `/comenzi-lucru?search=...`, `/setari?tab=...`
 */
export interface MatchNavOptions {
  /** When true, `/combustibil` matches any `/combustibil?view=...` sub-view (used in single-entry menus like TabBar `+`). */
  matchAnyCombustibilView?: boolean;
}

export function matchesNavHref(
  itemHref: string,
  currentHref: string,
  options?: MatchNavOptions,
): boolean {
  const item = parseHref(itemHref);
  const current = parseHref(currentHref);

  // 1. e-Factura / Home family ('/' and '/efactura')
  if (item.pathname === '/' || item.pathname === '/efactura') {
    if (current.pathname !== '/' && current.pathname !== '/efactura') {
      return false;
    }
    const itemTab = item.params.get('tab') || 'efactura';
    const currentTab = current.params.get('tab') || 'efactura';
    return itemTab === currentTab;
  }

  // 2. Stocuri family ('/stocuri?tab=...') — missing tab defaults to 'depozite'
  if (item.pathname === '/stocuri') {
    if (current.pathname !== '/stocuri') {
      return false;
    }
    const itemTab = item.params.get('tab') || 'depozite';
    const currentTab = current.params.get('tab') || 'depozite';
    return itemTab === currentTab;
  }

  // 3. Combustibil family ('/combustibil?view=...') — missing or 'panou' maps to default dashboard
  if (item.pathname === '/combustibil') {
    if (current.pathname !== '/combustibil') {
      return false;
    }
    if (options?.matchAnyCombustibilView && !item.params.get('view')) {
      return true;
    }
    const normalizeView = (v: string | null) => (!v || v === 'panou' ? '' : v);
    return normalizeView(item.params.get('view')) === normalizeView(current.params.get('view'));
  }

  // 4. All other routes (e.g. /comenzi-lucru?search=..., /fisa-tehnica?id=..., /setari?tab=...)
  if (current.pathname !== item.pathname) {
    return false;
  }

  // If the menu item itself specifies query params, every specified param must match
  let allParamsMatch = true;
  item.params.forEach((value, key) => {
    if (current.params.get(key) !== value) {
      allParamsMatch = false;
    }
  });

  return allParamsMatch;
}

/**
 * Returns true when `itemHref` is NOT currently active, but is already open in another workspace tab.
 */
export function isOpenInBackgroundTab(
  itemHref: string,
  tabs: WorkspaceTab[],
  activeTabId: string,
  currentHref: string,
  options?: MatchNavOptions,
): boolean {
  if (matchesNavHref(itemHref, currentHref, options)) {
    return false;
  }
  return tabs.some((tab) => {
    if (tab.id === activeTabId) return false;
    return matchesNavHref(itemHref, tab.href || tab.id, options);
  });
}

/**
 * Builds a canonical `pathname?query` string from Next.js `usePathname()` and `useSearchParams()`.
 */
export function buildCurrentHref(
  pathname: string | null,
  searchParams: { toString(): string } | null,
  fallbackHref: string,
): string {
  if (!pathname) return fallbackHref || '/';
  const qs = searchParams?.toString();
  return qs ? `${pathname}?${qs}` : pathname;
}
