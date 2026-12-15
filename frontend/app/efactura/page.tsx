"use client";

import { useState, useEffect, useMemo, useRef, Suspense } from 'react';
import Link from 'next/link';
import { useSearchParams, useRouter } from 'next/navigation';
import {
  FileText, RefreshCw, CheckCircle2, AlertTriangle, Download, Plus, Search,
  Settings, Clock, Building2, Layers, Check, X, ShieldCheck, ArrowRight,
  PackageCheck, Trash2, ChevronRight, Eye, Code, ExternalLink, Calendar, Zap,
  HelpCircle, BookOpen, Key, CheckCircle, Shield, ArrowUpDown, ArrowUp, ArrowDown,
  ShoppingCart, History, Tag, ShieldAlert, Droplets, Sparkles,
  Truck, Database, Wrench, RotateCcw, CircleDot
} from 'lucide-react';

import { API_BASE_URL } from '@/lib/api';
import { showConfirm, showToast } from '@/lib/swal';
import { openFacturaPdf } from '@/lib/facturaPdf';
import { useAuth } from '@/lib/AuthContext';
import SearchableCombobox, { ComboboxOption } from '@/components/SearchableCombobox';
import FilterableSelect from '@/components/FilterableSelect';
import {
  FALLBACK_TIPURI_FLUIDE,
  TipFluidDef,
  detectTipLichidFromStockText,
  isNormTrackableCategoryOrItem,
  normalizeTipuriFluideList,
} from '@/lib/fluids';
import { isTireItem } from '@/lib/tires';
import ItemTrasabilitateModal from '@/components/efactura/ItemTrasabilitateModal';

function detectFluidPackaging(descriere?: string, unitateMasura?: string): {
  isPackagedFluid: boolean;
  detectedVolume: number | null;
  detectedUnit: 'L' | 'kg';
  rawMatch?: string;
} {
  if (!descriere) return { isPackagedFluid: false, detectedVolume: null, detectedUnit: 'L' };
  const text = String(descriere).trim();
  const rawUm = (unitateMasura || 'buc').trim().toLowerCase();
  const isAlreadyDirectUnit = ['l', 'ltr', 'litru', 'litri', 'k62', 'kg', 'kgm'].includes(rawUm);

  // 1. Căutare volum în Litri: ex: 60 ltr, 60ltr, 60 l, 60l, 60 litri, 208 L, 20 L, 5 L, 1000 L, 0.5 L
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

interface CategoryResolution {
  categorie: string;
  subcategorie: string;
  confidence: 'HIGH' | 'MEDIUM' | 'LOW';
}

const GENERIC_SUBCAT_MODIFIERS = new Set([
  'ulei', 'oil', 'filtru', 'filter', 'lichid', 'fluid', 'piesa', 'piese', 'alte',
  'pentru', 'si', '&', 'cu', 'de', 'la', 'in', 'pt', 'buc', 'ltr', 'litri',
  'iarna', 'vara', 'mare', 'mica', 'mic', 'nou', 'vechi', 'fata', 'spate',
  'stanga', 'dreapta', 'alb', 'negru', 'rosu', 'albastru', 'verde', 'galben', 'gri',
  'auto', 'manual', 'set', 'kit', 'tip', 'pro', 'max', 'mini', 'super', 'extra', 'flex', 'therm',
]);

const NON_FLUID_ITEM_REGEX =
  /\b(manus[ia]|cizm[ae]|bocanc|salopet[ae]|casc[ae]|ochelar|vest[ae]|geac[ae]|pantalon|tricou|echipament|protectie|surub|piulit|saib[ae]|colier|coliere|bec|becuri|sigurant|cablu|furtun|cure[al]|rulment|garnitur|simering|pomp[ae]|senzor|electrod|disc|panz[ae]|perie|spray|degresant|degripant|curatitor|vopsea|grund|diluant|spuma|sapun|lavet|carpa|banda|scotch|silicon|adeziv)\b/i;

function findDynamicSubcat(desc: string, subcats: any[], strictCrossCategory = false): string {
  if (!desc || !Array.isArray(subcats) || subcats.length === 0) return '';
  const cleanDesc = desc.toLowerCase();

  // 1. Direct core name match (ex: dacă descrierea conține nucleul numelui subcategoriei)
  for (const sub of subcats) {
    const sName = (sub.nume || '').toLowerCase();
    const coreName = sName.replace(/^(ulei|filtru|lichid)\s+/i, '').replace(/\(.*?\)/g, '').trim();
    if (coreName.length >= 4 && !GENERIC_SUBCAT_MODIFIERS.has(coreName) && cleanDesc.includes(coreName)) {
      return sub.nume;
    }
  }

  // 2. Potrivire pe bază de suprapunere de cuvinte cheie semnificative (fără modificatori generici gen 'iarna', 'vara')
  let bestSub = '';
  let highestScore = 0;

  for (const sub of subcats) {
    const sName = (sub.nume || '').toLowerCase();
    const keywords = sName
      .replace(/[^a-z0-9]/gi, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 3 && !GENERIC_SUBCAT_MODIFIERS.has(w));

    if (keywords.length === 0) continue;

    let score = 0;
    let matchedCount = 0;
    for (const kw of keywords) {
      const kwRegex = new RegExp(`(?:^|[^a-z0-9])${kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i');
      if (kwRegex.test(cleanDesc)) {
        score += kw.length;
        matchedCount++;
      }
    }

    // La căutarea între categorii diferite (step 5), dacă subcategoria are >= 2 cuvinte cheie,
    // cerem potrivirea a cel puțin 2 cuvinte (sau >= 60% din cuvintele ei cheie) pentru a evita potriviri false.
    if (strictCrossCategory && keywords.length >= 2 && matchedCount < 2) {
      continue;
    }

    if (score > highestScore) {
      highestScore = score;
      bestSub = sub.nume;
    }
  }

  return highestScore >= 4 ? bestSub : '';
}

function resolveCategoryAndSubcategory(descriere?: string, categorii: any[] = []): CategoryResolution {
  // Găsim categoria "Alte" din DB (sau fallback 'Alte') și subcategoria "Alte piese"
  const alteCat = categorii.find(c => (c.nume || '').trim().toLowerCase() === 'alte')
    || categorii.find(c => /alte/i.test(c.nume || ''));
  const alteSub = alteCat?.subcategorii?.find((s: any) => /alte\s*piese/i.test(s.nume || ''))?.nume
    || (alteCat?.subcategorii && alteCat.subcategorii.length > 0 ? alteCat.subcategorii[0].nume : 'Alte piese');
  const defaultCatNume = alteCat?.nume || 'Alte';
  const defaultSubNume = alteSub || 'Alte piese';

  if (!descriere || !Array.isArray(categorii) || categorii.length === 0) {
    return {
      categorie: defaultCatNume,
      subcategorie: defaultSubNume,
      confidence: 'LOW',
    };
  }

  const desc = String(descriere).toLowerCase();
  let matchedCat: any = null;
  let matchedSub = '';
  let confidence: 'HIGH' | 'MEDIUM' | 'LOW' = 'LOW';

  // 1. FILTRE (prioritizat înainte de fluide dacă descrierea include filtru / filter)
  const isFiltru = /filtru|filter/i.test(desc);

  // 2. FLUIDE / ULEIURI / LUBRIFIANȚI
  const isMotorOil = /10w[- ]?40|15w[- ]?40|5w[- ]?30|5w[- ]?40|0w[- ]?30|0w[- ]?20|super 2000|super 3000|delvac|rubia|urania|rimula|ulei motor|engine oil/i.test(desc);
  const isHydraulicOil = /hidraulic|hlp|hvlp|tellus|dte\s*25|renolin/i.test(desc);
  const isTransmisieOil = /transmisie|diferential|80w[- ]?90|75w[- ]?90|85w[- ]?140|atf|gear|spirax|ls90/i.test(desc);
  const isVaselina = /vaselina|unsoare|grease|greasa|ep2|li-ca/i.test(desc);
  const isAntigel = /antigel|coolant|g12|g11|g13|glacelf/i.test(desc);
  const isAdblue = /adblue|uree|nox/i.test(desc);
  const isFluidGeneral = isMotorOil || isHydraulicOil || isTransmisieOil || isVaselina || isAntigel || isAdblue || /ulei|oil|lubrifian/i.test(desc);

  // 3. ANVELOPE
  const isAnvelopa = isTireItem({ denumire: descriere });

  // 4. FRÂNE & SUSPENSIE
  const isFrana = /placut|placute|disc frana|etrier|tambur|sabot|frana|cama frana|perna aer|bucsa|bucse/i.test(desc);

  // Găsim categoriile țintă din DB
  const fluidCat = categorii.find(c => c.esteFluid === true || /lubrifian|ulei|fluid/i.test(c.nume));
  const filtruCat = categorii.find(c => /filtr/i.test(c.nume));
  const anvelopaCat = categorii.find(c => /anvelop/i.test(c.nume));
  const franaCat = categorii.find(c => /frân|fran|suspens/i.test(c.nume));

  if (isFiltru && filtruCat) {
    matchedCat = filtruCat;
    confidence = 'HIGH';
    const subcats: any[] = filtruCat.subcategorii || [];
    const dynMatch = findDynamicSubcat(desc, subcats);
    if (dynMatch) matchedSub = dynMatch;
    else if (/ulei|oil/i.test(desc)) matchedSub = subcats.find(s => /ulei/i.test(s.nume))?.nume || '';
    else if (/aer|air/i.test(desc)) matchedSub = subcats.find(s => /aer/i.test(s.nume))?.nume || '';
    else if (/combustibil|motorina|fuel/i.test(desc)) matchedSub = subcats.find(s => /combustibil|motorin/i.test(s.nume))?.nume || '';
    else if (/hidraulic/i.test(desc)) matchedSub = subcats.find(s => /hidraulic/i.test(s.nume))?.nume || '';
    else if (/polen|habitaclu/i.test(desc)) matchedSub = subcats.find(s => /polen|habitaclu/i.test(s.nume))?.nume || '';
    else if (/uscator|aer comprimat/i.test(desc)) matchedSub = subcats.find(s => /uscator|aer comprimat/i.test(s.nume))?.nume || '';
    else matchedSub = subcats[0]?.nume || '';
  } else if (isFluidGeneral && fluidCat) {
    matchedCat = fluidCat;
    confidence = 'HIGH';
    const subcats: any[] = fluidCat.subcategorii || [];
    const dynMatch = findDynamicSubcat(desc, subcats);
    if (dynMatch) {
      matchedSub = dynMatch;
    } else if (isMotorOil) {
      matchedSub = subcats.find(s => /motor/i.test(s.nume))?.nume || '';
    } else if (isHydraulicOil) {
      matchedSub = subcats.find(s => /hidraulic/i.test(s.nume))?.nume || '';
    } else if (isTransmisieOil) {
      if (/punte.*liebherr|liebherr.*punte/i.test(desc)) matchedSub = subcats.find(s => /punte.*liebherr/i.test(s.nume))?.nume || '';
      else if (/cutie.*liebherr|liebherr.*cutie/i.test(desc)) matchedSub = subcats.find(s => /cutie.*liebherr/i.test(s.nume))?.nume || '';
      else if (/cutie.*manual/i.test(desc)) matchedSub = subcats.find(s => /manual/i.test(s.nume))?.nume || '';
      else if (/cutie.*automat|atf/i.test(desc)) matchedSub = subcats.find(s => /automat/i.test(s.nume))?.nume || '';
      if (!matchedSub) matchedSub = subcats.find(s => /transmis/i.test(s.nume))?.nume || '';
    } else if (isVaselina) {
      matchedSub = subcats.find(s => /vaselin|unsoare|greas/i.test(s.nume))?.nume || '';
    } else if (isAntigel) {
      if (/g11|albastr/i.test(desc)) matchedSub = subcats.find(s => /g11|albastr/i.test(s.nume))?.nume || '';
      else if (/g12|roz/i.test(desc)) matchedSub = subcats.find(s => /g12|roz/i.test(s.nume))?.nume || '';
      if (!matchedSub) matchedSub = subcats.find(s => /antigel|racire/i.test(s.nume))?.nume || '';
    } else if (isAdblue) {
      matchedSub = subcats.find(s => /adblue|uree/i.test(s.nume))?.nume || '';
    } else {
      matchedSub = subcats[0]?.nume || '';
    }
  } else if (isAnvelopa && anvelopaCat) {
    matchedCat = anvelopaCat;
    confidence = 'HIGH';
    const subcats: any[] = anvelopaCat.subcategorii || [];
    const dynMatch = findDynamicSubcat(desc, subcats);
    if (dynMatch) matchedSub = dynMatch;
    else if (/385\/65|remorc/i.test(desc)) matchedSub = subcats.find(s => /remorc/i.test(s.nume))?.nume || '';
    else if (/315\/80|tract/i.test(desc)) matchedSub = subcats.find(s => /tract/i.test(s.nume))?.nume || '';
    else if (/directie/i.test(desc)) matchedSub = subcats.find(s => /direct/i.test(s.nume))?.nume || '';
    else if (/komatsu|vola/i.test(desc)) matchedSub = subcats.find(s => /komatsu|vola/i.test(s.nume))?.nume || '';
    else matchedSub = subcats[0]?.nume || '';
  } else if (isFrana && franaCat) {
    matchedCat = franaCat;
    confidence = 'MEDIUM';
    const subcats: any[] = franaCat.subcategorii || [];
    const dynMatch = findDynamicSubcat(desc, subcats);
    if (dynMatch) matchedSub = dynMatch;
    else if (/placut/i.test(desc)) matchedSub = subcats.find(s => /placut/i.test(s.nume))?.nume || '';
    else if (/disc|tambur/i.test(desc)) matchedSub = subcats.find(s => /disc|tambur/i.test(s.nume))?.nume || '';
    else if (/perna|bucsa|bucse/i.test(desc)) matchedSub = subcats.find(s => /buc|pern/i.test(s.nume))?.nume || '';
    else matchedSub = subcats[0]?.nume || '';
  } else {
    // 5. CĂUTARE DINAMICĂ ÎN TOATE CELELALTE CATEGORII DIN BAZA DE DATE
    // Excludem 'Alte', 'Anvelope' și protejăm categoriile de fluide împotriva articolelor non-fluid (ex: mănuși iarnă -> lichid parbriz iarnă)
    const isExplicitNonFluid = NON_FLUID_ITEM_REGEX.test(desc);
    const hasFluidIndicator = /\b(lichid|parbriz|spalare|ulei|antigel|adblue|vaselin|unsoare|grease|fluid|lubrifiant|racire|solutie)\b/i.test(desc);

    for (const c of categorii) {
      const cLow = (c.nume || '').trim().toLowerCase();
      if (cLow === 'alte' || cLow.includes('anvelop')) continue;
      const isCatFluid = c.esteFluid === true || /lubrifian|ulei|fluid|antigel|adblue|racire|lichid|parbriz/i.test(cLow);
      if (isCatFluid && (isExplicitNonFluid || !hasFluidIndicator)) continue;
      const cSubcats = c.subcategorii || [];
      const dynSub = findDynamicSubcat(desc, cSubcats, true);
      if (dynSub) {
        matchedCat = c;
        matchedSub = dynSub;
        confidence = 'HIGH';
        break;
      }
    }
  }

  // DACĂ PROGRAMUL NU A RECUNOSCUT CATEGORIA (confidence LOW) -> IMPLICIT "Alte" & "Alte piese"
  if (!matchedCat) {
    return {
      categorie: defaultCatNume,
      subcategorie: defaultSubNume,
      confidence: 'LOW',
    };
  }

  return {
    categorie: matchedCat.nume,
    subcategorie: matchedSub || (matchedCat.nume.trim().toLowerCase() === 'alte' ? defaultSubNume : ''),
    confidence,
  };
}

async function extractApiErrorMessage(res: Response, fallbackMsg: string): Promise<string> {
  if (res.status === 401) {
    return 'Sesiunea a expirat! Vă rugăm să vă autentificați din nou.';
  }
  if (res.status === 403) {
    return 'Acces restricționat: nu aveți permisiunea necesară pentru această operațiune.';
  }
  if (res.status === 502 || res.status === 503 || res.status === 504) {
    return 'Serverul se inițializează sau nu a răspuns la timp. Vă rugăm să reîncercați în câteva secunde.';
  }
  try {
    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      const err = await res.json();
      const rawMsg = Array.isArray(err?.message) ? err.message.join(', ') : err?.message;
      if (rawMsg) return String(rawMsg);
    } else {
      const text = await res.text();
      if (text && text.length < 300) return text;
    }
  } catch {
    // ignore parse errors
  }
  return `${fallbackMsg} (HTTP ${res.status})`;
}

// Module-level persistent cache across tab switching
interface EFacturaPersistentCache {
  facturi?: any[];
  config?: any;
  depozite?: any[];
  categoriiStoc?: any[];
  tipuriFluide?: TipFluidDef[];
  stocuriFlota?: any[];
  intrariHistory?: any[];
  selectedFactura?: any;
  selectedFacturaIds?: string[];
  searchQuery?: string;
  stareFilter?: string;
  lunaFilter?: string;
  activeTab?: 'efactura' | 'manual' | 'istoric';
  lastFetchTime?: number;
  lastToken?: string | null;
}

const efacturaCache: EFacturaPersistentCache = {};

function EFacturaContent() {
  const { user: authUser, token: authToken, isAdmin, authFetch } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const tabParam = searchParams?.get('tab');

  const [activeTab, setActiveTab] = useState<'efactura' | 'manual' | 'istoric'>(() => {
    if (tabParam && ['efactura', 'manual', 'istoric'].includes(tabParam)) return tabParam as any;
    return efacturaCache.activeTab || 'efactura';
  });

  const initialSearch = searchParams?.get('search') || searchParams?.get('q') || efacturaCache.searchQuery || '';
  const [searchQuery, setSearchQuery] = useState(initialSearch);
  const [stareFilter, setStareFilter] = useState(() => efacturaCache.stareFilter || (initialSearch ? 'TOATE' : 'NEPROCESAT'));
  const [lunaFilter, setLunaFilter] = useState<'TOATE' | string>(() => efacturaCache.lunaFilter || 'TOATE');

  // Ascultăm schimbarea tab-ului sau a căutării din URL / Sidebar / Robi Hyperlink
  useEffect(() => {
    if (tabParam && ['efactura', 'manual', 'istoric'].includes(tabParam)) {
      setActiveTab(tabParam as any);
      efacturaCache.activeTab = tabParam as any;
    }
    const q = searchParams?.get('search') || searchParams?.get('q');
    if (q) {
      setSearchQuery(q);
      setStareFilter('TOATE');
      setLunaFilter('TOATE');
      efacturaCache.searchQuery = q;
      efacturaCache.stareFilter = 'TOATE';
      efacturaCache.lunaFilter = 'TOATE';
    }
  }, [tabParam, searchParams]);

  // Keep cache in sync with local filter states
  useEffect(() => {
    efacturaCache.searchQuery = searchQuery;
    efacturaCache.stareFilter = stareFilter;
    efacturaCache.lunaFilter = lunaFilter;
    efacturaCache.activeTab = activeTab;
  }, [searchQuery, stareFilter, lunaFilter, activeTab]);

  const [facturi, setFacturi] = useState<any[]>(() => efacturaCache.facturi || []);
  const [config, setConfig] = useState<any>(() => efacturaCache.config || null);
  const [depozite, setDepozite] = useState<any[]>(() => efacturaCache.depozite || []);
  const [categoriiStoc, setCategoriiStoc] = useState<any[]>(() => efacturaCache.categoriiStoc || []);
  const [tipuriFluide, setTipuriFluide] = useState<TipFluidDef[]>(() => efacturaCache.tipuriFluide || FALLBACK_TIPURI_FLUIDE);
  const [stocuriFlota, setStocuriFlota] = useState<any[]>(() => efacturaCache.stocuriFlota || []);

  const [loading, setLoading] = useState(() => !efacturaCache.facturi || efacturaCache.facturi.length === 0);
  const [syncing, setSyncing] = useState(false);
  const [selectedZile, setSelectedZile] = useState(60);
  const syncPollIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    return () => {
      if (syncPollIntervalRef.current) {
        clearInterval(syncPollIntervalRef.current);
        syncPollIntervalRef.current = null;
      }
    };
  }, []);

  // STARE PENTRU RECEPȚIE MANUALĂ & ISTORIC FACTURI
  const MANUAL_INVOICE_STORAGE_KEY = 'fleetcmd_manual_reception_last_invoice';
  const MANUAL_SUPPLIERS_STORAGE_KEY = 'fleetcmd_manual_reception_suppliers_history';
  const manualInvoiceHydratedRef = useRef(false);
  const [bevDepozitId, setBevDepozitId] = useState('');
  const [bevCodArticol, setBevCodArticol] = useState('');
  const [bevDenumire, setBevDenumire] = useState('');
  const [bevCategorie, setBevCategorie] = useState('PIESE_AUTO');
  const [bevSubcategorie, setBevSubcategorie] = useState('');
  const [bevTipLichid, setBevTipLichid] = useState('NICIUNUL');
  const [bevMarcaUlei, setBevMarcaUlei] = useState('');
  const [bevFurnizor, setBevFurnizor] = useState('');
  const [bevNumarFactura, setBevNumarFactura] = useState('');
  const [bevDataFactura, setBevDataFactura] = useState(() => new Date().toISOString().split('T')[0]);
  const [bevMotivManual, setBevMotivManual] = useState('');
  const [bevUM, setBevUM] = useState('buc');
  const [bevPretTotal, setBevPretTotal] = useState<string>('0');
  const [bevCantitate, setBevCantitate] = useState<string>('1');
  const [bevAreGarantie, setBevAreGarantie] = useState(false);
  const [bevSerieUnica, setBevSerieUnica] = useState('');
  const [bevDurataGarantieLuni, setBevDurataGarantieLuni] = useState(24);
  const [bevDurataGarantieRulaj, setBevDurataGarantieRulaj] = useState(2000);
  const [bevObservatii, setBevObservatii] = useState('');
  const [intrariHistory, setIntrariHistory] = useState<any[]>(() => efacturaCache.intrariHistory || []);
  const [searchQueryHistory, setSearchQueryHistory] = useState('');

  // Autocomplete Furnizor (Recepție Manuală)
  const [savedManualSuppliers, setSavedManualSuppliers] = useState<string[]>([]);
  const [furnizorDropdownOpen, setFurnizorDropdownOpen] = useState(false);
  const [furnizorActiveIdx, setFurnizorActiveIdx] = useState(0);

  // Restaurează datele ultimei facturi manuale + istoricul local al furnizorilor din localStorage
  useEffect(() => {
    try {
      const raw = localStorage.getItem(MANUAL_INVOICE_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (typeof parsed?.furnizor === 'string') setBevFurnizor(parsed.furnizor);
        if (typeof parsed?.numarFactura === 'string') setBevNumarFactura(parsed.numarFactura);
        if (typeof parsed?.dataFactura === 'string' && parsed.dataFactura.trim()) {
          setBevDataFactura(parsed.dataFactura);
        }
        if (typeof parsed?.motivManual === 'string') setBevMotivManual(parsed.motivManual);
      }
      const rawSuppliers = localStorage.getItem(MANUAL_SUPPLIERS_STORAGE_KEY);
      if (rawSuppliers) {
        const parsedList = JSON.parse(rawSuppliers);
        if (Array.isArray(parsedList)) {
          setSavedManualSuppliers(parsedList.filter((s) => typeof s === 'string' && s.trim().length > 0));
        }
      }
    } catch {
      // ignoră erorile de citire localStorage
    } finally {
      manualInvoiceHydratedRef.current = true;
    }
  }, []);

  // Memorare automată a ultimului Furnizor, Nr. Factură, Dată Factură și Motiv Recepție Manuală
  useEffect(() => {
    if (!manualInvoiceHydratedRef.current) return;
    try {
      localStorage.setItem(
        MANUAL_INVOICE_STORAGE_KEY,
        JSON.stringify({
          furnizor: bevFurnizor,
          numarFactura: bevNumarFactura,
          dataFactura: bevDataFactura,
          motivManual: bevMotivManual,
        }),
      );
    } catch {
      // ignoră erorile de scriere localStorage
    }
  }, [bevFurnizor, bevNumarFactura, bevDataFactura, bevMotivManual]);

  // Aliniază categoria selectată la o categorie validă din nomenclator când se încarcă categoriile
  useEffect(() => {
    if (categoriiStoc.length > 0 && !categoriiStoc.some((c: any) => c.nume === bevCategorie)) {
      setBevCategorie(categoriiStoc[0].nume);
    }
  }, [categoriiStoc, bevCategorie]);

  const addManualSupplierToHistory = (rawName: string) => {
    const clean = rawName.trim();
    if (!clean) return;
    setSavedManualSuppliers((prev) => {
      const next = [clean, ...prev.filter((item) => item.trim().toLowerCase() !== clean.toLowerCase())].slice(0, 200);
      try {
        localStorage.setItem(MANUAL_SUPPLIERS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const normalizeSupplierSearch = (val: string) =>
    val
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();

  // Lista completă și deduplicată de firme/furnizori introduși anterior (Recepții Manuale + Istoric Stoc + e-Factura SPV)
  const manualSupplierOptions = useMemo(() => {
    const map = new Map<string, { nume: string; source: 'Istoric' | 'e-Factura' }>();
    const addEntry = (raw?: string | null, source: 'Istoric' | 'e-Factura' = 'Istoric') => {
      const clean = String(raw || '').replace(/\s+/g, ' ').trim();
      if (!clean) return;
      const key = normalizeSupplierSearch(clean);
      if (!key) return;
      if (!map.has(key)) {
        map.set(key, { nume: clean, source });
      }
    };
    savedManualSuppliers.forEach((s) => addEntry(s, 'Istoric'));
    (intrariHistory || []).forEach((i: any) => addEntry(i?.furnizor, 'Istoric'));
    (facturi || []).forEach((f: any) => addEntry(f?.numeVanzator, 'e-Factura'));
    return Array.from(map.values()).sort((a, b) =>
      a.nume.localeCompare(b.nume, 'ro', { sensitivity: 'base' }),
    );
  }, [savedManualSuppliers, intrariHistory, facturi]);

  const filteredManualSuppliers = useMemo(() => {
    const qNorm = normalizeSupplierSearch(bevFurnizor);
    if (!qNorm) return manualSupplierOptions.slice(0, 12);
    const matches = manualSupplierOptions.filter((opt) =>
      normalizeSupplierSearch(opt.nume).includes(qNorm),
    );
    // Prioritizează potrivirile care încep cu textul tastat
    matches.sort((a, b) => {
      const aStarts = normalizeSupplierSearch(a.nume).startsWith(qNorm) ? 0 : 1;
      const bStarts = normalizeSupplierSearch(b.nume).startsWith(qNorm) ? 0 : 1;
      if (aStarts !== bStarts) return aStarts - bStarts;
      return a.nume.localeCompare(b.nume, 'ro', { sensitivity: 'base' });
    });
    // Dacă există o singură potrivire exact identică cu textul curent, nu mai deranjăm utilizatorul
    if (matches.length === 1 && normalizeSupplierSearch(matches[0].nume) === qNorm) {
      return [];
    }
    return matches.slice(0, 12);
  }, [manualSupplierOptions, bevFurnizor]);

  const handleResetManualInvoice = () => {
    const today = new Date().toISOString().split('T')[0];
    setBevFurnizor('');
    setBevNumarFactura('');
    setBevDataFactura(today);
    setBevMotivManual('');
    try {
      localStorage.removeItem(MANUAL_INVOICE_STORAGE_KEY);
    } catch {
      // ignore
    }
  };

  // SORTING STATE (Alapértelmezett: Data Emiterii desc)
  const [sortKey, setSortKey] = useState<'furnizor' | 'numarFactura' | 'dataFactura' | 'valoareTotala'>('dataFactura');
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('desc');

  // LIVE BACKGROUND SYNC STATUS
  const [syncStatusData, setSyncStatusData] = useState<{
    inProgress: boolean;
    zile: number;
    totalMessages: number;
    processed: number;
    downloaded: number;
    duplicates: number;
    errorMessage?: string | null;
  } | null>(null);

  // MULTI-SELECTION STATE
  const [selectedFacturaIds, setSelectedFacturaIds] = useState<string[]>([]);
  const [selectedItemIds, setSelectedItemIds] = useState<string[]>([]);

  // MODALS
  // PAGINARE EFICIENTĂ PENTRU TABEL FACTURI
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);

  const [showFurnizoriExclusiModal, setShowFurnizoriExclusiModal] = useState(false);
  const [selectedFactura, setSelectedFacturaRaw] = useState<any>(() => efacturaCache.selectedFactura || null);
  const setSelectedFactura = (val: any) => {
    setSelectedFacturaRaw(val);
    efacturaCache.selectedFactura = val;
    if (!val || (selectedFactura && val.id !== selectedFactura.id)) {
      setShowRepartizarePanel(false);
    }
  };
  const [showRawXml, setShowRawXml] = useState(false);
  const [trasabilitateItemId, setTrasabilitateItemId] = useState<string | null>(null);
  const [forceNonTireOverride, setForceNonTireOverride] = useState(false);

  // GESTIUNE FURNIZORI EXCLUȘI AUTOMAT
  const [furnizoriExclusiList, setFurnizoriExclusiList] = useState<any[]>([]);
  const [loadingFurnizoriExclusi, setLoadingFurnizoriExclusi] = useState(false);
  const [newExclusCif, setNewExclusCif] = useState('');
  const [newExclusNume, setNewExclusNume] = useState('');
  const [newExclusMotiv, setNewExclusMotiv] = useState('Telecomunicații & IT');
  const [newExclusAplicaRetroactiv, setNewExclusAplicaRetroactiv] = useState(true);
  const [savingExclus, setSavingExclus] = useState(false);
  const [searchExclus, setSearchExclus] = useState('');
  const [preiaRapidSearch, setPreiaRapidSearch] = useState('');
  const [preiaRapidOpen, setPreiaRapidOpen] = useState(false);

  // Furnizori unici din facturi sortați strict în ordine alfabetică (A-Z)
  const availableSuppliersABC = useMemo(() => {
    const map = new Map<string, { cif: string; nume: string }>();
    (facturi || []).forEach((f) => {
      const cifRaw = (f.cifVanzator || '').trim();
      const cleanCif = cifRaw.replace(/[^0-9]/g, '');
      const nume = (f.numeVanzator || '').trim();
      if (cleanCif && nume) {
        if (!furnizoriExclusiList.some((fe) => fe.cif === cleanCif)) {
          map.set(cleanCif, { cif: cifRaw, nume });
        }
      }
    });
    return Array.from(map.values()).sort((a, b) =>
      a.nume.localeCompare(b.nume, 'ro', { sensitivity: 'base' })
    );
  }, [facturi, furnizoriExclusiList]);

  // Filtrare live în lista A-Z după textul introdus în căutare
  const filteredSuppliersABC = useMemo(() => {
    if (!preiaRapidSearch.trim()) return availableSuppliersABC;
    const q = preiaRapidSearch.toLowerCase().trim();
    return availableSuppliersABC.filter(
      (s) => s.nume.toLowerCase().includes(q) || s.cif.toLowerCase().includes(q)
    );
  }, [availableSuppliersABC, preiaRapidSearch]);

  // IMPORT ITEM TO STOCK MODAL
  const [importingItem, setImportingItem] = useState<any>(null);
  const [isImportSerializat, setIsImportSerializat] = useState(false);
  const [seriiList, setSeriiList] = useState<Array<{ id: number; serie: string; dot: string }>>([]);
  const [targetDepozitId, setTargetDepozitId] = useState('');
  const [targetCategorie, setTargetCategorie] = useState('Alte');
  const [targetSubcategorie, setTargetSubcategorie] = useState('Alte piese');
  const [targetTipLichid, setTargetTipLichid] = useState('');
  const [marcaUleiImport, setMarcaUleiImport] = useState('');
  const [codArticolCalculat, setCodArticolCalculat] = useState('');
  const [pretUnitarImport, setPretUnitarImport] = useState<number>(0);
  const [includeEcovalor, setIncludeEcovalor] = useState<boolean>(true);
  const [ecovalorPerBuc, setEcovalorPerBuc] = useState<number>(0);
  const [includeCostSuplimentar, setIncludeCostSuplimentar] = useState<boolean>(true);
  const [extraFeeInfo, setExtraFeeInfo] = useState<{
    feeItems: any[];
    feeTotal: number;
    feePerInvoiceUnit: number;
  }>({ feeItems: [], feeTotal: 0, feePerInvoiceUnit: 0 });
  const [showRepartizarePanel, setShowRepartizarePanel] = useState<boolean>(false);
  const [repFeeItemIds, setRepFeeItemIds] = useState<string[]>([]);
  const [repTargetItemIds, setRepTargetItemIds] = useState<string[]>([]);
  const [repMod, setRepMod] = useState<'PROPORTIONAL_VALOARE' | 'EGAL_LINIE' | 'EGAL_BUCATA'>('PROPORTIONAL_VALOARE');
  const [savingRepartizare, setSavingRepartizare] = useState<boolean>(false);

  // REDUCERE / STORNO MODAL STATE
  const [reducereModalItem, setReducereModalItem] = useState<any>(null);
  const [reducereTip, setReducereTip] = useState<'VEHICUL' | 'DEPOZIT' | 'FURNIZOR'>('VEHICUL');
  const [reducereVehiculId, setReducereVehiculId] = useState<string>('');
  const [reducereArticolStocId, setReducereArticolStocId] = useState<string>('');
  const [reducereStocMode, setReducereStocMode] = useState<'AJUSTARE_VALOARE' | 'RETUR_FIZIC'>('AJUSTARE_VALOARE');
  const [reducereCantitateRetur, setReducereCantitateRetur] = useState<number>(1);
  const [reducereObservatii, setReducereObservatii] = useState<string>('');
  const [savingReducere, setSavingReducere] = useState<boolean>(false);
  const [isGarantieGratuita, setIsGarantieGratuita] = useState<boolean>(false);
  const [areGarantieProducator, setAreGarantieProducator] = useState<boolean>(false);
  const [durataGarantieLuni, setDurataGarantieLuni] = useState<number>(24);
  const [durataGarantieKm, setDurataGarantieKm] = useState<number>(2000);
  const [serieUnicaCustom, setSerieUnicaCustom] = useState<string>('');
  const [isAddingNewCat, setIsAddingNewCat] = useState(false);
  const [newCatNume, setNewCatNume] = useState('');
  const [savingNewCat, setSavingNewCat] = useState(false);
  const [isAddingNewSubcat, setIsAddingNewSubcat] = useState(false);
  const [newSubcatNume, setNewSubcatNume] = useState('');
  const [savingNewSubcat, setSavingNewSubcat] = useState(false);

  // DIRECT PE MAȘINĂ / COMANDĂ DE LUCRU STATE
  const [tipDestinatieImport, setTipDestinatieImport] = useState<'DEPOZIT' | 'DIRECT_MASINA'>('DEPOZIT');
  const [modAlocareMasina, setModAlocareMasina] = useState<'EXISTENTA' | 'NOUA'>('EXISTENTA');
  const [comenziDeschiseFlota, setComenziDeschiseFlota] = useState<any[]>([]);
  const [vehiculeFlota, setVehiculeFlota] = useState<any[]>([]);
  const [mecaniciFlota, setMecaniciFlota] = useState<any[]>([]);
  const [loadingComenziDeschise, setLoadingComenziDeschise] = useState(false);
  const [selectedComandaLucruId, setSelectedComandaLucruId] = useState('');
  const [selectedVehiculId, setSelectedVehiculId] = useState('');
  const [dataComandaDirect, setDataComandaDirect] = useState(new Date().toISOString().slice(0, 10));
  const [selectedMecaniciList, setSelectedMecaniciList] = useState<string[]>([]);
  const [valoareContorDirectText, setValoareContorDirectText] = useState<string>('');
  const [targetCategorieDirect, setTargetCategorieDirect] = useState('Alte');
  const [targetSubcategorieDirect, setTargetSubcategorieDirect] = useState('Alte piese');
  const [targetTipLichidDirect, setTargetTipLichidDirect] = useState('');
  const [observatiiInternPiesa, setObservatiiInternPiesa] = useState('');
  const [cantitateDepozitImport, setCantitateDepozitImport] = useState<number>(1);
  const [observatiiComanda, setObservatiiComanda] = useState('');
  const [autoFinalizeComanda, setAutoFinalizeComanda] = useState(false);
  const [forceNewComanda, setForceNewComanda] = useState(false);
  const [cantitateAlocata, setCantitateAlocata] = useState<number>(1);
  const [tipOperatiuneFluidDirect, setTipOperatiuneFluidDirect] = useState<'SCHIMB_ULEI' | 'COMPLETARE_ULEI'>('SCHIMB_ULEI');
  const [savingAlocareDirecta, setSavingAlocareDirecta] = useState(false);

  // SMART CATEGORY DETECTED SUGGESTION
  const [sugestieDetectata, setSugestieDetectata] = useState<{
    categorie: string;
    subcategorie: string;
    confidence: 'HIGH' | 'MEDIUM' | 'LOW';
  } | null>(null);

  // FLUID PACKAGING CONVERSION STATE (ex: 1 buc = 60 ltr la 1200 RON -> 60 L la 20 RON/L)
  const [esteConversieVolum, setEsteConversieVolum] = useState(false);
  const [volumAmbalaj, setVolumAmbalaj] = useState<number | string>(1);
  const [umConversie, setUmConversie] = useState<'L' | 'kg'>('L');

  const recomputeImportPret = (opts?: {
    isFree?: boolean;
    conversie?: boolean;
    vol?: string | number;
    ecoOn?: boolean;
    ecoVal?: number;
    feeOn?: boolean;
    feeUnitVal?: number;
  }) => {
    if (!importingItem) return;
    const isFree = opts?.isFree ?? isGarantieGratuita;
    if (isFree) {
      setPretUnitarImport(0);
      return;
    }
    const basePret = Number(importingItem.pretUnitar || 0);
    const feeOn = opts?.feeOn ?? includeCostSuplimentar;
    const feeUnit = feeOn ? (opts?.feeUnitVal ?? extraFeeInfo.feePerInvoiceUnit ?? 0) : 0;
    const ecoOn = opts?.ecoOn ?? includeEcovalor;
    const ecoUnit = ecoOn ? (opts?.ecoVal ?? ecovalorPerBuc ?? 0) : 0;
    const conv = opts?.conversie ?? esteConversieVolum;
    const volNum = parseFloat(String(opts?.vol ?? volumAmbalaj)) || 1;
    if (conv && volNum > 0) {
      setPretUnitarImport(Number(((basePret + feeUnit) / volNum).toFixed(2)));
    } else {
      setPretUnitarImport(Number((basePret + ecoUnit + feeUnit).toFixed(2)));
    }
  };

  // Modificare manuală a volumului per ambalaj cu recalculare dinamică preț unitar
  const handleVolumAmbalajChange = (newVal: string | number) => {
    setVolumAmbalaj(newVal);
    const volNum = parseFloat(String(newVal));
    if (esteConversieVolum && !isGarantieGratuita && !isNaN(volNum) && volNum > 0 && importingItem) {
      recomputeImportPret({ conversie: true, vol: volNum });
    }
  };

  // Activare / Dezactivare conversie volum din ambalaj în litri/kg
  const handleToggleConversieVolum = (active: boolean) => {
    setEsteConversieVolum(active);
    if (!isGarantieGratuita && importingItem) {
      recomputeImportPret({ conversie: active });
    }
  };

  // DIRECT XML / ZIP UPLOAD STATE
  const [uploadingFiles, setUploadingFiles] = useState(false);

  const handleFileUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files;
    if (!files || files.length === 0) return;

    setUploadingFiles(true);
    try {
      const payloadFiles: Array<{ numeFisier: string; continutBase64: string }> = [];

      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const base64 = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => {
            const res = reader.result as string;
            const base64Data = res.split(',')[1] || res;
            resolve(base64Data);
          };
          reader.onerror = reject;
          reader.readAsDataURL(file);
        });

        payloadFiles.push({
          numeFisier: file.name,
          continutBase64: base64,
        });
      }

      const res = await authFetch(`${API_BASE_URL}/efactura/upload`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ files: payloadFiles }),
      });

      if (res.ok) {
        const data = await res.json();
        alert(data.mesaj);
        fetchData();
      } else {
        const errMsg = await extractApiErrorMessage(res, 'Eroare necunoscută');
        alert(`Eroare la importul fișierelor: ${errMsg}`);
      }
    } catch (e: any) {
      alert(`Eroare la încărcarea fișierelor: ${e.message}`);
    } finally {
      setUploadingFiles(false);
      event.target.value = '';
    }
  };

  // FETCH DATA FROM BACKEND WITH PERSISTENT CACHE
  const fetchData = async (silent = false) => {
    try {
      if (!silent && (!efacturaCache.facturi || efacturaCache.facturi.length === 0)) {
        setLoading(true);
      }

      const [resConfig, resFact, resDep, resIntrari, resStoc] = await Promise.all([
        authFetch(`${API_BASE_URL}/efactura/config`),
        authFetch(`${API_BASE_URL}/efactura/facturi`),
        authFetch(`${API_BASE_URL}/stocuri-garantii/depozite`),
        authFetch(`${API_BASE_URL}/stocuri-garantii/intrare-stoc`),
        authFetch(`${API_BASE_URL}/stocuri-garantii/stocuri`),
      ]);

      if (resConfig.ok) {
        const cfg = await resConfig.json();
        setConfig(cfg);
        efacturaCache.config = cfg;
      }

      if (resFact.ok) {
        const list = await resFact.json();
        const safeList = Array.isArray(list) ? list : [];
        setFacturi(safeList);
        efacturaCache.facturi = safeList;
        efacturaCache.lastFetchTime = Date.now();
        efacturaCache.lastToken = authToken || null;
      } else if (resFact.status !== 401 && !silent) {
        const errMsg = await extractApiErrorMessage(resFact, 'Nu s-a putut încărca lista de facturi.');
        showToast(errMsg, 'error', 4000);
      }

      if (resDep.ok) {
        const dList = await resDep.json();
        const safeDList = Array.isArray(dList) ? dList : [];
        setDepozite(safeDList);
        efacturaCache.depozite = safeDList;
        if (safeDList.length > 0 && !targetDepozitId) setTargetDepozitId(safeDList[0].id);
      }

      if (resIntrari.ok) {
        const iList = await resIntrari.json();
        const safeIList = Array.isArray(iList) ? iList : [];
        setIntrariHistory(safeIList);
        efacturaCache.intrariHistory = safeIList;
      }

      if (resStoc.ok) {
        const sList = await resStoc.json();
        const safeSList = Array.isArray(sList) ? sList : [];
        setStocuriFlota(safeSList);
        efacturaCache.stocuriFlota = safeSList;
      }

      // Încărcare categorii stoc cu retry
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const resCat = await authFetch(`${API_BASE_URL}/stocuri-garantii/categorii`);
          if (resCat.ok) {
            const cData = await resCat.json();
            const merged = [
              ...(Array.isArray(cData.categoriiImplicite) ? cData.categoriiImplicite : []),
              ...(Array.isArray(cData.categoriiCustom) ? cData.categoriiCustom : []),
            ];
            if (merged.length > 0) {
              setCategoriiStoc(merged);
              efacturaCache.categoriiStoc = merged;
              break;
            }
          }
        } catch (err) {
          console.warn(`Tentativă ${attempt + 1} de încărcare categorii:`, err);
        }
        if (attempt < 1) await new Promise((resolve) => setTimeout(resolve, 800));
      }

      // Încărcare Tipuri Lubrifianți (Master Registry)
      try {
        const resTipuri = await authFetch(`${API_BASE_URL}/anomalii/tipuri-fluide`);
        if (resTipuri.ok) {
          const tData = await resTipuri.json();
          const normT = normalizeTipuriFluideList(tData);
          setTipuriFluide(normT);
          efacturaCache.tipuriFluide = normT;
        }
      } catch (err) {
        console.warn('Nu s-au putut încărca tipurile de fluide:', err);
      }

      // Verificăm dacă o sincronizare este deja în curs pe server
      const resSync = await authFetch(`${API_BASE_URL}/efactura/sync/status`);
      if (resSync.ok) {
        const sData = await resSync.json();
        setSyncStatusData(sData);
        if (sData.inProgress || sData.isRunning) {
          setSyncing(true);
          if (syncPollIntervalRef.current) clearInterval(syncPollIntervalRef.current);
          syncPollIntervalRef.current = setInterval(async () => {
            if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
            try {
              const statusRes = await authFetch(`${API_BASE_URL}/efactura/sync/status`);
              if (statusRes.ok) {
                const polled = await statusRes.json();
                setSyncStatusData(polled);
                if (!polled.inProgress && !polled.isRunning) {
                  if (syncPollIntervalRef.current) {
                    clearInterval(syncPollIntervalRef.current);
                    syncPollIntervalRef.current = null;
                  }
                  setSyncing(false);
                  fetchData(true);
                }
              }
            } catch (e) {
              console.error('Eroare polling status sync:', e);
              if (syncPollIntervalRef.current) {
                clearInterval(syncPollIntervalRef.current);
                syncPollIntervalRef.current = null;
              }
              setSyncing(false);
            }
          }, 5000);
        } else if (resConfig.ok && efacturaCache.config?.stareCronAuto) {
          // AUTO-SYNC INTELIGENT
          const cfg = efacturaCache.config;
          const lastSyncTime = cfg?.ultimulSyncSucces ? new Date(cfg.ultimulSyncSucces).getTime() : 0;
          const thirtyMinMs = 30 * 60 * 1000;
          if (Date.now() - lastSyncTime > thirtyMinMs) {
            handleForceSync(60);
          }
        }
      }

      // Încărcăm și lista furnizorilor excluși automat
      fetchFurnizoriExclusi();
      fetchComenziDeschise();
    } catch (e) {
      console.log('Eroare la încărcarea datelor e-Factura:', e);
    } finally {
      setLoading(false);
    }
  };

  const fetchComenziDeschise = async () => {
    try {
      setLoadingComenziDeschise(true);
      const res = await authFetch(`${API_BASE_URL}/efactura/comenzi-deschise`);
      if (res.ok) {
        const data = await res.json();
        const deschise = Array.isArray(data.comenziDeschise) ? data.comenziDeschise : [];
        const veh = Array.isArray(data.vehicule) ? data.vehicule : [];
        const mec = Array.isArray(data.mecanici) ? data.mecanici : [];

        setComenziDeschiseFlota(deschise);
        setVehiculeFlota(veh);
        setMecaniciFlota(mec);

        if (deschise.length > 0) {
          setSelectedComandaLucruId((prev) => prev || deschise[0].id);
          setSelectedVehiculId((prev) => prev || deschise[0].vehiculId || (veh[0]?.id || ''));
        } else if (veh.length > 0) {
          setSelectedVehiculId((prev) => prev || veh[0].id);
        }
        if (mec.length > 0) {
          setSelectedMecaniciList((prev) => (prev.length > 0 ? prev : [mec[0].nume]));
        }
      }
    } catch (e) {
      console.warn('Eroare la încărcarea comenzilor deschise:', e);
    } finally {
      setLoadingComenziDeschise(false);
    }
  };

  const fetchFurnizoriExclusi = async () => {
    try {
      setLoadingFurnizoriExclusi(true);
      const res = await authFetch(`${API_BASE_URL}/efactura/furnizori-exclusi`);
      if (res.ok) {
        const data = await res.json();
        setFurnizoriExclusiList(Array.isArray(data) ? data : []);
      }
    } catch (e) {
      console.error('Eroare la încărcarea furnizorilor excluși:', e);
    } finally {
      setLoadingFurnizoriExclusi(false);
    }
  };

  const handleAddFurnizorExclus = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!newExclusCif.trim() || !newExclusNume.trim()) {
      alert('Vă rugăm să introduceți CUI-ul și Denumirea furnizorului.');
      return;
    }

    setSavingExclus(true);
    try {
      const res = await authFetch(`${API_BASE_URL}/efactura/furnizori-exclusi`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cif: newExclusCif.trim(),
          nume: newExclusNume.trim(),
          motiv: newExclusMotiv.trim(),
          aplicaRetroactiv: newExclusAplicaRetroactiv,
        }),
      });

      if (res.ok) {
        const data = await res.json();
        alert(data.mesaj || 'Furnizorul a fost adăugat cu succes!');
        setNewExclusCif('');
        setNewExclusNume('');
        fetchFurnizoriExclusi();
        fetchData();
      } else {
        const errMsg = await extractApiErrorMessage(res, 'Nu s-a putut adăuga furnizorul.');
        alert(`Eroare: ${errMsg}`);
      }
    } catch (e) {
      alert('Eroare de comunicare cu serverul.');
    } finally {
      setSavingExclus(false);
    }
  };

  const handleDeleteFurnizorExclus = async (id: string, nume: string) => {
    if (!confirm(`Sunteți sigur că doriți să eliminați regula de excludere automată pentru "${nume}"? Facturile viitoare vor fi afișate pentru recepție.`)) {
      return;
    }

    try {
      const res = await authFetch(`${API_BASE_URL}/efactura/furnizori-exclusi/${id}`, {
        method: 'DELETE',
      });
      if (res.ok) {
        const data = await res.json();
        alert(data.mesaj || 'Regula a fost ștearsă.');
        fetchFurnizoriExclusi();
      } else {
        const errMsg = await extractApiErrorMessage(res, 'Eroare la ștergerea regulii.');
        alert(`Eroare: ${errMsg}`);
      }
    } catch (e) {
      alert('Eroare la ștergerea regulii.');
    }
  };

  const handleToggleFurnizorExclus = async (id: string) => {
    try {
      const res = await authFetch(`${API_BASE_URL}/efactura/furnizori-exclusi/${id}/toggle`, {
        method: 'PATCH',
      });
      if (res.ok) {
        fetchFurnizoriExclusi();
      } else {
        const errMsg = await extractApiErrorMessage(res, 'Eroare la actualizarea regulii.');
        showToast(errMsg, 'error', 4000);
      }
    } catch (e) {
      console.error(e);
    }
  };

  const handleManualBevetelez = async (e: React.FormEvent) => {
    e.preventDefault();
    const cantitateNum = Number(bevCantitate);
    const pretTotalNum = Number(bevPretTotal === '' ? 0 : bevPretTotal);
    const motivClean = bevMotivManual.trim();
    if (!motivClean) {
      alert('Motivul recepției manuale este obligatoriu! Specificați motivul (ex: factură externă fără SPV, factură pe altă firmă din grup).');
      return;
    }
    if (!Number.isFinite(cantitateNum) || cantitateNum <= 0) {
      alert('Cantitatea recepționată trebuie să fie mai mare ca 0.');
      return;
    }
    if (!Number.isFinite(pretTotalNum) || pretTotalNum < 0) {
      alert('Prețul total al facturii nu poate fi negativ.');
      return;
    }
    try {
      const res = await authFetch(`${API_BASE_URL}/stocuri-garantii/intrare-stoc`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          codArticol: bevCodArticol,
          denumire: bevDenumire,
          categorie: bevCategorie,
          subcategorie: bevSubcategorie,
          depozitId: bevDepozitId || (depozite[0]?.id || ''),
          tipLichid: bevTipLichid !== 'NICIUNUL' ? bevTipLichid : undefined,
          marcaUlei: bevMarcaUlei || undefined,
          furnizor: bevFurnizor.trim(),
          numarFactura: bevNumarFactura.trim(),
          dataFactura: bevDataFactura,
          cantitate: cantitateNum,
          pretTotal: pretTotalNum,
          unitateMasura: bevUM,
          observatii: bevObservatii,
          motivReceptieManuala: motivClean,
          esteReceptieManuala: true,

          areGarantie: bevAreGarantie,
          serieUnica: bevSerieUnica || undefined,
          durataGarantieLuni: Number(bevDurataGarantieLuni),
          durataGarantieRulaj: Number(bevDurataGarantieRulaj),
        }),
      });

      if (res.ok) {
        const data = await res.json();
        addManualSupplierToHistory(bevFurnizor);
        try {
          localStorage.setItem(
            MANUAL_INVOICE_STORAGE_KEY,
            JSON.stringify({
              furnizor: bevFurnizor.trim(),
              numarFactura: bevNumarFactura.trim(),
              dataFactura: bevDataFactura,
              motivManual: motivClean,
            }),
          );
        } catch {
          // ignore
        }
        alert(data.mesaj || 'Recepție marfă salvată cu succes în stoc!');
        fetchData();
        setBevCodArticol('');
        setBevDenumire('');
        setBevPretTotal('0');
        setBevCantitate('1');
        setBevSerieUnica('');
        setBevAreGarantie(false);
        setBevObservatii('');
      } else {
        const errMsg = await extractApiErrorMessage(res, 'Eroare necunoscută');
        alert(`Eroare la recepție: ${errMsg}`);
      }
    } catch (e) {
      alert('Eroare la recepția mărfii.');
    }
  };

  const getSubcategoriiPentruCategorie = (catNume: string) => {
    const cat = categoriiStoc.find((c) => c.nume === catNume);
    return cat?.subcategorii || [];
  };

  // DIAGNOSTIC STATE FOR ANAF URL ERRORS & SUCCESS CODES
  const [urlDiagnostic, setUrlDiagnostic] = useState<{
    type: 'error' | 'success';
    title: string;
    code?: string;
    description?: string;
    details: string;
    actionHint: string;
  } | null>(null);

  useEffect(() => {
    if (authUser?.rol === 'VIEWER') return;
    const now = Date.now();
    const hasCache = efacturaCache.facturi && efacturaCache.facturi.length > 0;
    const sameToken = efacturaCache.lastToken === (authToken || null);
    const isFresh = hasCache && sameToken && (now - (efacturaCache.lastFetchTime || 0) < 60000);

    if (!sameToken) {
      setSelectedFactura(null);
    }

    if (!isFresh) {
      fetchData(Boolean(hasCache && sameToken));
    }

    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const err = params.get('error');
      const errDesc = params.get('error_description');
      const code = params.get('code');

      if (err) {
        let detailsText = '';
        let hintText = '';

        if (err === 'access_denied') {
          detailsText = 'ANAF a respins cererea de autorizare (access_denied). Cauza 1: În timpul redirecționării, browserul nu a solicitat certificatul digital / codul PIN al token-ului USB, sau a fost anulat dialogul de selectare a certificatului. Cauza 2: Utilizatorul conectat nu are drepturi SPV pentru CIF-ul selectat pe certificatul respectiv.';
          hintText = '1) Deschideți o fereastră Incognito / Private în browser. 2) Asigurați-vă că stick-ul USB cu certificatul digital este conectat și driverul (ex: SafeNet / Bit4id) rulează. 3) În fereastra apărută de la ANAF, selectați certificatul digital și introduceți codul PIN al token-ului.';
        } else if (err === 'invalid_request') {
          detailsText = `Parametri necorespunzători: ${errDesc || 'Redirect URI mismatch'}. Adresa Callback URL din aplicație nu este identică cu cea din portalul ANAF SPV.`;
          hintText = 'Verificați în profilul OAuth din ANAF ca adresa Callback URL să fie exact: https://fleet-cmd.vercel.app/efactura';
        } else {
          detailsText = `ANAF a returnat codul de eroare: ${errDesc || err}`;
          hintText = 'Verificați configurarea aplicației în portalul ANAF SPV.';
        }

        setUrlDiagnostic({
          type: 'error',
          title: `Diagnostic Eroare ANAF: ${err}`,
          code: err,
          description: errDesc || undefined,
          details: detailsText,
          actionHint: hintText,
        });
      } else if (code) {
        if (isAdmin) {
          router.push(`/setari?tab=efactura&code=${encodeURIComponent(code)}`);
          return;
        }
      }
    }
  }, [isAdmin, authToken, router]);

  // FORCE SYNC HANDLER (MANUAL SYNCHRONIZATION WITH ANAF SPV)
  const handleForceSync = async (customZile?: number) => {
    try {
      setSyncing(true);
      const zileToSync = customZile || Number(selectedZile) || 60;
      const res = await authFetch(`${API_BASE_URL}/efactura/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ zile: zileToSync }),
      });

      if (res.ok) {
        await res.json();
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new Event('fleetcmd:sync-started'));
        }
        // Poll status every 5 seconds while tab is visible until sync finishes
        if (syncPollIntervalRef.current) clearInterval(syncPollIntervalRef.current);
        syncPollIntervalRef.current = setInterval(async () => {
          if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
          try {
            const statusRes = await authFetch(`${API_BASE_URL}/efactura/sync/status`);
            if (statusRes.ok) {
              const sData = await statusRes.json();
              setSyncStatusData(sData);
              if (!sData.inProgress && !sData.isRunning) {
                if (syncPollIntervalRef.current) {
                  clearInterval(syncPollIntervalRef.current);
                  syncPollIntervalRef.current = null;
                }
                setSyncing(false);
                fetchData();
                if (sData.errorMessage) {
                  alert(`Atenție: Sincronizarea ANAF a raportat o eroare: ${sData.errorMessage}`);
                }
              }
            }
          } catch (e) {
            console.error('Eroare polling status sync:', e);
            if (syncPollIntervalRef.current) {
              clearInterval(syncPollIntervalRef.current);
              syncPollIntervalRef.current = null;
            }
            setSyncing(false);
          }
        }, 5000);
      } else {
        const errMsg = await extractApiErrorMessage(res, 'Eroare la sincronizarea ANAF.');
        alert(`Eroare Sincronizare: ${errMsg}`);
        setSyncing(false);
      }
    } catch (e) {
      alert('Eroare la pornirea sincronizării cu ANAF SPV.');
      setSyncing(false);
    }
  };

  // VERIFICARE DACĂ O LINIE REPREZINTĂ O REDUCERE COMERCIALĂ / GARANȚIE / STORNO
  const isReducereSauFinanciar = (art: any): boolean => {
    if (!art) return false;
    if (art.cantitate < 0 || art.valoareFaraTVA < 0) return true;
    const desc = (art.descrierePiesa || '').toLowerCase();
    return (
      desc.includes('reducere') ||
      desc.includes('discount') ||
      desc.includes('discont') ||
      desc.includes('storno') ||
      desc.includes('bonificatie') ||
      desc.includes('garantie acordata') ||
      desc.includes('rabat') ||
      desc.includes('remiza')
    );
  };

  const isAnvelopaItemHelper = (art: any, categorieNume?: string, subcategorieNume?: string): boolean => {
    if (!art && !categorieNume && !subcategorieNume) return false;
    return isTireItem({
      denumire: art?.descrierePiesa,
      codArticol: art?.codArticolFurnizor,
      categorie: categorieNume,
      subcategorie: subcategorieNume,
    });
  };

  const isModalTireActive = (art: any, categorieNume?: string, subcategorieNume?: string): boolean => {
    if (forceNonTireOverride) return false;
    return isAnvelopaItemHelper(art, categorieNume, subcategorieNume);
  };

  const isEcoValoareItemHelper = (art: any, facturaArticole: any[] = []): boolean => {
    if (!art) return false;
    const desc = String(art.descrierePiesa || '').trim();
    const code = String(art.codArticolFurnizor || '').trim().toUpperCase();
    if (!desc && !code) return false;
    if (/\b\d{2,3}\s*\/\s*\d{2,3}\s*R\s*\d{2}(?:\.\d+)?C?\b/i.test(desc) || code.startsWith('ANV')) {
      return false;
    }
    if (/taxa\s*ulei|timbru\s*verde|ecopact|pungi|sacosa|proiector|panou\s*led|bec\s*led/i.test(desc) && code !== 'ECO') {
      return false;
    }
    if (code === 'ECO' && /eco/i.test(desc)) return true;
    if (/\beco\s*-?\s*val(?:oare|or|ue)\b/i.test(desc)) return true;
    const hasTireOnInvoice = (facturaArticole || []).some((fi: any) => isAnvelopaItemHelper(fi));
    if (hasTireOnInvoice && /^(?:eco\s*-?\s*taxa|ecotaxa|taxa\s*eco|taxa\s*mediu|taxa\s*anvelop)/i.test(desc)) {
      return true;
    }
    return false;
  };

  const computeEcoValoarePerBuc = (item: any, facturaArticole: any[] = []): { ecoPerBuc: number; ecoRemainingQty: number } => {
    if (!item || !Array.isArray(facturaArticole)) return { ecoPerBuc: 0, ecoRemainingQty: 0 };
    const ecoItems = facturaArticole.filter(
      (fi: any) =>
        fi.id !== item.id &&
        fi.stare === 'NEPROCESAT' &&
        isEcoValoareItemHelper(fi, facturaArticole) &&
        Number(fi.cantitate || 0) - Number(fi.cantitateProcesata || 0) > 0.0001
    );
    if (ecoItems.length === 0) return { ecoPerBuc: 0, ecoRemainingQty: 0 };

    const ecoRemainingQty = ecoItems.reduce(
      (sum: number, e: any) => sum + Math.max(0, Number(e.cantitate || 0) - Number(e.cantitateProcesata || 0)),
      0
    );
    const tireItemsRemainingQty = facturaArticole
      .filter(
        (fi: any) =>
          fi.stare === 'NEPROCESAT' &&
          isAnvelopaItemHelper(fi) &&
          Number(fi.cantitate || 0) - Number(fi.cantitateProcesata || 0) > 0.0001
      )
      .reduce(
        (sum: number, t: any) => sum + Math.max(0, Number(t.cantitate || 0) - Number(t.cantitateProcesata || 0)),
        0
      );

    const isLumpSumEco = tireItemsRemainingQty > 0 && ecoRemainingQty < tireItemsRemainingQty - 0.05;
    const ecoUnitsPerTire = isLumpSumEco ? ecoRemainingQty / tireItemsRemainingQty : 1;

    // Calculăm valoarea ecovaloare aferentă unei singure bucăți de anvelopă
    let left = ecoUnitsPerTire;
    let ecoValSum = 0;
    for (const eco of ecoItems) {
      if (left <= 0.0001) break;
      const rem = Math.max(0, Number(eco.cantitate || 0) - Number(eco.cantitateProcesata || 0));
      if (rem <= 0) continue;
      const take = Math.min(rem, left);
      const unitPret = Number(eco.pretUnitar || (eco.cantitate > 0 ? eco.valoareFaraTVA / eco.cantitate : 0) || 0);
      ecoValSum += take * unitPret;
      left = Number((left - take).toFixed(4));
    }

    return {
      ecoPerBuc: Number(ecoValSum.toFixed(2)),
      ecoRemainingQty,
    };
  };

  const isCostSuplimentarCandidateHelper = (art: any, facturaArticole: any[] = []): boolean => {
    if (!art) return false;
    if (typeof art.valoareFaraTVA === 'number' && art.valoareFaraTVA <= 0) return false;
    const desc = String(art.descrierePiesa || '').trim();
    const code = String(art.codArticolFurnizor || '').trim().toUpperCase();
    if (!desc && !code) return false;
    if (isAnvelopaItemHelper(art)) return false;
    if (isEcoValoareItemHelper(art, facturaArticole) || (code === 'ECO' && /eco/i.test(desc))) return false;
    if (isReducereSauFinanciar(art)) return false;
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
  };

  const computeExtraFeesForSinglePart = (
    item: any,
    facturaArticole: any[] = [],
  ): { feeItems: any[]; feeTotal: number; feePerInvoiceUnit: number } => {
    if (!item || !Array.isArray(facturaArticole)) return { feeItems: [], feeTotal: 0, feePerInvoiceUnit: 0 };
    const neprocesatOthers = facturaArticole.filter(
      (fi: any) =>
        fi.id !== item.id &&
        fi.stare === 'NEPROCESAT' &&
        Number(fi.cantitate || 0) - Number(fi.cantitateProcesata || 0) > 0.0001
    );
    const feeItems = neprocesatOthers.filter((fi: any) =>
      isCostSuplimentarCandidateHelper(fi, facturaArticole)
    );
    if (feeItems.length === 0) return { feeItems: [], feeTotal: 0, feePerInvoiceUnit: 0 };

    // Doar dacă acesta este SINGURUL articol/piesă rămas de procesat pe factură
    const otherRealParts = neprocesatOthers.filter(
      (fi: any) =>
        !isCostSuplimentarCandidateHelper(fi, facturaArticole) &&
        !isEcoValoareItemHelper(fi, facturaArticole) &&
        !isReducereSauFinanciar(fi)
    );
    if (otherRealParts.length > 0) return { feeItems: [], feeTotal: 0, feePerInvoiceUnit: 0 };

    const feeTotal = Number(
      feeItems
        .reduce((sum: number, f: any) => {
          const remRatio = f.cantitate > 0 ? Math.max(0, f.cantitate - Number(f.cantitateProcesata || 0)) / f.cantitate : 0;
          const lineTotal = Number(f.valoareFaraTVA > 0 ? f.valoareFaraTVA : (f.pretUnitar || 0) * (f.cantitate || 0));
          return sum + lineTotal * remRatio;
        }, 0)
        .toFixed(2)
    );

    const itemRem = Math.max(0, Number(item.cantitate || 0) - Number(item.cantitateProcesata || 0));
    const feePerInvoiceUnit = itemRem > 0 && feeTotal > 0 ? Number((feeTotal / itemRem).toFixed(4)) : 0;
    return { feeItems, feeTotal, feePerInvoiceUnit };
  };

  const getSignedLineValHelper = (f: any): number => {
    const v = Number(f?.valoareFaraTVA || 0);
    if (v !== 0) return v;
    return Number(((Number(f?.pretUnitar || 0)) * (Number(f?.cantitate || 0))).toFixed(2));
  };

  const openRepartizareCosturiPanel = (factura: any, preferMode: 'ALL' | 'DISCOUNT' = 'ALL') => {
    const cleanItems = (factura?.articole || []).filter(
      (a: any) => a.stare === 'NEPROCESAT' && Math.abs(Number(a.cantitateProcesata || 0)) <= 0.0001
    );
    const detectedFees = cleanItems.filter((a: any) =>
      isCostSuplimentarCandidateHelper(a, factura?.articole || [])
    );
    const detectedDiscounts = cleanItems.filter(
      (a: any) => isReducereSauFinanciar(a) && getSignedLineValHelper(a) < 0
    );
    const initialSelected =
      preferMode === 'DISCOUNT'
        ? detectedDiscounts
        : detectedFees.length > 0
          ? detectedFees
          : detectedDiscounts;
    const detectedSet = new Set(initialSelected.map((f: any) => f.id));
    const targets = cleanItems.filter(
      (a: any) =>
        Number(a.cantitate || 0) > 0 &&
        !detectedSet.has(a.id) &&
        !isEcoValoareItemHelper(a, factura?.articole || []) &&
        !isReducereSauFinanciar(a) &&
        !isCostSuplimentarCandidateHelper(a, factura?.articole || [])
    );
    setRepFeeItemIds(initialSelected.map((f: any) => f.id));
    setRepTargetItemIds(targets.map((t: any) => t.id));
    setRepMod('PROPORTIONAL_VALOARE');
    setShowRepartizarePanel(true);
  };

  const handleApplyRepartizareCosturi = async (
    overrideFeeIds?: string[],
    overrideTargetIds?: string[],
    overrideMod?: 'PROPORTIONAL_VALOARE' | 'EGAL_LINIE' | 'EGAL_BUCATA',
  ) => {
    if (!selectedFactura) return;
    const feeIds = overrideFeeIds || repFeeItemIds;
    const targetIds = overrideTargetIds || repTargetItemIds;
    const mod = overrideMod || repMod;
    if (feeIds.length === 0 || targetIds.length === 0) {
      showToast('Selectați cel puțin o linie de cost/reducere și cel puțin un articol destinație.', 'warning');
      return;
    }

    setSavingRepartizare(true);
    try {
      const res = await authFetch(`${API_BASE_URL}/efactura/facturi/${selectedFactura.id}/repartizeaza-costuri`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          feeItemIds: feeIds,
          targetItemIds: targetIds,
          modRepartizare: mod,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        showToast(data.mesaj || 'Ajustarea a fost aplicată cu succes pe articole!', 'success');
        setShowRepartizarePanel(false);

        const newArticole = Array.isArray(data.articole) ? data.articole : selectedFactura.articole;
        const newStare = data.facturaStare || selectedFactura.stare;

        setSelectedFactura({
          ...selectedFactura,
          stare: newStare,
          articole: newArticole,
        });
        setFacturi((prev) => {
          const updated = prev.map((f) =>
            f.id === selectedFactura.id ? { ...f, stare: newStare, articole: newArticole } : f
          );
          efacturaCache.facturi = updated;
          return updated;
        });
        fetchData(true);
      } else {
        const errMsg = await extractApiErrorMessage(res, 'Nu s-a putut aplica repartizarea.');
        showToast(`Eroare: ${errMsg}`, 'error', 5000);
      }
    } catch {
      showToast('Eroare la aplicarea ajustării pe articole.', 'error', 4000);
    } finally {
      setSavingRepartizare(false);
    }
  };

  const repPreviewData = useMemo(() => {
    if (!selectedFactura || !showRepartizarePanel) return { totalFee: 0, rows: [] as any[], hasNegativeTarget: false };
    const articole = selectedFactura.articole || [];
    const feeSet = new Set(repFeeItemIds);
    const targetSet = new Set(repTargetItemIds);
    const feeItems = articole.filter((a: any) => feeSet.has(a.id));
    const targetItems = articole.filter((a: any) => targetSet.has(a.id) && !feeSet.has(a.id));

    const totalFee = Number(
      feeItems
        .reduce((sum: number, f: any) => sum + getSignedLineValHelper(f), 0)
        .toFixed(2)
    );

    if (Math.abs(totalFee) < 0.01 || targetItems.length === 0) {
      return { totalFee, rows: [] as any[], hasNegativeTarget: false };
    }

    const meta = targetItems.map((t: any) => {
      const oldTotal = Number(
        (t.valoareFaraTVA > 0 ? t.valoareFaraTVA : Number(t.pretUnitar || 0) * Number(t.cantitate || 0)).toFixed(2)
      );
      return { item: t, oldTotal };
    });

    const sumValues = meta.reduce((s: number, m: any) => s + Math.max(0, m.oldTotal), 0);
    const sumQty = meta.reduce((s: number, m: any) => s + Math.max(0, Number(m.item.cantitate || 0)), 0);
    const effectiveMod = repMod === 'PROPORTIONAL_VALOARE' && sumValues <= 0 ? 'EGAL_LINIE' : repMod;

    const rawShares = meta.map((m: any) => {
      if (effectiveMod === 'EGAL_LINIE') return totalFee / meta.length;
      if (effectiveMod === 'EGAL_BUCATA') return totalFee * (Number(m.item.cantitate || 0) / (sumQty || 1));
      return totalFee * (Math.max(0, m.oldTotal) / (sumValues || 1));
    });

    const shares = rawShares.map((s: number) => Number(s.toFixed(2)));
    const roundedSum = Number(shares.reduce((a: number, b: number) => a + b, 0).toFixed(2));
    const diff = Number((totalFee - roundedSum).toFixed(2));
    if (Math.abs(diff) > 0 && shares.length > 0) {
      let maxIdx = 0;
      for (let i = 1; i < shares.length; i++) {
        if (Math.abs(shares[i]) >= Math.abs(shares[maxIdx])) maxIdx = i;
      }
      shares[maxIdx] = Number((shares[maxIdx] + diff).toFixed(2));
    }

    let hasNegativeTarget = false;
    const rows = meta.map((m: any, idx: number) => {
      const share = shares[idx] || 0;
      const qty = Number(m.item.cantitate || 1);
      const newTotal = Number((m.oldTotal + share).toFixed(2));
      if (newTotal < 0) hasNegativeTarget = true;
      const newUnitPret = Number((newTotal / qty).toFixed(4));
      const addPerUnit = Number((share / qty).toFixed(2));
      return {
        id: m.item.id,
        descrierePiesa: m.item.descrierePiesa,
        cantitate: qty,
        unitateMasura: m.item.unitateMasura || 'buc',
        oldUnitPret: Number(m.item.pretUnitar || 0),
        addPerUnit,
        share,
        newUnitPret,
        newTotal,
      };
    });

    return { totalFee, rows, hasNegativeTarget };
  }, [selectedFactura, showRepartizarePanel, repFeeItemIds, repTargetItemIds, repMod]);

  const openReducereModal = (item: any) => {
    setReducereModalItem(item);
    setReducereObservatii('');
    void fetchComenziDeschise();

    const descLow = String(item?.descrierePiesa || '').toLowerCase();
    const isDiscountText =
      descLow.includes('reducere') ||
      descLow.includes('discount') ||
      descLow.includes('discont') ||
      descLow.includes('rabat') ||
      descLow.includes('remiza') ||
      descLow.includes('bonificatie');
    const isPhysicalReturnGuess = Number(item?.cantitate || 0) < 0 && !isDiscountText;

    // Căutăm o potrivire în stoc după cod sau denumire
    const code = String(item?.codArticolFurnizor || '').trim().toLowerCase();
    const matchedStock = stocuriFlota.find(
      (s: any) =>
        (code && String(s.codArticol || '').trim().toLowerCase() === code) ||
        (s.denumire && descLow.includes(String(s.denumire).trim().toLowerCase()))
    );

    if (isPhysicalReturnGuess && matchedStock && matchedStock.stocCurent > 0) {
      setReducereTip('DEPOZIT');
      setReducereStocMode('RETUR_FIZIC');
      setReducereArticolStocId(matchedStock.id);
      setReducereCantitateRetur(Math.abs(Number(item?.cantitate || 1)) || 1);
    } else if (isDiscountText && matchedStock && matchedStock.stocCurent > 0) {
      setReducereTip('DEPOZIT');
      setReducereStocMode('AJUSTARE_VALOARE');
      setReducereArticolStocId(matchedStock.id);
      setReducereCantitateRetur(1);
    } else {
      setReducereTip('VEHICUL');
      setReducereStocMode(isPhysicalReturnGuess ? 'RETUR_FIZIC' : 'AJUSTARE_VALOARE');
      setReducereArticolStocId(matchedStock?.id || (stocuriFlota[0]?.id || ''));
      setReducereCantitateRetur(Math.abs(Number(item?.cantitate || 1)) || 1);
    }
    setReducereVehiculId(vehiculeFlota[0]?.id || '');
  };

  const handleSubmitReducere = async () => {
    if (!reducereModalItem || !selectedFactura) return;
    let tipOperatiune: 'REDUCERE_VEHICUL' | 'STOC_AJUSTARE_VALOARE' | 'STOC_RETUR_FIZIC' | 'REDUCERE_FURNIZOR' = 'REDUCERE_FURNIZOR';
    if (reducereTip === 'VEHICUL') {
      if (!reducereVehiculId) {
        showToast('Selectați mașina pe care se aplică reducerea.', 'warning');
        return;
      }
      tipOperatiune = 'REDUCERE_VEHICUL';
    } else if (reducereTip === 'DEPOZIT') {
      if (!reducereArticolStocId) {
        showToast('Selectați articolul din depozit.', 'warning');
        return;
      }
      tipOperatiune = reducereStocMode === 'RETUR_FIZIC' ? 'STOC_RETUR_FIZIC' : 'STOC_AJUSTARE_VALOARE';
    }

    setSavingReducere(true);
    try {
      const res = await authFetch(`${API_BASE_URL}/efactura/items/${reducereModalItem.id}/proceseaza-reducere`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tipOperatiune,
          vehiculId: reducereTip === 'VEHICUL' ? reducereVehiculId : undefined,
          articolStocId: reducereTip === 'DEPOZIT' ? reducereArticolStocId : undefined,
          cantitateRetur: reducereTip === 'DEPOZIT' && reducereStocMode === 'RETUR_FIZIC' ? reducereCantitateRetur : undefined,
          observatii: reducereObservatii,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        showToast(data.mesaj || 'Reducerea a fost procesată cu succes!', 'success', 4500);
        setReducereModalItem(null);
        const newArticole = Array.isArray(data.articole) ? data.articole : selectedFactura.articole;
        const newStare = data.facturaStare || selectedFactura.stare;
        setSelectedFactura({ ...selectedFactura, stare: newStare, articole: newArticole });
        setFacturi((prev) => {
          const updated = prev.map((f) =>
            f.id === selectedFactura.id ? { ...f, stare: newStare, articole: newArticole } : f
          );
          efacturaCache.facturi = updated;
          return updated;
        });
        fetchData(true);
      } else {
        const errMsg = await extractApiErrorMessage(res, 'Nu s-a putut procesa reducerea.');
        showToast(`Eroare: ${errMsg}`, 'error', 5000);
      }
    } catch {
      showToast('Eroare de conexiune la procesarea reducerii.', 'error', 4000);
    } finally {
      setSavingReducere(false);
    }
  };

  // OPEN IMPORT MODAL FOR A SINGLE ITEM
  const openImportItemModal = (
    item: any,
    isSerializat = false,
    startAsDirectMasina = false,
    overrideNonTire = false,
  ) => {
    setForceNonTireOverride(overrideNonTire);
    setImportingItem(item);
    const cantProcesata = Number(item.cantitateProcesata || 0);
    const cantRamasa = Math.max(0, Number((item.cantitate - cantProcesata).toFixed(4)));

    setCantitateAlocata(cantRamasa || 1);
    setCantitateDepozitImport(cantRamasa || 1);
    setObservatiiInternPiesa(item.observatiiIntern || '');

    const rawCode = item.codArticolFurnizor;
    const cleanCif = (selectedFactura?.cifVanzator || '').replace(/[^0-9]/g, '') || 'ART';
    const fallbackCode = `${cleanCif}-${item.numarLinie || 1}`;
    const code = rawCode || fallbackCode;

    setCodArticolCalculat(code);

    // Rezolvare inteligentă Categorie & Subcategorie din baza de date
    const resCat = resolveCategoryAndSubcategory(item.descrierePiesa, categoriiStoc);
    const isAnvelopaText = !overrideNonTire && isAnvelopaItemHelper(item, resCat.categorie);
    const resolvedCatName = overrideNonTire && /anvelop|cauciuc|pneu/i.test(resCat.categorie || '') ? 'Alte' : resCat.categorie;
    const resolvedSubName = overrideNonTire && /anvelop|cauciuc|pneu/i.test(resCat.categorie || '') ? '' : resCat.subcategorie;

    if (resCat.confidence !== 'LOW' && !overrideNonTire) {
      setSugestieDetectata({
        categorie: resolvedCatName,
        subcategorie: resolvedSubName,
        confidence: resCat.confidence,
      });
    } else {
      setSugestieDetectata(null);
    }

    // Pre-completare automată categorie & subcategorie
    setTargetCategorie(resolvedCatName);
    setTargetSubcategorie(resolvedSubName);
    setTargetCategorieDirect(resolvedCatName);
    setTargetSubcategorieDirect(resolvedSubName);

    // Auto-recunoaștere cod articol existent în depozitele flotei
    const cleanSearchCode = (code || '').trim().toLowerCase().replace(/[^a-z0-9]/gi, '');
    const cleanRawCode = (rawCode || '').trim().toLowerCase().replace(/[^a-z0-9]/gi, '');
    const matchedStock = stocuriFlota.find((s) => {
      const sCod = (s.codPiesa || s.codFurnizor || '').trim().toLowerCase().replace(/[^a-z0-9]/gi, '');
      return sCod && ((cleanSearchCode && sCod === cleanSearchCode) || (cleanRawCode && sCod === cleanRawCode));
    });

    if (matchedStock) {
      if (matchedStock.depozitId) setTargetDepozitId(matchedStock.depozitId);
      if (matchedStock.categorie) {
        setTargetCategorie(matchedStock.categorie);
        setTargetCategorieDirect(matchedStock.categorie);
      }
      if (matchedStock.subcategorie) {
        setTargetSubcategorie(matchedStock.subcategorie);
        setTargetSubcategorieDirect(matchedStock.subcategorie);
      }
      if (matchedStock.observatiiIntern && !item.observatiiIntern) {
        setObservatiiInternPiesa(matchedStock.observatiiIntern);
      }
    }

    const finalCatName = matchedStock?.categorie || resCat.categorie;
    const finalSubName = matchedStock?.subcategorie || resCat.subcategorie;
    const matchedCatObj = categoriiStoc.find((c: any) => c.nume === finalCatName);
    const matchedSubObj = (matchedCatObj?.subcategorii || []).find((sc: any) => sc.nume === finalSubName);
    const initIsTrackable = isNormTrackableCategoryOrItem(
      finalCatName,
      matchedCatObj?.esteFluid,
      matchedStock?.tipLichid || matchedSubObj?.tipLichid,
      item.unitateMasura,
      item.descrierePiesa,
    );
    const initTip =
      matchedStock?.tipLichid ||
      matchedSubObj?.tipLichid ||
      (initIsTrackable
        ? detectTipLichidFromStockText({
            denumire: item.descrierePiesa,
            categorie: finalCatName,
            subcategorie: finalSubName,
          })
        : '');
    setTargetTipLichid(initTip);
    setTargetTipLichidDirect(initTip);
    setMarcaUleiImport(matchedStock?.marcaUlei || '');

    setIsAddingNewCat(false);
    setIsAddingNewSubcat(false);
    setNewCatNume('');
    setNewSubcatNume('');

    const isZeroFactura = Math.abs(Number(selectedFactura?.valoareTotala || 0)) < 0.05;
    setIsGarantieGratuita(isZeroFactura);
    setAreGarantieProducator(isZeroFactura || isSerializat);
    setDurataGarantieLuni(24);
    setDurataGarantieKm(2000);
    setSerieUnicaCustom('');

    setIsImportSerializat(isSerializat || isAnvelopaText);

    // Detecție Inteligentă Ambalaj Fluid (ex: Ulei motor 60 ltr facturat la 1 buc)
    const pkg = detectFluidPackaging(item.descrierePiesa, item.unitateMasura);
    const catIsFluid = /ulei|lubrifiant|antigel|racire|adblue|lichid/i.test(resCat.categorie || '');
    const enableConversion = pkg.isPackagedFluid || (catIsFluid && pkg.detectedVolume !== null && pkg.detectedVolume > 0);

    setEsteConversieVolum(enableConversion);
    const initVol = pkg.detectedVolume || (catIsFluid ? 20 : 1);
    setVolumAmbalaj(initVol);
    setUmConversie(pkg.detectedUnit || 'L');
    setTipOperatiuneFluidDirect(/completare|top[- ]?up/i.test(item.descrierePiesa || '') ? 'COMPLETARE_ULEI' : 'SCHIMB_ULEI');

    // Detecție și adăugare automată ECOVALOARE pentru anvelope + costuri suplimentare (dacă este piesă unică)
    const ecoInfo = (isAnvelopaText && !isZeroFactura && !enableConversion)
      ? computeEcoValoarePerBuc(item, selectedFactura?.articole || [])
      : { ecoPerBuc: 0, ecoRemainingQty: 0 };

    setEcovalorPerBuc(ecoInfo.ecoPerBuc);
    setIncludeEcovalor(ecoInfo.ecoPerBuc > 0);

    const feeInfo = !isZeroFactura
      ? computeExtraFeesForSinglePart(item, selectedFactura?.articole || [])
      : { feeItems: [], feeTotal: 0, feePerInvoiceUnit: 0 };
    setExtraFeeInfo(feeInfo);
    setIncludeCostSuplimentar(feeInfo.feeTotal > 0);

    if (isZeroFactura) {
      setPretUnitarImport(0);
    } else if (enableConversion && initVol > 0) {
      const unitPretLitri = Number(((Number(item.pretUnitar || 0) + feeInfo.feePerInvoiceUnit) / initVol).toFixed(2));
      setPretUnitarImport(unitPretLitri);
    } else {
      const basePret = Number(item.pretUnitar || 0);
      const addedTotal = (ecoInfo.ecoPerBuc || 0) + (feeInfo.feePerInvoiceUnit || 0);
      setPretUnitarImport(addedTotal > 0 ? Number((basePret + addedTotal).toFixed(2)) : basePret);
    }
    
    // Inițializare listă de serii per bucată
    const count = Math.max(1, Math.ceil(cantRamasa || 1));
    const initialSerii = [];
    const timestampSuffix = Date.now().toString().slice(-4);
    for (let i = 1; i <= count; i++) {
      initialSerii.push({
        id: i,
        serie: count === 1 && item.codArticolFurnizor ? item.codArticolFurnizor : `SN-${timestampSuffix}-${i.toString().padStart(2, '0')}`,
        dot: '',
      });
    }
    setSeriiList(initialSerii);

    // Inițializare parametri Alocare Directă pe Mașină / Comandă de Lucru
    if (startAsDirectMasina && isAnvelopaText) {
      showToast(
        'Anvelopele se recepționează mai întâi în Magazie Anvelope, apoi se montează pe vehicul din Anvelope & Harta Axe.',
        'warning',
        4500
      );
      setTipDestinatieImport('DEPOZIT');
    } else {
      setTipDestinatieImport(startAsDirectMasina ? 'DIRECT_MASINA' : 'DEPOZIT');
    }
    setDataComandaDirect(new Date().toISOString().slice(0, 10));
    setValoareContorDirectText('');
    setSelectedMecaniciList(mecaniciFlota.length > 0 ? [mecaniciFlota[0].nume] : ['Ion Popescu (Atelier)']);
    setAutoFinalizeComanda(false);
    setForceNewComanda(false);
    setObservatiiComanda(`Montat din factură ${selectedFactura?.numarFactura || ''} (${selectedFactura?.numeVanzator || ''}) - ${item.descrierePiesa}`);
    fetchComenziDeschise();
  };

  // Recunoaștere Automată Articol în Stoc existent pe baza Codului de Articol
  const articolRecunoscutInStoc = useMemo(() => {
    if (!importingItem) return null;
    const rawCode = (codArticolCalculat || importingItem.codArticolFurnizor || '').trim().toLowerCase().replace(/[^a-z0-9]/gi, '');
    if (!rawCode || rawCode.length < 3) return null;

    return stocuriFlota.find((s) => {
      const sCod = (s.codPiesa || s.codFurnizor || '').trim().toLowerCase().replace(/[^a-z0-9]/gi, '');
      return sCod && sCod === rawCode;
    });
  }, [importingItem, codArticolCalculat, stocuriFlota]);

  // Opțiuni unificate pentru Combobox-ul de Vehicule (cu comenzile deschise prioritizate sus)
  const vehiculComboboxOptions: ComboboxOption[] = useMemo(() => {
    const openSet = new Set(comenziDeschiseFlota.map((c) => c.vehiculId));
    const sorted = [...vehiculeFlota].sort((a, b) => {
      const aOpen = openSet.has(a.id) ? 0 : 1;
      const bOpen = openSet.has(b.id) ? 0 : 1;
      if (aOpen !== bOpen) return aOpen - bOpen;
      return String(a.numarInmatriculare || a.numarIntern || '').localeCompare(
        String(b.numarInmatriculare || b.numarIntern || ''),
      );
    });
    return sorted.map((v) => {
      const hasOpen = openSet.has(v.id);
      const nrInm = v.numarInmatriculare || '';
      const nrInt = v.numarIntern || '';
      const label = nrInm && nrInt && nrInm !== nrInt ? `${nrInm} • ${nrInt}` : nrInm || nrInt || 'Vehicul';
      return {
        value: v.id,
        label,
        sublabel: `${v.marca || ''} ${v.model || ''} (${v.categorieEnum || 'UTILAJ'})`.trim(),
        badge: hasOpen ? 'Comandă deschisă' : v.categorieEnum || undefined,
        badgeTone: hasOpen ? 'emerald' : 'slate',
        pinned: hasOpen,
        keywords: `${v.numarIntern || ''} ${v.numarInmatriculare || ''} ${v.marca || ''} ${v.model || ''} ${v.categorieEnum || ''}`,
      };
    });
  }, [vehiculeFlota, comenziDeschiseFlota]);

  const stocComboboxOptions: ComboboxOption[] = useMemo(() => {
    const sorted = [...stocuriFlota].sort((a: any, b: any) => {
      const aHas = Number(a.stocCurent || 0) > 0 ? 0 : 1;
      const bHas = Number(b.stocCurent || 0) > 0 ? 0 : 1;
      if (aHas !== bHas) return aHas - bHas;
      return String(a.denumire || '').localeCompare(String(b.denumire || ''), 'ro-RO', { numeric: true });
    });
    return sorted.map((s: any) => {
      const stoc = Number(s.stocCurent || 0);
      const rezervat = Number(s.stocRezervat || 0);
      const disp = s.stocDisponibil !== undefined ? Number(s.stocDisponibil) : Math.max(0, stoc - rezervat);
      const depNume = s.depozit?.nume || 'Depozit Central';
      const um = s.unitateMasura || 'buc';
      return {
        value: s.id,
        label: s.denumire || 'Articol',
        sublabel: `${depNume} • Cod: ${s.codArticol || s.codPiesa || '-'} • Preț: ${Number(s.pretUnitar || 0).toFixed(2)} RON`,
        badge: rezervat > 0 ? `Disp: ${disp}/${stoc} ${um}` : `Stoc: ${stoc} ${um}`,
        badgeTone: disp > 0 ? 'emerald' : stoc > 0 ? 'amber' : 'slate',
        pinned: stoc > 0,
        keywords: `${s.denumire || ''} ${s.codArticol || ''} ${s.codPiesa || ''} ${s.categorie || ''} ${depNume}`,
      };
    });
  }, [stocuriFlota]);

  const handleSelectVehiculDirect = (vId: string) => {
    setSelectedVehiculId(vId);
    setValoareContorDirectText('');
    const openOrders = comenziDeschiseFlota.filter((c) => c.vehiculId === vId);
    if (openOrders.length > 0) {
      setSelectedComandaLucruId(openOrders[0].id);
      setModAlocareMasina('EXISTENTA');
    } else {
      setSelectedComandaLucruId('');
      setModAlocareMasina('NOUA');
    }
  };

  // Listă unică de mecanici disponibili pentru selecție multiplă
  const optiuniMecanici = useMemo(() => {
    const list = [
      ...mecaniciFlota.map((m: any) => m.nume),
      'Atelier Intern',
      'Echipă Mobilă Service',
    ];
    return Array.from(new Set(list.filter(Boolean)));
  }, [mecaniciFlota]);

  const toggleMecanicDirect = (nume: string) => {
    setSelectedMecaniciList((prev) => {
      if (prev.includes(nume)) {
        if (prev.length <= 1) return prev;
        return prev.filter((m) => m !== nume);
      } else {
        return [...prev, nume];
      }
    });
  };

  // Verificare Consolidare Stoc Existent (doar dacă e într-adevăr același articol/cod/vâscozitate)
  const articolConsolidareExistent = useMemo(() => {
    if (!targetCategorie || !targetDepozitId || !importingItem) return null;
    const catLower = targetCategorie.toLowerCase();
    const esteFluid = /ulei|lubrifiant|antigel|racire|adblue|lichid/i.test(catLower) || (importingItem.unitateMasura || '').toLowerCase() === 'l';
    if (!esteFluid) return null;

    const rawCode = (codArticolCalculat || importingItem.codArticolFurnizor || '').trim().toLowerCase();
    const descLower = (importingItem.descrierePiesa || '').toLowerCase().trim();

    return stocuriFlota.find((s) => {
      if (s.depozitId !== targetDepozitId) return false;

      // 1. Potrivire exactă după cod articol
      const sCod = (s.codPiesa || s.codFurnizor || '').trim().toLowerCase();
      if (rawCode && sCod && rawCode === sCod) return true;

      // 2. Potrivire strictă după denumire articol în cadrul aceleiași categorii
      const sDenumire = (s.denumire || '').toLowerCase().trim();
      if (sDenumire && descLower) {
        if (sDenumire === descLower) return true;

        // Vâscozitățile diferite (ex: 10w40 vs 15w40) NU se consolidează niciodată
        const extractVisc = (str: string) => str.match(/\b\d+w[- ]?\d+\b/i)?.[0]?.replace(/[\s-]/g, '').toLowerCase();
        const v1 = extractVisc(descLower);
        const v2 = extractVisc(sDenumire);
        if (v1 && v2 && v1 !== v2) return false;

        // Dacă au aceeași marcă și aceeași vâscozitate specifică
        if (v1 && v2 && v1 === v2) {
          const m1 = descLower.replace(/[^a-z0-9]/g, ' ').split(/\s+/).filter(w => w.length >= 4);
          const m2 = new Set(sDenumire.replace(/[^a-z0-9]/g, ' ').split(/\s+/).filter(w => w.length >= 4));
          const common = m1.filter(w => m2.has(w));
          if (common.length >= 2) return true;
        }
      }

      return false;
    });
  }, [targetCategorie, targetDepozitId, importingItem, codArticolCalculat, stocuriFlota]);

  // QUICK CREATE CATEGORY HANDLER (shared between Depozit, Direct pe Mașină & Recepție Manuală)
  const handleQuickCreateCategory = async (mode: 'DEPOZIT' | 'DIRECT' | 'MANUAL' = 'DEPOZIT') => {
    const cleanName = newCatNume.trim();
    if (!cleanName) return;
    setSavingNewCat(true);
    try {
      const res = await authFetch(`${API_BASE_URL}/stocuri-garantii/categorii`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nume: cleanName }),
      });
      if (res.ok) {
        const created = await res.json();
        const newName = created.nume || cleanName;
        setCategoriiStoc((prev) => {
          const exists = prev.some((c: any) => String(c.nume || '').toLowerCase() === newName.toLowerCase());
          if (exists) return prev;
          return [...prev, { ...created, nume: newName, subcategorii: created.subcategorii || [] }].sort((a, b) =>
            String(a.nume || '').localeCompare(String(b.nume || '')),
          );
        });
        if (mode === 'DIRECT') {
          setTargetCategorieDirect(newName);
          setTargetSubcategorieDirect('');
        } else if (mode === 'MANUAL') {
          setBevCategorie(newName);
          setBevSubcategorie('');
        } else {
          setTargetCategorie(newName);
          setTargetSubcategorie('');
        }
        setIsAddingNewCat(false);
        setNewCatNume('');
        showToast(`Categoria "${newName}" a fost salvată în baza de date!`, 'success', 2500);
        void fetchData(true);
      } else {
        const errMsg = await extractApiErrorMessage(res, 'Verificați datele');
        alert(`Eroare la crearea categoriei: ${errMsg}`);
      }
    } catch {
      alert('Eroare la salvarea noii categorii.');
    } finally {
      setSavingNewCat(false);
    }
  };

  // QUICK CREATE SUBCATEGORY HANDLER (shared between Depozit, Direct pe Mașină & Recepție Manuală)
  const handleQuickCreateSubcategory = async (mode: 'DEPOZIT' | 'DIRECT' | 'MANUAL' = 'DEPOZIT') => {
    const cleanSubName = newSubcatNume.trim();
    if (!cleanSubName) return;
    const parentCatName =
      mode === 'DIRECT'
        ? targetCategorieDirect
        : mode === 'MANUAL'
        ? bevCategorie
        : targetCategorie;
    if (!parentCatName) {
      showToast('Selectați mai întâi o categorie principală.', 'warning');
      return;
    }
    const parentCatObj = categoriiStoc.find(
      (c: any) => String(c.nume || '').toLowerCase() === parentCatName.trim().toLowerCase(),
    );

    const resolvedTipLichid =
      mode === 'DIRECT'
        ? targetTipLichidDirect
        : mode === 'MANUAL'
        ? (bevTipLichid !== 'NICIUNUL' ? bevTipLichid : undefined)
        : targetTipLichid;

    setSavingNewSubcat(true);
    try {
      const res = await authFetch(`${API_BASE_URL}/stocuri-garantii/subcategorii`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          categorieStocId: parentCatObj?.id,
          categorieNume: parentCatName,
          nume: cleanSubName,
          tipLichid: resolvedTipLichid || undefined,
        }),
      });
      if (res.ok) {
        const created = await res.json();
        const newSubName = created.nume || cleanSubName;
        setCategoriiStoc((prev) =>
          prev.map((c: any) => {
            if (String(c.nume || '').toLowerCase() !== parentCatName.trim().toLowerCase()) return c;
            const subs = Array.isArray(c.subcategorii) ? c.subcategorii : [];
            const exists = subs.some((s: any) => String(s.nume || '').toLowerCase() === newSubName.toLowerCase());
            return exists ? c : { ...c, subcategorii: [...subs, { ...created, nume: newSubName }] };
          }),
        );
        if (mode === 'DIRECT') {
          setTargetSubcategorieDirect(newSubName);
        } else if (mode === 'MANUAL') {
          setBevSubcategorie(newSubName);
        } else {
          setTargetSubcategorie(newSubName);
        }
        setIsAddingNewSubcat(false);
        setNewSubcatNume('');
        showToast(`Subcategoria "${newSubName}" a fost salvată în baza de date!`, 'success', 2500);
        void fetchData(true);
      } else {
        const errMsg = await extractApiErrorMessage(res, 'Verificați datele');
        alert(`Eroare la crearea subcategoriei: ${errMsg}`);
      }
    } catch {
      alert('Eroare la salvarea noii subcategorii.');
    } finally {
      setSavingNewSubcat(false);
    }
  };

  const renderCategoryAndSubcategoryFields = (mode: 'DEPOZIT' | 'DIRECT') => {
    const isDirect = mode === 'DIRECT';
    const currentCat = isDirect ? targetCategorieDirect : targetCategorie;
    const currentSubcat = isDirect ? targetSubcategorieDirect : targetSubcategorie;
    const currentTip = isDirect ? targetTipLichidDirect : targetTipLichid;
    const setCat = isDirect ? setTargetCategorieDirect : setTargetCategorie;
    const setSubcat = isDirect ? setTargetSubcategorieDirect : setTargetSubcategorie;
    const setTip = isDirect ? setTargetTipLichidDirect : setTargetTipLichid;

    const currentCatObj = categoriiStoc.find(
      (c: any) => c.nume === currentCat || c.id === currentCat,
    );
    const availableSubcats = [...(currentCatObj?.subcategorii || [])];
    if (
      currentCat.trim().toLowerCase() === 'alte' &&
      !availableSubcats.some((s: any) => (s.nume || '').trim().toLowerCase() === 'alte piese')
    ) {
      availableSubcats.unshift({ id: `alte-piese-opt-${mode}`, nume: 'Alte piese' });
    }
    const showFluidTipPicker = isNormTrackableCategoryOrItem(
      currentCat,
      currentCatObj?.esteFluid,
      currentTip,
      importingItem?.unitateMasura,
      importingItem?.descrierePiesa,
    );

    return (
      <div className={isDirect ? 'grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-morning-200' : 'space-y-3'}>
        {/* CATEGORIE */}
        <div>
          <div className="flex items-center justify-between mb-1 gap-2">
            <div className="flex items-center space-x-2 min-w-0">
              <label className="text-sage-700 font-bold text-xs">
                {isDirect ? 'Categorie Piesă: *' : 'Categorie Stoc: *'}
              </label>
              {!isDirect && sugestieDetectata && currentCat === sugestieDetectata.categorie && (
                <span className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                  Detectat automat
                </span>
              )}
            </div>
            <div className="flex items-center space-x-2 shrink-0">
              {!isDirect && sugestieDetectata && currentCat !== sugestieDetectata.categorie && (
                <button
                  type="button"
                  onClick={() => {
                    setCat(sugestieDetectata.categorie);
                    setSubcat(sugestieDetectata.subcategorie);
                  }}
                  className="text-sapphire-600 hover:text-sapphire-800 font-semibold text-[11px] underline cursor-pointer"
                >
                  Resetare la sugestie ({sugestieDetectata.categorie})
                </button>
              )}
              {!isAddingNewCat && (
                <button
                  type="button"
                  onClick={() => {
                    setIsAddingNewCat(true);
                    setIsAddingNewSubcat(false);
                    setNewCatNume('');
                  }}
                  className="text-emerald-700 hover:text-emerald-800 font-bold text-[11px] flex items-center space-x-0.5 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Categorie Nouă</span>
                </button>
              )}
            </div>
          </div>

          {isAddingNewCat ? (
            <div className="p-2.5 bg-emerald-50/70 border border-emerald-300 rounded-xl space-y-2">
              <input
                type="text"
                autoFocus
                value={newCatNume}
                onChange={(e) => setNewCatNume(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleQuickCreateCategory(mode);
                  } else if (e.key === 'Escape') {
                    setIsAddingNewCat(false);
                  }
                }}
                placeholder="Nume categorie nouă (ex: Scule & Utilaje)..."
                className="w-full bg-white border border-emerald-300 rounded-lg p-2 text-sapphire-900 font-bold text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
              />
              <div className="flex justify-end space-x-2">
                <button
                  type="button"
                  onClick={() => setIsAddingNewCat(false)}
                  className="px-2.5 py-1 rounded-lg bg-white border border-morning-200 text-slate-700 text-[11px] font-semibold cursor-pointer"
                >
                  Anulează
                </button>
                <button
                  type="button"
                  onClick={() => handleQuickCreateCategory(mode)}
                  disabled={savingNewCat || !newCatNume.trim()}
                  className="px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] shadow-xs disabled:opacity-50 cursor-pointer"
                >
                  {savingNewCat ? 'Se salvează...' : 'Salvează Categoria'}
                </button>
              </div>
            </div>
          ) : (
            <FilterableSelect
              value={currentCat}
              onChange={(e) => {
                const val = e.target.value;
                setCat(val);
                const catObj = categoriiStoc.find((c: any) => c.nume === val || c.id === val);
                if (val.trim().toLowerCase() === 'alte') {
                  const alteSub =
                    catObj?.subcategorii?.find((s: any) => /alte\s*piese/i.test(s.nume || ''))?.nume ||
                    'Alte piese';
                  setSubcat(alteSub);
                } else {
                  setSubcat('');
                }
                if (!isNormTrackableCategoryOrItem(val, catObj?.esteFluid, '', importingItem?.unitateMasura, importingItem?.descrierePiesa)) {
                  setTip('');
                } else if (!currentTip) {
                  setTip(
                    detectTipLichidFromStockText({
                      denumire: importingItem?.descrierePiesa,
                      categorie: val,
                    }),
                  );
                }
              }}
              searchPlaceholder="Caută categorie..."
              className={`w-full rounded-xl p-2.5 text-sapphire-900 font-bold text-xs ${
                isDirect
                  ? 'bg-white border border-morning-300'
                  : 'bg-morning-100 border border-morning-200'
              }`}
            >
              {categoriiStoc.length > 0 ? (
                categoriiStoc.map((c) => (
                  <option key={c.id || c.nume} value={c.nume}>
                    {c.nume}
                  </option>
                ))
              ) : (
                <option value="">Se încarcă categoriile din sistem...</option>
              )}
            </FilterableSelect>
          )}
        </div>

        {/* SUBCATEGORIE */}
        <div>
          <div className="flex items-center justify-between mb-1 gap-2">
            <label className="text-sage-700 font-bold text-xs">
              {isDirect ? 'Subcategorie Piesă (Opțional):' : 'Subcategorie Stoc (Opțional):'}
            </label>
            {!isAddingNewSubcat && (
              <button
                type="button"
                onClick={() => {
                  setIsAddingNewSubcat(true);
                  setIsAddingNewCat(false);
                  setNewSubcatNume('');
                }}
                className="text-sapphire-700 hover:text-sapphire-800 font-bold text-[11px] flex items-center space-x-0.5 shrink-0 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Subcategorie Nouă</span>
              </button>
            )}
          </div>

          {isAddingNewSubcat ? (
            <div className="p-2.5 bg-sapphire-50/70 border border-sapphire-300 rounded-xl space-y-2">
              <input
                type="text"
                autoFocus
                value={newSubcatNume}
                onChange={(e) => setNewSubcatNume(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleQuickCreateSubcategory(mode);
                  } else if (e.key === 'Escape') {
                    setIsAddingNewSubcat(false);
                  }
                }}
                placeholder={`Subcategorie pentru "${currentCat}"...`}
                className="w-full bg-white border border-sapphire-300 rounded-lg p-2 text-sapphire-900 font-bold text-xs focus:outline-none focus:ring-2 focus:ring-sapphire-500/20"
              />
              <div className="flex justify-end space-x-2">
                <button
                  type="button"
                  onClick={() => setIsAddingNewSubcat(false)}
                  className="px-2.5 py-1 rounded-lg bg-white border border-morning-200 text-slate-700 text-[11px] font-semibold cursor-pointer"
                >
                  Anulează
                </button>
                <button
                  type="button"
                  onClick={() => handleQuickCreateSubcategory(mode)}
                  disabled={savingNewSubcat || !newSubcatNume.trim()}
                  className="px-3 py-1 rounded-lg bg-sapphire-600 hover:bg-sapphire-700 text-white font-bold text-[11px] shadow-xs disabled:opacity-50 cursor-pointer"
                >
                  {savingNewSubcat ? 'Se salvează...' : 'Salvează Subcategoria'}
                </button>
              </div>
            </div>
          ) : (
            <FilterableSelect
              value={currentSubcat}
              onChange={(e) => {
                const subVal = e.target.value;
                setSubcat(subVal);
                const subObj = availableSubcats.find((s: any) => s.nume === subVal);
                if (subObj?.tipLichid) {
                  setTip(subObj.tipLichid);
                }
              }}
              searchPlaceholder="Caută subcategorie..."
              className={`w-full rounded-xl p-2.5 text-sapphire-900 font-bold text-xs ${
                isDirect
                  ? 'bg-white border border-morning-300'
                  : 'bg-morning-100 border border-morning-200'
              }`}
            >
              <option value="">
                {isDirect ? '-- Fără Subcategorie --' : '-- Fără Subcategorie (Doar Categoria Principală) --'}
              </option>
              {availableSubcats.map((sub: any) => {
                const tf = sub.tipLichid ? tipuriFluide.find((t) => t.cod === sub.tipLichid) : null;
                return (
                  <option key={sub.id || sub.nume} value={sub.nume}>
                    {sub.nume}{tf ? ` [Normă: ${tf.nume}]` : sub.descriere ? ` (${sub.descriere})` : ''}
                  </option>
                );
              })}
            </FilterableSelect>
          )}
        </div>

        {/* TIP LUBRIFIANT / NORMĂ (AFISAT PENTRU FLUIDE / LUBRIFIANTI) */}
        {showFluidTipPicker && (
          <div className={isDirect ? 'sm:col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-3 p-2.5 bg-sapphire-50/70 border border-sapphire-200 rounded-xl' : 'grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 bg-sapphire-50/70 border border-sapphire-200 rounded-xl'}>
            <div className={isDirect ? 'sm:col-span-2' : ''}>
              <label className="text-sapphire-900 font-bold text-xs block mb-1">
                Normă Întreținere (Fluid / Filtru):
              </label>
              <FilterableSelect
                value={currentTip}
                onChange={(e) => setTip(e.target.value)}
                searchPlaceholder="Caută normă..."
                className="w-full bg-white border border-sapphire-200 rounded-xl p-2 text-sapphire-900 font-bold text-xs"
              >
                <option value="">-- Fără asociere normă (detectare automată) --</option>
                {tipuriFluide.map((tf) => (
                  <option key={tf.cod} value={tf.cod}>
                    {tf.nume} ({tf.cod})
                  </option>
                ))}
              </FilterableSelect>
            </div>
            {!isDirect && (
              <div>
                <label className="text-sapphire-900 font-bold text-xs block mb-1">
                  Marcă Lubrifiant (Opțional):
                </label>
                <input
                  value={marcaUleiImport}
                  onChange={(e) => setMarcaUleiImport(e.target.value)}
                  placeholder="ex: Mobil Delvac, Castrol, Liebherr"
                  className="w-full bg-white border border-sapphire-200 rounded-xl p-2 text-sapphire-900 font-semibold text-xs"
                />
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  // EXECUTE DIRECT VEHICLE / WORK ORDER IMPORT (DIRECT PE MAȘINĂ)
  const handleConfirmAlocareDirecta = async () => {
    if (!importingItem) return;

    const isItemTire = isModalTireActive(importingItem, targetCategorieDirect, targetSubcategorieDirect);
    if (isItemTire) {
      showToast(
        'Anvelopele se recepționează exclusiv în Magazie Anvelope și se montează din meniul Anvelope & Siguranță!',
        'warning',
        4000
      );
      return;
    }

    if (!selectedVehiculId) {
      showToast('Vă rugăm să selectați un vehicul din flotă.', 'warning');
      return;
    }

    if (modAlocareMasina === 'EXISTENTA' && !selectedComandaLucruId) {
      showToast('Vă rugăm să selectați o comandă de lucru deschisă.', 'warning');
      return;
    }

    const updatedItemId = importingItem.id;
    const targetFacturaId = selectedFactura?.id || importingItem.facturaId;
    const cantitateAlocataNum = Number(cantitateAlocata || 1);
    const cantitateProcesataVeche = Number(importingItem.cantitateProcesata || 0);
    const esteComplet = (cantitateProcesataVeche + cantitateAlocataNum) >= (importingItem.cantitate - 0.0001);
    const newStareItem = esteComplet ? 'IMPORTAT' : 'NEPROCESAT';

    const directPkg = detectFluidPackaging(importingItem.descrierePiesa, importingItem.unitateMasura);
    const isDirectNonFluid = /\b(filtru|filter|senzor|vas\s+expansiune|furtun|pompa|bec|vopsea|spray|spuma|degresant|sapun|taxa)\b/i.test(importingItem.descrierePiesa || '');
    const isDirectFluid = !isDirectNonFluid && (
      /lubrifian|ulei|antigel|adblue|racire|vaselin/i.test(targetCategorieDirect || '') ||
      /\b(ulei|antigel|adblue|hlp|10w40|15w40|5w30|5w40|80w90|75w90|atf)\b/i.test(importingItem.descrierePiesa || '')
    );
    const realLitersDirect = isDirectFluid
      ? (esteConversieVolum && Number(volumAmbalaj) > 0
          ? Number((cantitateAlocataNum * Number(volumAmbalaj)).toFixed(2))
          : directPkg.detectedVolume && directPkg.detectedVolume > 0
          ? Number((cantitateAlocataNum * directPkg.detectedVolume).toFixed(2))
          : cantitateAlocataNum)
      : undefined;

    setSavingAlocareDirecta(true);
    try {
      const res = await authFetch(`${API_BASE_URL}/efactura/items/${importingItem.id}/aloca-direct-masina`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          modAlocare: modAlocareMasina === 'EXISTENTA' ? 'COMANDA_EXISTENTA' : 'COMANDA_NOUA',
          comandaLucruId: modAlocareMasina === 'EXISTENTA' ? selectedComandaLucruId : undefined,
          vehiculId: selectedVehiculId,
          mecanicResponsabil: selectedMecaniciList.join(', ') || 'Atelier Intern',
          mecaniciResponsabili: selectedMecaniciList,
          dataComanda: dataComandaDirect,
          valoareContor: valoareContorDirectText.trim() !== '' ? Number(valoareContorDirectText) : undefined,
          observatii: observatiiComanda,
          autoFinalize: autoFinalizeComanda,
          forceNew: modAlocareMasina === 'NOUA' ? forceNewComanda : false,
          cantitate: cantitateAlocataNum,
          pretUnitar: isGarantieGratuita ? 0 : Number(pretUnitarImport),
          categorie: targetCategorieDirect || 'Alte',
          subcategorie: targetSubcategorieDirect || undefined,
          tipLichid: targetTipLichidDirect || undefined,
          observatiiIntern: observatiiInternPiesa.trim() || undefined,
          tipOperatiuneFluid: isDirectFluid ? tipOperatiuneFluidDirect : undefined,
          cantitateLitriReala: realLitersDirect,
          areGarantie: areGarantieProducator || isImportSerializat,
          luniGarantie: areGarantieProducator ? Number(durataGarantieLuni) : undefined,
          kilometriGarantie: areGarantieProducator ? Number(durataGarantieKm) : undefined,
          serieUnica: areGarantieProducator ? serieUnicaCustom.trim() : undefined,
          includeFeeItemIds:
            !isGarantieGratuita && includeCostSuplimentar && extraFeeInfo.feeItems.length > 0
              ? extraFeeInfo.feeItems.map((f: any) => f.id)
              : undefined,
        }),
      });

      if (res.ok) {
        const data = await res.json();
        showToast(data.mesaj || 'Piesa a fost alocată cu succes pe comanda de lucru!', 'success');
        setImportingItem(null);

        // ACTUALIZARE OPTIMISTĂ INSTANTANEE (0 ms) - include și liniile de costuri suplimentare absorbite
        const updatedArticoleFromApi = Array.isArray(data.articole) ? data.articole : null;

        if (selectedFactura) {
          const newArticole = updatedArticoleFromApi
            ? updatedArticoleFromApi
            : (selectedFactura.articole || []).map((a: any) =>
                a.id === updatedItemId
                  ? {
                      ...a,
                      stare: newStareItem,
                      cantitateProcesata: (a.cantitateProcesata || 0) + cantitateAlocataNum,
                    }
                  : a
              );
          const hasRemaining = newArticole.some((a: any) => a.stare === 'NEPROCESAT');
          if (!hasRemaining) {
            setSelectedFactura(null);
          } else {
            setSelectedFactura({
              ...selectedFactura,
              stare: data.facturaStare || selectedFactura.stare,
              articole: newArticole,
            });
          }
        }

        setFacturi((prev) => {
          const updated = prev.map((f) => {
            if (f.id !== targetFacturaId) return f;
            const newArticole = updatedArticoleFromApi
              ? updatedArticoleFromApi
              : (f.articole || []).map((a: any) =>
                  a.id === updatedItemId
                    ? {
                        ...a,
                        stare: newStareItem,
                        cantitateProcesata: (a.cantitateProcesata || 0) + cantitateAlocataNum,
                      }
                    : a
                );
            const hasRemaining = newArticole.some((a: any) => a.stare === 'NEPROCESAT');
            return {
              ...f,
              stare: data.facturaStare || (hasRemaining ? 'IMPORTAT_PARȚIAL' : 'IMPORTAT_TOTAL'),
              articole: newArticole,
            };
          });
          efacturaCache.facturi = updated;
          return updated;
        });

        fetchData(true);
      } else {
        const errMsg = await extractApiErrorMessage(res, 'Nu s-a putut aloca piesa pe mașină.');
        showToast(`Eroare: ${errMsg}`, 'error', 5000);
      }
    } catch (e) {
      showToast('Eroare la alocarea piesei pe mașină.', 'error', 4000);
    } finally {
      setSavingAlocareDirecta(false);
    }
  };

  const getActiveSerialCount = (qty: number): number => Math.max(1, Math.round(Number(qty || 1)));

  const handleCantitateDepozitChange = (nextQty: number) => {
    setCantitateDepozitImport(nextQty);
    const targetCount = getActiveSerialCount(nextQty);
    setSeriiList((prev) => {
      if (prev.length >= targetCount) return prev;
      const prefix = codArticolCalculat || 'SN';
      const ts = Date.now().toString().slice(-4);
      const extended = [...prev];
      for (let i = prev.length + 1; i <= targetCount; i++) {
        extended.push({
          id: i,
          serie: `${prefix}-${ts}-${String(i).padStart(2, '0')}`,
          dot: '',
        });
      }
      return extended;
    });
  };

  // EXECUTE ITEM IMPORT INTO INVENTORY (DEPOZITFLOTA)
  const handleConfirmImportItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!importingItem) return;

    if (tipDestinatieImport === 'DIRECT_MASINA') {
      await handleConfirmAlocareDirecta();
      return;
    }

    try {
      const isConversie = esteConversieVolum && Number(volumAmbalaj) > 0;
      const cantitateFacturaDeImportat = Number(cantitateDepozitImport || 1);
      const cantitateReala = isConversie
        ? Number((cantitateFacturaDeImportat * Number(volumAmbalaj)).toFixed(2))
        : cantitateFacturaDeImportat;

      const updatedItemId = importingItem.id;
      const targetFacturaId = selectedFactura?.id || importingItem.facturaId;
      const cantitateProcesataVeche = Number(importingItem.cantitateProcesata || 0);
      const esteComplet = (cantitateProcesataVeche + cantitateFacturaDeImportat) >= (importingItem.cantitate - 0.0001);
      const newStareItem = esteComplet ? 'IMPORTAT' : 'NEPROCESAT';

      const res = await authFetch(`${API_BASE_URL}/efactura/items/${importingItem.id}/importa`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          depozitId: targetDepozitId,
          categorieNume: targetCategorie,
          subcategorieNume: targetSubcategorie,
          tipLichid: targetTipLichid || undefined,
          marcaUlei: marcaUleiImport.trim() || undefined,
          codArticolCalculat,
          pretUnitarCustom: isGarantieGratuita ? 0 : Number(pretUnitarImport),
          conversieAmbalaj: isConversie,
          volumAmbalaj: isConversie ? Number(volumAmbalaj) : undefined,
          cantitateRealaStoc: isConversie ? cantitateReala : undefined,
          cantitate: cantitateFacturaDeImportat,
          observatiiIntern: observatiiInternPiesa.trim() || undefined,
          unitateMasuraCustom: isConversie ? umConversie : undefined,
          areGarantie: areGarantieProducator || isImportSerializat,
          luniGarantie: areGarantieProducator ? Number(durataGarantieLuni) : undefined,
          kilometriGarantie: areGarantieProducator ? Number(durataGarantieKm) : undefined,
          serieUnica: areGarantieProducator ? serieUnicaCustom.trim() : undefined,
          esteAnvelopa: isModalTireActive(importingItem, targetCategorie, targetSubcategorie),
          includeEcovalor: !isGarantieGratuita && ecovalorPerBuc > 0 ? includeEcovalor : false,
          includeFeeItemIds:
            !isGarantieGratuita && includeCostSuplimentar && extraFeeInfo.feeItems.length > 0
              ? extraFeeInfo.feeItems.map((f: any) => f.id)
              : undefined,
          seriiIndividuale: isImportSerializat
            ? seriiList
                .slice(0, Math.max(1, Math.round(cantitateFacturaDeImportat)))
                .map((s) => ({ serie: s.serie, dot: s.dot }))
            : undefined,
        }),
      });

      if (res.ok) {
        const data = await res.json();
        showToast(data.mesaj || 'Articol importat cu succes în stoc!', 'success');
        setImportingItem(null);

        // ACTUALIZARE OPTIMISTĂ INSTANTANEE (0 ms) - include și liniile ECOVALOARE absorbite automat
        const updatedArticoleFromApi = Array.isArray(data.articole) ? data.articole : null;

        if (selectedFactura) {
          const newArticole = updatedArticoleFromApi
            ? updatedArticoleFromApi
            : (selectedFactura.articole || []).map((a: any) =>
                a.id === updatedItemId
                  ? {
                      ...a,
                      stare: data.item?.stare || newStareItem,
                      cantitateProcesata: (a.cantitateProcesata || 0) + cantitateFacturaDeImportat,
                    }
                  : a
              );
          const hasRemaining = newArticole.some((a: any) => a.stare === 'NEPROCESAT');
          if (!hasRemaining) {
            setSelectedFactura(null);
          } else {
            setSelectedFactura({
              ...selectedFactura,
              stare: data.facturaStare || selectedFactura.stare,
              articole: newArticole,
            });
          }
        }

        setFacturi((prev) => {
          const updated = prev.map((f) => {
            if (f.id !== targetFacturaId) return f;
            const newArticole = updatedArticoleFromApi
              ? updatedArticoleFromApi
              : (f.articole || []).map((a: any) =>
                  a.id === updatedItemId
                    ? {
                        ...a,
                        stare: data.item?.stare || newStareItem,
                        cantitateProcesata: (a.cantitateProcesata || 0) + cantitateFacturaDeImportat,
                      }
                    : a
                );
            const hasRemaining = newArticole.some((a: any) => a.stare === 'NEPROCESAT');
            return {
              ...f,
              stare: data.facturaStare || (hasRemaining ? 'IMPORTAT_PARȚIAL' : 'IMPORTAT_TOTAL'),
              articole: newArticole,
            };
          });
          efacturaCache.facturi = updated;
          return updated;
        });

        fetchData(true);
      } else {
        const errMsg = await extractApiErrorMessage(res, 'Eroare la importul articolului în stoc.');
        showToast(`Eroare: ${errMsg}`, 'error', 5000);
      }
    } catch (e) {
      showToast('Eroare la importul articolului în stoc.', 'error', 4000);
    }
  };

  // EXECUTE ITEM DISCARD (EXCLUDERE SERVICII / REGIE)
  const handleEliminaItem = async (itemId: string, descriere: string) => {
    const confirmed = await showConfirm(
      'Confirmare Excludere Linie',
      `Doriți să EXCLUDEȚI linia "${descriere}"?\nAceasta reprezintă o cheltuială de servicii / regie și NU va fi adăugată în stoc.`,
      'Da, exclude linia',
      'Anulează'
    );
    if (!confirmed) return;

    try {
      const targetFacturaId = selectedFactura?.id;
      const res = await authFetch(`${API_BASE_URL}/efactura/items/${itemId}/elimina`, {
        method: 'POST',
      });

      if (res.ok) {
        showToast(`Linia "${descriere}" a fost marcată ca Exclusă / Servicii.`, 'success');

        // ACTUALIZARE OPTIMISTĂ INSTANTANEE (0 ms)
        if (selectedFactura) {
          const newArticole = (selectedFactura.articole || []).map((a: any) =>
            a.id === itemId ? { ...a, stare: 'ELIMINAT' } : a
          );
          const hasRemaining = newArticole.some((a: any) => a.stare === 'NEPROCESAT');
          if (!hasRemaining) {
            setSelectedFactura(null);
          } else {
            setSelectedFactura({ ...selectedFactura, articole: newArticole });
          }
        }

        setFacturi((prev) => {
          const updated = prev.map((f) => {
            if (f.id !== targetFacturaId) return f;
            const newArticole = (f.articole || []).map((a: any) =>
              a.id === itemId ? { ...a, stare: 'ELIMINAT' } : a
            );
            const hasRemaining = newArticole.some((a: any) => a.stare === 'NEPROCESAT');
            const hasImportat = newArticole.some((a: any) => a.stare === 'IMPORTAT');
            return {
              ...f,
              stare: hasRemaining ? (hasImportat ? 'IMPORTAT_PARȚIAL' : 'NEPROCESAT') : (hasImportat ? 'IMPORTAT_TOTAL' : 'ELIMINAT'),
              articole: newArticole,
            };
          });
          efacturaCache.facturi = updated;
          return updated;
        });

        fetchData(true);
      } else {
        const errMsg = await extractApiErrorMessage(res, 'Eroare la eliminarea liniei.');
        showToast(errMsg, 'error', 5000);
      }
    } catch (e) {
      showToast('Eroare la eliminarea liniei.', 'error', 4000);
    }
  };

  // EXECUTE FULL INVOICE DISCARD (EXCLUDERE TOATĂ FACTURA / SERVICII RAPID)
  const handleEliminaToataFactura = async (facturaId: string, numar: string, furnizor: string, totalLinii: number) => {
    const confirmed = await showConfirm(
      'Exclude Toată Factura (Servicii / Regie)',
      `Sigur doriți să excludeți factura "${numar} - ${furnizor}" (${totalLinii} linii)?\n\nToate articolele vor fi marcate ca Exclus / Servicii și nu vor fi introduse în stoc.`,
      'Da, exclude toată factura',
      'Anulează'
    );
    if (!confirmed) return;

    try {
      const res = await authFetch(`${API_BASE_URL}/efactura/facturi/${facturaId}/elimina-tot`, {
        method: 'POST',
      });

      if (res.ok) {
        const data = await res.json();
        showToast(data.mesaj || `Factura ${numar} a fost exclusă complet.`, 'success');

        if (selectedFactura?.id === facturaId) {
          setSelectedFactura(null);
        }

        // ACTUALIZARE OPTIMISTĂ INSTANTANEE (0 ms) - factura dispare imediat din tabel
        setFacturi((prev) => {
          const updated = prev.map((f) => {
            if (f.id !== facturaId) return f;
            return {
              ...f,
              stare: 'ELIMINAT',
              articole: (f.articole || []).map((a: any) => ({ ...a, stare: 'ELIMINAT' })),
            };
          });
          efacturaCache.facturi = updated;
          return updated;
        });

        // Găsim CUI-ul furnizorului pentru opțiunea de excludere automată permanentă
        const fact = facturi.find((f) => f.id === facturaId);
        const cifVanzator = fact?.cifVanzator || '';
        const cleanCif = cifVanzator.replace(/[^0-9]/g, '');
        const dejaExclus = cleanCif && furnizoriExclusiList.some((fe) => fe.cif === cleanCif && fe.activ);

        if (cleanCif && !dejaExclus) {
          const autoExclusConfirm = await showConfirm(
            'Excludere Automată pe Viitor?',
            `Doriți să adăugați furnizorul "${furnizor}" (CUI: ${cleanCif}) în lista de EXCLUDERE AUTOMATĂ?\n\nToate facturile viitoare (apă, telefonie, protocol, chirii etc.) vor fi direcționate automat în secțiunea Excluse!`,
            'Da, exclude automat pe viitor',
            'Nu, doar această factură'
          );

          if (autoExclusConfirm) {
            const resExclus = await authFetch(`${API_BASE_URL}/efactura/furnizori-exclusi`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                cif: cleanCif,
                nume: furnizor,
                motiv: 'Servicii / Utilități',
                aplicaRetroactiv: true,
              }),
            });
            if (!resExclus.ok) {
              const errExMsg = await extractApiErrorMessage(resExclus, 'Nu s-a putut adăuga regula de excludere automată.');
              showToast(errExMsg, 'error', 5000);
            }
            fetchFurnizoriExclusi();
          }
        }

        fetchData(true);
      } else {
        const errMsg = await extractApiErrorMessage(res, 'Eroare la excluderea facturii.');
        showToast(errMsg, 'error', 5000);
      }
    } catch (e) {
      showToast('Eroare la procesarea excluderii facturii.', 'error', 4000);
    }
  };

    // SORT HANDLER (Toggle ASC/DESC or switch sort column)
  const handleSort = (key: 'furnizor' | 'numarFactura' | 'dataFactura' | 'valoareTotala') => {
    if (sortKey === key) {
      setSortDirection((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      // Pentru dată și valoare inițial descrescător (cel mai recent / cel mai mare primul), pentru text alfabetic A-Z
      setSortDirection(key === 'dataFactura' || key === 'valoareTotala' ? 'desc' : 'asc');
    }
  };

  // AVAILABLE INVOICE MONTHS FOR QUICK FILTERING
  const luniDisponibile = useMemo(() => {
    const map: Record<string, number> = {};
    for (const f of facturi) {
      if (f.dataFactura) {
        const key = new Date(f.dataFactura).toISOString().slice(0, 7);
        map[key] = (map[key] || 0) + 1;
      }
    }
    return Object.entries(map).sort((a, b) => b[0].localeCompare(a[0]));
  }, [facturi]);

  // DETERMINARE STARE REALĂ FACTURĂ (BAZAT PE ARTICOLE - SINCRONIZARE INSTANTANEE)
  const getStareFactura = (f: any): 'NEPROCESAT' | 'IMPORTAT_PARȚIAL' | 'IMPORTAT_TOTAL' | 'ELIMINAT' => {
    if (!f) return 'NEPROCESAT';
    const articole = f.articole || [];
    const total = articole.length;
    if (total === 0) return (f.stare as any) || 'ELIMINAT';
    const neproc = articole.filter((a: any) => a.stare === 'NEPROCESAT').length;
    const imp = articole.filter((a: any) => a.stare === 'IMPORTAT').length;
    const elm = articole.filter((a: any) => a.stare === 'ELIMINAT').length;

    if (neproc === 0) {
      return imp > 0 ? 'IMPORTAT_TOTAL' : 'ELIMINAT';
    }
    if (imp > 0 || elm > 0) {
      return 'IMPORTAT_PARȚIAL';
    }
    return 'NEPROCESAT';
  };

  // FILTERED & SORTED INVOICES
  const facturiFiltrate = facturi
    .filter((f) => {
      const matchesSearch =
        f.numeVanzator?.toLowerCase().includes(searchQuery.toLowerCase()) ||
        f.cifVanzator?.toLowerCase().includes(searchQuery.toLowerCase()) ||
        f.numarFactura?.toLowerCase().includes(searchQuery.toLowerCase());

      if (!matchesSearch) return false;

      // Filtru după lună (ex: "2026-08", "2026-09")
      if (lunaFilter !== 'TOATE') {
        const lunaFactura = f.dataFactura ? new Date(f.dataFactura).toISOString().slice(0, 7) : '';
        if (lunaFactura !== lunaFilter) return false;
      }

      const st = getStareFactura(f);
      if (stareFilter === 'TOATE') return true;
      if (stareFilter === 'NEPROCESAT') {
        return st === 'NEPROCESAT' || st === 'IMPORTAT_PARȚIAL';
      }
      if (stareFilter === 'IMPORTAT_TOTAL') {
        return st === 'IMPORTAT_TOTAL';
      }
      if (stareFilter === 'ELIMINAT') {
        return st === 'ELIMINAT';
      }
      return st === stareFilter;
    })
    .sort((a, b) => {
      let comparison = 0;
      if (sortKey === 'furnizor') {
        comparison = (a.numeVanzator || '').localeCompare(b.numeVanzator || '', 'ro');
      } else if (sortKey === 'numarFactura') {
        comparison = (a.numarFactura || '').localeCompare(b.numarFactura || '', 'ro', { numeric: true });
      } else if (sortKey === 'dataFactura') {
        const tA = new Date(a.dataFactura).getTime();
        const tB = new Date(b.dataFactura).getTime();
        if (tA !== tB) {
          comparison = tA - tB;
        } else {
          const mA = new Date(a.dataMesaj || a.createdAt).getTime();
          const mB = new Date(b.dataMesaj || b.createdAt).getTime();
          comparison = mA - mB;
        }
      } else if (sortKey === 'valoareTotala') {
        comparison = (a.valoareTotala || 0) - (b.valoareTotala || 0);
      }
      return sortDirection === 'asc' ? comparison : -comparison;
    });

  // RESET PAGINARE LA FILTRARE SAU SORTARE
  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, stareFilter, lunaFilter, sortKey, sortDirection]);

  const totalPages = Math.ceil(facturiFiltrate.length / pageSize) || 1;
  const paginatedFacturi = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return facturiFiltrate.slice(start, start + pageSize);
  }, [facturiFiltrate, currentPage, pageSize]);

  // MULTI-SELECTION HELPERS FOR INVOICES
  const eligibleFacturi = facturiFiltrate.filter((f) => {
    const s = getStareFactura(f);
    return s !== 'IMPORTAT_TOTAL' && s !== 'ELIMINAT';
  });

  const toggleSelectFactura = (id: string) => {
    setSelectedFacturaIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const toggleSelectAllFacturi = () => {
    if (selectedFacturaIds.length === eligibleFacturi.length && eligibleFacturi.length > 0) {
      setSelectedFacturaIds([]);
    } else {
      setSelectedFacturaIds(eligibleFacturi.map((f) => f.id));
    }
  };

  // BULK EXCLUDE INVOICES
  const handleBulkEliminaFacturi = async () => {
    if (selectedFacturaIds.length === 0) return;

    const count = selectedFacturaIds.length;
    const confirmed = await showConfirm(
      'Exclude Facturile Selectate (Excludere în Masă)',
      `Sigur doriți să excludeți cele ${count} facturi selectate?\n\nToate articolele acestor facturi vor fi marcate ca Servicii / Cheltuieli operaționale și nu vor fi introduse în stoc.`,
      `Da, exclude ${count} facturi`,
      'Anulează'
    );
    if (!confirmed) return;

    try {
      const idsSet = new Set(selectedFacturaIds);
      const res = await authFetch(`${API_BASE_URL}/efactura/facturi/bulk-elimina`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ facturaIds: selectedFacturaIds }),
      });

      if (res.ok) {
        const data = await res.json();
        showToast(data.mesaj || `${count} facturi au fost excluse.`, 'success');
        setSelectedFacturaIds([]);

        // ACTUALIZARE OPTIMISTĂ INSTANTANEE (0 ms)
        setFacturi((prev) => {
          const updated = prev.map((f) => {
            if (!idsSet.has(f.id)) return f;
            return {
              ...f,
              stare: 'ELIMINAT',
              articole: (f.articole || []).map((a: any) => ({ ...a, stare: 'ELIMINAT' })),
            };
          });
          efacturaCache.facturi = updated;
          return updated;
        });

        fetchData(true);
      } else {
        const errMsg = await extractApiErrorMessage(res, 'Eroare la excluderea în masă a facturilor.');
        showToast(errMsg, 'error', 5000);
      }
    } catch (e) {
      showToast('Eroare la procesarea excluderii în masă.', 'error', 4000);
    }
  };

  // MULTI-SELECTION HELPERS FOR MODAL ITEMS
  const eligibleItems = (selectedFactura?.articole || []).filter(
    (a: any) => a.stare === 'NEPROCESAT'
  );

  const toggleSelectItem = (id: string) => {
    setSelectedItemIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const toggleSelectAllItems = () => {
    if (selectedItemIds.length === eligibleItems.length && eligibleItems.length > 0) {
      setSelectedItemIds([]);
    } else {
      setSelectedItemIds(eligibleItems.map((a: any) => a.id));
    }
  };

  // BULK EXCLUDE ITEMS IN MODAL
  const handleBulkEliminaItems = async () => {
    if (selectedItemIds.length === 0) return;

    const count = selectedItemIds.length;
    const confirmed = await showConfirm(
      'Exclude Liniile Selectate (Excludere în Masă)',
      `Sigur doriți să excludeți cele ${count} linii selectate?\n\nAcestea vor fi marcate ca Servicii / Cheltuieli operaționale și nu vor fi adăugate în stoc.`,
      `Da, exclude ${count} linii`,
      'Anulează'
    );
    if (!confirmed) return;

    try {
      const idsSet = new Set(selectedItemIds);
      const res = await authFetch(`${API_BASE_URL}/efactura/items/bulk-elimina`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ itemIds: selectedItemIds }),
      });

      if (res.ok) {
        const data = await res.json();
        showToast(data.mesaj || `${count} linii au fost excluse.`, 'success');
        setSelectedItemIds([]);

        // ACTUALIZARE OPTIMISTĂ INSTANTANEE (0 ms)
        if (selectedFactura) {
          const newArticole = (selectedFactura.articole || []).map((a: any) =>
            idsSet.has(a.id) ? { ...a, stare: 'ELIMINAT' } : a
          );
          const hasRemaining = newArticole.some((a: any) => a.stare === 'NEPROCESAT');
          if (!hasRemaining) {
            setSelectedFactura(null);
          } else {
            setSelectedFactura({ ...selectedFactura, articole: newArticole });
          }
        }

        setFacturi((prev) => {
          const updated = prev.map((f) => {
            if (f.id !== selectedFactura?.id) return f;
            const newArticole = (f.articole || []).map((a: any) =>
              idsSet.has(a.id) ? { ...a, stare: 'ELIMINAT' } : a
            );
            const hasRemaining = newArticole.some((a: any) => a.stare === 'NEPROCESAT');
            const hasImportat = newArticole.some((a: any) => a.stare === 'IMPORTAT');
            return {
              ...f,
              stare: hasRemaining ? (hasImportat ? 'IMPORTAT_PARȚIAL' : 'NEPROCESAT') : (hasImportat ? 'IMPORTAT_TOTAL' : 'ELIMINAT'),
              articole: newArticole,
            };
          });
          efacturaCache.facturi = updated;
          return updated;
        });

        fetchData(true);
      } else {
        const errMsg = await extractApiErrorMessage(res, 'Eroare la excluderea în masă a liniilor.');
        showToast(errMsg, 'error', 5000);
      }
    } catch (e) {
      showToast('Eroare la procesarea excluderii liniilor.', 'error', 4000);
    }
  };

    const totalFacturiValoare = facturi.reduce((acc, f) => acc + (f.valoareTotala || 0), 0);
  const facturiNeprocesateCount = facturi.filter((f) => {
    const s = getStareFactura(f);
    return s === 'NEPROCESAT' || s === 'IMPORTAT_PARȚIAL';
  }).length;

  const facturiImportateCount = facturi.filter((f) => {
    return getStareFactura(f) === 'IMPORTAT_TOTAL';
  }).length;

  const facturiExcluseCount = facturi.filter((f) => {
    return getStareFactura(f) === 'ELIMINAT';
  }).length;

  if (authUser?.rol === 'VIEWER') {
    return (
      <div className="pleasant-card p-12 rounded-2xl text-center space-y-4 max-w-xl mx-auto my-12 border border-roseash-300">
        <div className="w-16 h-16 rounded-2xl bg-roseash-100 border border-roseash-300 text-terracotta-600 flex items-center justify-center mx-auto shadow-sm">
          <ShieldAlert className="w-8 h-8" />
        </div>
        <h2 className="text-lg font-black text-sapphire-900">Acces Restricționat la Facturi Fiscale</h2>
        <p className="text-xs text-sage-700 leading-relaxed font-medium">
          Datele financiare și facturile ANAF sunt confidențiale și pot fi accesate exclusiv de către Administratori și Operatori autorizați.
        </p>
        <div className="pt-2">
          <Link href="/fisa-tehnica" className="px-5 py-2.5 rounded-xl bg-sapphire-600 hover:bg-sapphire-700 text-white font-bold text-xs shadow-md transition inline-block">
            Deschide Fișă Tehnică &amp; Flotă
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {activeTab === 'efactura' && (
        <>
          {/* ANTET PAGINĂ ANAF E-FACTURA */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <h1 className="text-2xl font-bold text-sapphire-900 tracking-tight flex items-center space-x-2">
                <FileText className="w-6 h-6 text-sapphire-500" />
                <span>FleetCMD • Enterprise FMS &amp; CMMS Platform</span>
              </h1>
        </div>

        <div className="flex items-center space-x-2 flex-wrap">
          <label className="flex items-center space-x-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-md shadow-emerald-600/20 transition cursor-pointer">
            <Download className="w-4 h-4 rotate-180" />
            <span>{uploadingFiles ? 'Se procesează fișierele...' : ' Încarcă XML / ZIP din SPV'}</span>
            <input
              type="file"
              multiple
              accept=".xml,.zip"
              onChange={handleFileUpload}
              className="hidden"
              disabled={uploadingFiles}
            />
          </label>

          <button
            onClick={() => { setShowFurnizoriExclusiModal(true); fetchFurnizoriExclusi(); }}
            className="flex items-center space-x-2 px-3.5 py-2.5 rounded-xl bg-white hover:bg-roseash-100 border border-terracotta-300 text-xs font-bold text-terracotta-700 shadow-xs transition cursor-pointer"
            title="Gestiune reguli de excludere automată pentru furnizori de utilități, telecom, protocol etc."
          >
            <ShieldAlert className="w-4 h-4 text-terracotta-600" />
            <span>Filtru Excludere Automată</span>
            {furnizoriExclusiList.filter((f) => f.activ).length > 0 && (
              <span className="px-1.5 py-0.5 text-[10px] font-mono bg-terracotta-100 text-terracotta-800 rounded-full font-extrabold border border-terracotta-200">
                {furnizoriExclusiList.filter((f) => f.activ).length}
              </span>
            )}
          </button>

          <button
            onClick={() => fetchData()}
            className="flex items-center space-x-2 px-3.5 py-2.5 rounded-xl bg-white hover:bg-morning-100 border border-morning-200 text-xs font-bold text-sapphire-900 shadow-xs transition"
          >
            <RefreshCw className={`w-4 h-4 text-sapphire-500 ${loading ? 'animate-spin' : ''}`} />
            <span>Reîmprospătează Listă</span>
          </button>
        </div>
      </div>

      {/* DIAGNOSTIC ERROR / SUCCESS BANNER FOR ANAF URL PARAMS */}
      {urlDiagnostic && (
        <div className={`p-5 rounded-2xl border-2 shadow-md space-y-3 transition-all ${
          urlDiagnostic.type === 'error'
            ? 'bg-rose-50 border-rose-300 text-rose-950'
            : 'bg-emerald-50 border-emerald-300 text-emerald-950'
        }`}>
          <div className="flex items-center justify-between">
            <div className="flex items-center space-x-3">
              <AlertTriangle className={`w-6 h-6 ${urlDiagnostic.type === 'error' ? 'text-rose-600' : 'text-emerald-600'}`} />
              <h3 className="font-extrabold text-sm">{urlDiagnostic.title}</h3>
            </div>
            <button
              onClick={() => setUrlDiagnostic(null)}
              className="text-xs px-2.5 py-1 rounded-lg bg-black/5 hover:bg-black/10 font-bold"
            >
              Închide
            </button>
          </div>

          <div className="p-3 bg-white/80 rounded-xl border text-xs space-y-1 font-mono">
            {urlDiagnostic.code && <p><strong>Cod Eroare Brut (raw):</strong> {urlDiagnostic.code}</p>}
            {urlDiagnostic.description && <p><strong>Descriere ANAF:</strong> {urlDiagnostic.description}</p>}
            <p className="font-sans font-medium pt-1 text-slate-800"><strong> Cauză Diagnosticată:</strong> {urlDiagnostic.details}</p>
          </div>

          <div className="flex items-center justify-between pt-1 text-xs">
            <p className="font-bold flex items-center space-x-1 text-slate-900">
              <span>Soluție Recomandată:</span>
              <span className="font-normal">{urlDiagnostic.actionHint}</span>
            </p>

            <Link
              href="/setari?tab=efactura"
              className={`px-4 py-2 rounded-xl font-bold text-xs shadow-xs text-white flex items-center space-x-1.5 ${
                urlDiagnostic.type === 'error' ? 'bg-rose-600 hover:bg-rose-700' : 'bg-emerald-600 hover:bg-emerald-700'
              }`}
            >
              <Settings className="w-3.5 h-3.5" />
              <span>Deschide Setări Sistem (ANAF OAuth2)</span>
            </Link>
          </div>
        </div>
      )}

      {/* STATISTICI & BARĂ SINCRONIZARE HIBRIDĂ (FORCE SYNC) */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <div className="pleasant-card p-4 rounded-2xl border border-morning-200 flex items-center justify-between">
          <div>
            <p className="text-[10px] uppercase font-extrabold text-sage-700 tracking-wider">Total Facturi Primite</p>
            <p className="text-2xl font-extrabold text-sapphire-900 font-mono mt-0.5">{facturi.length}</p>
            <p className="text-[10px] text-sage-500 font-medium font-mono">Valoare: {totalFacturiValoare.toLocaleString('ro-RO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} RON</p>
          </div>
          <FileText className="w-8 h-8 text-sapphire-500" />
        </div>

        <div className="pleasant-card p-4 rounded-2xl border border-morning-200 flex items-center justify-between">
          <div>
            <p className="text-[10px] uppercase font-extrabold text-amber-700 tracking-wider">Facturi Neprocesate</p>
            <p className="text-2xl font-extrabold text-amber-900 font-mono mt-0.5">{facturiNeprocesateCount}</p>
            <p className="text-[10px] text-amber-700 font-medium">Așteaptă receptare/import în stoc</p>
          </div>
          <AlertTriangle className="w-8 h-8 text-amber-500" />
        </div>

        {/* ENHANCED LIVE CRON & SYNC STATUS CARD */}
        <div className={`p-4 rounded-2xl border transition-all duration-300 flex items-center justify-between ${
          syncing || syncStatusData?.inProgress
            ? 'bg-gradient-to-br from-sapphire-500/10 via-sapphire-500/5 to-cyan-500/10 border-sapphire-300 shadow-md shadow-sapphire-500/10'
            : config?.stareCronAuto
            ? 'bg-gradient-to-br from-emerald-500/10 via-emerald-500/5 to-teal-500/10 border-emerald-300/80 shadow-sm'
            : 'pleasant-card border-morning-200'
        }`}>
          <div className="space-y-1.5">
            <p className="text-[10px] uppercase font-extrabold text-sage-700 tracking-wider flex items-center space-x-1.5">
              <span>Stare Cron Job Orar</span>
              {config?.stareCronAuto && (
                <span className="px-1.5 py-0.5 rounded-md bg-emerald-100 text-emerald-800 text-[9px] font-black uppercase">
                  24/7 Activ
                </span>
              )}
            </p>

            {/* BADGE PRINCIPAL ACTIV */}
            <div className="flex items-center space-x-2">
              {syncing || syncStatusData?.inProgress ? (
                <div className="inline-flex items-center space-x-2 px-2.5 py-1 rounded-full bg-sapphire-100 border border-sapphire-300 text-sapphire-800">
                  <RefreshCw className="w-3 h-3 animate-spin text-sapphire-600" />
                  <span className="text-xs font-black tracking-wide uppercase text-sapphire-900">
                    Sincronizare în curs...
                  </span>
                </div>
              ) : config?.stareCronAuto ? (
                <div className="inline-flex items-center space-x-2 px-2.5 py-1 rounded-full bg-emerald-100/90 border border-emerald-300 text-emerald-900 shadow-xs">
                  <span className="relative flex h-2.5 w-2.5">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-500 opacity-75" />
                    <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-600" />
                  </span>
                  <span className="text-xs font-black tracking-wide text-emerald-900">
                    ACTIV (Sincronizare Automată)
                  </span>
                </div>
              ) : (
                <div className="inline-flex items-center space-x-2 px-2.5 py-1 rounded-full bg-slate-100 border border-slate-300 text-slate-700">
                  <span className="w-2.5 h-2.5 rounded-full bg-slate-400" />
                  <span className="text-xs font-bold text-slate-700">DEZACTIVAT</span>
                </div>
              )}
            </div>

            <p className="text-[10px] text-sage-600 font-mono font-medium flex items-center space-x-1 pt-0.5">
              <span className="text-slate-500 font-sans">Ultimul sync:</span>
              <strong className="text-sapphire-900">
                {config?.ultimulSyncSucces
                  ? new Date(config.ultimulSyncSucces).toLocaleString('ro-RO', {
                      day: '2-digit',
                      month: '2-digit',
                      year: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                    })
                  : 'Fără sync înregistrat'}
              </strong>
            </p>
          </div>

          <div className={`w-11 h-11 rounded-2xl flex items-center justify-center transition-all ${
            syncing || syncStatusData?.inProgress
              ? 'bg-sapphire-100 text-sapphire-600 ring-4 ring-sapphire-50'
              : config?.stareCronAuto
              ? 'bg-emerald-100 text-emerald-600 ring-4 ring-emerald-50'
              : 'bg-morning-100 text-sage-400'
          }`}>
            <Clock className={`w-6 h-6 ${syncing ? 'animate-spin' : ''}`} />
          </div>
        </div>

        {/* FORCE SYNC BOX */}
        <div className="p-4 rounded-2xl bg-sapphire-50 border border-sapphire-200 flex flex-col justify-between space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-extrabold text-sapphire-900 flex items-center space-x-1">
              <Zap className="w-4 h-4 text-sapphire-500" />
              <span>Sincronizare Manuală (Force Sync)</span>
            </span>
          </div>

          <div className="flex items-center space-x-2">
            <select
              value={selectedZile}
              onChange={(e) => setSelectedZile(Number(e.target.value))}
              className="bg-white border border-sapphire-200 rounded-xl px-2.5 py-1.5 text-xs font-bold text-sapphire-900"
            >
              <option value={60}>Ultimele 60 Zile (Complet ANAF)</option>
              <option value={30}>Ultimele 30 Zile</option>
              <option value={15}>Ultimele 15 Zile</option>
            </select>

            <button
              onClick={() => handleForceSync()}
              disabled={syncing}
              className="flex-1 flex items-center justify-center space-x-1.5 px-3 py-1.5 rounded-xl bg-sapphire-500 hover:bg-sapphire-600 text-white font-bold text-xs shadow-sm transition disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
              <span>{syncing ? 'Se descarcă...' : 'Sync Acum'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* LIVE PROGRESS BANNER PENTRU SINCRONIZARE ANAF */}
      {(syncing || syncStatusData?.inProgress) && (
        <div className="p-4 rounded-2xl bg-sapphire-500 text-white shadow-md flex items-center justify-between animate-pulse">
          <div className="flex items-center space-x-3">
            <RefreshCw className="w-5 h-5 animate-spin text-white" />
            <div>
              <p className="text-xs font-black tracking-wide uppercase">Sincronizare ANAF SPV în desfășurare în fundal...</p>
              <p className="text-xs text-sapphire-100 font-medium">
                {syncStatusData?.totalMessages
                  ? `Progres: ${syncStatusData.processed} / ${syncStatusData.totalMessages} mesaje verificate • ${syncStatusData.downloaded} facturi noi descărcate • ${syncStatusData.duplicates} duplicate omise`
                  : `Se interoghează serverele ANAF pentru ultimele ${selectedZile} zile...`}
              </p>
            </div>
          </div>
          <span className="text-[10px] bg-white/20 px-3 py-1 rounded-full font-bold uppercase tracking-wider">
            Non-blocant • 0-24h Cloud
          </span>
        </div>
      )}

      {/* ERROR BANNER DACĂ A APĂRUT O EROARE LA SINCRONIZARE */}
      {syncStatusData?.errorMessage && !syncing && !syncStatusData?.inProgress && (
        <div className="p-4 rounded-2xl bg-red-50 border border-red-200 text-red-800 shadow-sm flex items-center justify-between">
          <div className="flex items-center space-x-3">
            <AlertTriangle className="w-5 h-5 text-red-600 shrink-0" />
            <div>
              <p className="text-xs font-bold uppercase tracking-wide text-red-900">Atenție: Ultima sincronizare ANAF a întâmpinat o eroare</p>
              <p className="text-xs text-red-700 font-medium">{syncStatusData.errorMessage}</p>
            </div>
          </div>
          <button
            onClick={() => handleForceSync(60)}
            className="px-3 py-1.5 bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-bold transition flex items-center space-x-1 shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Reîncearcă Sync (60 Zile)</span>
          </button>
        </div>
      )}

      {/* FILTRARE & CĂUTARE FACTURI */}
      <div className="pleasant-card p-4 rounded-2xl space-y-3">
        {/* BARA FILTRU LUNĂ (AUGUST / SEPTEMBRIE) */}
        {luniDisponibile.length > 0 && (
          <div className="flex items-center space-x-1.5 bg-morning-100 p-1.5 rounded-xl overflow-x-auto">
            <span className="text-[11px] font-extrabold text-sage-700 px-2 flex items-center space-x-1 shrink-0">
              <Calendar className="w-3.5 h-3.5 text-sapphire-600" />
              <span>Filtru Lună:</span>
            </span>
            <button
              onClick={() => setLunaFilter('TOATE')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition whitespace-nowrap ${lunaFilter === 'TOATE' ? 'bg-sapphire-600 text-white shadow-xs' : 'text-slate-700 hover:bg-morning-200'}`}
            >
              Toate Lunile ({facturi.length})
            </button>
            {luniDisponibile.map(([lunaKey, count]) => {
              const [an, luna] = lunaKey.split('-');
              const numeLuna = luna === '08' ? 'August' : luna === '09' ? 'Septembrie' : luna === '10' ? 'Octombrie' : luna === '07' ? 'Iulie' : `Luna ${luna}`;
              return (
                <button
                  key={lunaKey}
                  onClick={() => setLunaFilter(lunaKey)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition whitespace-nowrap ${lunaFilter === lunaKey ? 'bg-sapphire-600 text-white shadow-xs' : 'text-slate-700 hover:bg-morning-200'}`}
                >
                  {numeLuna} {an} ({count})
                </button>
              );
            })}
          </div>
        )}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-sage-400 absolute left-3 top-3" />
            <input
              type="text"
              placeholder="Caută factură după furnizor, CUI sau număr factură..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full bg-morning-100 border border-morning-200 rounded-xl pl-9 pr-8 py-2 text-xs font-bold text-sapphire-900 focus:outline-none focus:ring-2 focus:ring-sapphire-500/20"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-2.5 text-sage-400 hover:text-slate-700 bg-morning-200 hover:bg-morning-300 rounded-full w-5 h-5 flex items-center justify-center text-xs transition"
                title="Șterge căutarea (Arată toate)"
              >
                
              </button>
            )}
          </div>

          <div className="flex items-center space-x-1.5 bg-morning-100 p-1 rounded-xl overflow-x-auto">
            <button
              onClick={() => setStareFilter('NEPROCESAT')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition ${stareFilter === 'NEPROCESAT' ? 'bg-amber-500 text-white shadow-sm' : 'text-amber-700 hover:bg-amber-100'}`}
            >
              Neprocesate ({facturiNeprocesateCount})
            </button>
            <button
              onClick={() => setStareFilter('TOATE')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition ${stareFilter === 'TOATE' ? 'bg-sapphire-500 text-white shadow-sm' : 'text-sage-700 hover:bg-morning-200'}`}
            >
              Toate ({facturi.length})
            </button>
            <button
              onClick={() => setStareFilter('IMPORTAT_TOTAL')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition ${stareFilter === 'IMPORTAT_TOTAL' ? 'bg-emerald-600 text-white shadow-sm' : 'text-emerald-700 hover:bg-emerald-100'}`}
            >
              Importate în Stoc ({facturiImportateCount})
            </button>
            <button
              onClick={() => setStareFilter('ELIMINAT')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition ${stareFilter === 'ELIMINAT' ? 'bg-slate-600 text-white shadow-sm' : 'text-slate-700 hover:bg-morning-200'}`}
            >
              Excluse / Servicii ({facturiExcluseCount})
            </button>
          </div>
        </div>

        {/* BARA DE ACȚIUNI ÎN MASĂ (BULK ACTIONS PENTRU FACTURI SELECTATE) */}
        {selectedFacturaIds.length > 0 && (
          <div className="flex items-center justify-between p-3.5 bg-amber-500/10 border border-amber-500/30 rounded-2xl animate-fade-in shadow-xs">
            <div className="flex items-center space-x-2.5">
              <span className="px-3 py-1 rounded-xl bg-amber-500 text-white font-black text-xs shadow-xs">
                {selectedFacturaIds.length} facturi selectate
              </span>
              <span className="text-xs text-amber-950 font-bold hidden sm:inline">Gata pentru excludere / marcare ca servicii în masă</span>
            </div>
            <div className="flex items-center space-x-2">
              <button
                type="button"
                onClick={handleBulkEliminaFacturi}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs flex items-center space-x-1.5 shadow-sm transition cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
                <span>Exclude Facturile Selectate ({selectedFacturaIds.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setSelectedFacturaIds([])}
                className="px-3 py-2 rounded-xl bg-white hover:bg-morning-100 text-slate-700 font-bold text-xs border border-morning-200 transition"
              >
                Anulează
              </button>
            </div>
          </div>
        )}

        {/* TABEL FACTURI PRIMITE */}
        <div className="bg-white rounded-2xl border border-morning-200 overflow-x-auto shadow-xs">
          <table className="w-full text-left border-collapse text-xs min-w-[1000px]">
            <thead>
              <tr className="bg-morning-100 border-b border-morning-200 text-sage-700 font-extrabold uppercase tracking-wider text-[11px] select-none">
                <th className="p-3 w-10 text-center">
                  <input
                    type="checkbox"
                    checked={eligibleFacturi.length > 0 && selectedFacturaIds.length === eligibleFacturi.length}
                    onChange={toggleSelectAllFacturi}
                    className="w-4 h-4 rounded border-morning-300 text-amber-600 focus:ring-amber-500 cursor-pointer accent-amber-600"
                    title="Selectează / Deselectează toate facturile neprocesate"
                  />
                </th>
                <th
                  className="p-3 cursor-pointer hover:bg-morning-200/80 transition"
                  onClick={() => handleSort('furnizor')}
                  title="Sortează alfabetic după Furnizor (A-Z / Z-A)"
                >
                  <div className="flex items-center space-x-1.5">
                    <span>Furnizor & CUI</span>
                    {sortKey === 'furnizor' ? (
                      sortDirection === 'asc' ? <ArrowUp className="w-3.5 h-3.5 text-sapphire-600 font-bold" /> : <ArrowDown className="w-3.5 h-3.5 text-sapphire-600 font-bold" />
                    ) : (
                      <ArrowUpDown className="w-3.5 h-3.5 text-sage-400 opacity-60" />
                    )}
                  </div>
                </th>
                <th
                  className="p-3 cursor-pointer hover:bg-morning-200/80 transition"
                  onClick={() => handleSort('numarFactura')}
                  title="Sortează după Număr Factură"
                >
                  <div className="flex items-center space-x-1.5">
                    <span>Număr Factură</span>
                    {sortKey === 'numarFactura' ? (
                      sortDirection === 'asc' ? <ArrowUp className="w-3.5 h-3.5 text-sapphire-600 font-bold" /> : <ArrowDown className="w-3.5 h-3.5 text-sapphire-600 font-bold" />
                    ) : (
                      <ArrowUpDown className="w-3.5 h-3.5 text-sage-400 opacity-60" />
                    )}
                  </div>
                </th>
                <th
                  className="p-3 cursor-pointer hover:bg-morning-200/80 transition"
                  onClick={() => handleSort('dataFactura')}
                  title="Sortează după Data Emiterii (Cele mai recente / vechi)"
                >
                  <div className="flex items-center space-x-1.5">
                    <span>Data Emiterii</span>
                    {sortKey === 'dataFactura' ? (
                      sortDirection === 'asc' ? <ArrowUp className="w-3.5 h-3.5 text-sapphire-600 font-bold" /> : <ArrowDown className="w-3.5 h-3.5 text-sapphire-600 font-bold" />
                    ) : (
                      <ArrowUpDown className="w-3.5 h-3.5 text-sage-400 opacity-60" />
                    )}
                  </div>
                </th>
                <th
                  className="p-3 cursor-pointer hover:bg-morning-200/80 transition"
                  onClick={() => handleSort('valoareTotala')}
                  title="Sortează după Valoare Totală"
                >
                  <div className="flex items-center space-x-1.5">
                    <span>Valoare Totală</span>
                    {sortKey === 'valoareTotala' ? (
                      sortDirection === 'asc' ? <ArrowUp className="w-3.5 h-3.5 text-sapphire-600 font-bold" /> : <ArrowDown className="w-3.5 h-3.5 text-sapphire-600 font-bold" />
                    ) : (
                      <ArrowUpDown className="w-3.5 h-3.5 text-sage-400 opacity-60" />
                    )}
                  </div>
                </th>
                <th className="p-3">Stare Procesare</th>
                <th className="p-3 text-right">Acțiuni</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-morning-200 font-medium text-slate-700">
              {facturiFiltrate.length > 0 ? (
                paginatedFacturi.map((f, index) => (
                  <tr
                    key={f.id}
                    className={`${index % 2 === 1 ? 'bg-slate-50/90 dark:bg-[#142232]' : 'bg-white dark:bg-[#111D28]'} hover:bg-sapphire-50/80 dark:hover:bg-[#1A2D40] transition ${selectedFacturaIds.includes(f.id) ? '!bg-amber-50/80 dark:!bg-amber-950/40' : ''}`}
                  >
                    <td className="p-3 text-center">
                      {getStareFactura(f) !== 'IMPORTAT_TOTAL' && getStareFactura(f) !== 'ELIMINAT' ? (
                        <input
                          type="checkbox"
                          checked={selectedFacturaIds.includes(f.id)}
                          onChange={() => toggleSelectFactura(f.id)}
                          className="w-4 h-4 rounded border-morning-300 text-amber-600 focus:ring-amber-500 cursor-pointer accent-amber-600"
                        />
                      ) : (
                        <span className="text-slate-300">-</span>
                      )}
                    </td>
                    <td className="p-3 font-extrabold text-sapphire-900">
                      <div>{f.numeVanzator}</div>
                      <div className="text-[10px] text-sage-500 font-mono">CUI: {f.cifVanzator}</div>
                    </td>
                    <td className="p-3 font-mono font-bold text-sapphire-700">{f.numarFactura}</td>
                    <td className="p-3 font-mono">
                      <div className="font-bold text-sapphire-900">{new Date(f.dataFactura).toLocaleDateString('ro-RO')}</div>
                      {f.dataMesaj && (
                        <div className="text-[10px] text-sage-500 font-sans mt-0.5" title="Data și ora recepționării în ANAF SPV">
                          SPV: {new Date(f.dataMesaj).toLocaleDateString('ro-RO', { day: '2-digit', month: '2-digit' })} {new Date(f.dataMesaj).toLocaleTimeString('ro-RO', { hour: '2-digit', minute: '2-digit' })}
                        </div>
                      )}
                    </td>
                    <td className="p-3 font-mono font-extrabold text-sapphire-900">
                      {f.valoareTotala?.toLocaleString('ro-RO')} {f.moneda}
                    </td>
                    <td className="p-3">
                      {getStareFactura(f) === 'NEPROCESAT' && (
                        <span className="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-100 text-amber-900 border border-amber-300">
                          Neprocesat ({f.articole?.filter((a: any) => a.stare === 'NEPROCESAT').length || 0} articole)
                        </span>
                      )}
                      {getStareFactura(f) === 'IMPORTAT_PARȚIAL' && (
                        <span className="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-blue-100 text-blue-900 border border-blue-300">
                          Parțial procesat ({f.articole?.filter((a: any) => a.stare === 'NEPROCESAT').length || 0} rămase)
                        </span>
                      )}
                      {getStareFactura(f) === 'IMPORTAT_TOTAL' && (
                        <span className="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-100 text-emerald-900 border border-emerald-300">
                          Importat în Stoc
                        </span>
                      )}
                      {getStareFactura(f) === 'ELIMINAT' && (
                        <span className="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-slate-100 text-slate-700 border border-slate-300">
                          Exclus / Servicii
                        </span>
                      )}
                    </td>
                    <td className="p-3 text-right">
                      <div className="flex items-center justify-end space-x-1.5">
                        <button
                          onClick={() => { setSelectedFactura(f); setSelectedItemIds([]); }}
                          className="px-3 py-1.5 rounded-lg bg-sapphire-50 hover:bg-sapphire-100 text-sapphire-700 font-bold transition border border-sapphire-200 text-xs flex items-center space-x-1.5"
                          title="Inspectează și importă/exclude articole individuale"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>Inspectează Linii Factură</span>
                        </button>

                        {getStareFactura(f) !== 'IMPORTAT_TOTAL' && getStareFactura(f) !== 'ELIMINAT' && (
                          <button
                            onClick={() => handleEliminaToataFactura(f.id, f.numarFactura, f.numeVanzator, f.articole?.length || 0)}
                            className="px-2.5 py-1.5 rounded-lg bg-morning-100 hover:bg-roseash-200 text-slate-700 hover:text-rose-700 font-bold transition border border-morning-200 hover:border-rose-200 text-xs flex items-center space-x-1"
                            title="Exclude toată factura dintr-un singur click (pentru servicii, utilități, telecom, chirii etc.)"
                          >
                            <Trash2 className="w-3.5 h-3.5 text-rose-600" />
                            <span>Exclude Factura</span>
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={7} className="p-8 text-center text-sage-500 font-bold">
                    Nicio factură e-Factura găsită pe criteriile selectate.
                  </td>
                </tr>
              )}
            </tbody>
          </table>

          {/* BARA PAGINARE OPTIMIZATĂ PENTRU PERFORMANȚĂ & VITEZĂ */}
          {totalPages > 1 && (
            <div className="flex flex-col sm:flex-row items-center justify-between gap-3 p-3.5 bg-white border-t border-morning-200 text-xs select-none">
              <div className="text-sage-600 font-medium">
                Afișate <span className="font-bold text-sapphire-900 font-mono">{(currentPage - 1) * pageSize + 1}</span> - <span className="font-bold text-sapphire-900 font-mono">{Math.min(currentPage * pageSize, facturiFiltrate.length)}</span> din <span className="font-bold text-sapphire-900 font-mono">{facturiFiltrate.length}</span> facturi
              </div>
              <div className="flex items-center space-x-2">
                <select
                  value={pageSize}
                  onChange={(e) => {
                    setPageSize(Number(e.target.value));
                    setCurrentPage(1);
                  }}
                  className="px-2.5 py-1 bg-morning-100 border border-morning-300 rounded-lg text-xs font-bold text-slate-700 cursor-pointer focus:outline-none focus:ring-1 focus:ring-sapphire-500"
                >
                  <option value={25}>25 pe pagină</option>
                  <option value={50}>50 pe pagină</option>
                  <option value={100}>100 pe pagină</option>
                  <option value={200}>200 pe pagină</option>
                </select>
                <button
                  type="button"
                  disabled={currentPage === 1}
                  onClick={() => setCurrentPage(1)}
                  className="px-2.5 py-1 rounded-lg border border-morning-300 bg-white hover:bg-morning-100 disabled:opacity-40 disabled:cursor-not-allowed font-bold transition"
                  title="Prima pagină"
                >
                  «
                </button>
                <button
                  type="button"
                  disabled={currentPage === 1}
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  className="px-3 py-1 rounded-lg border border-morning-300 bg-white hover:bg-morning-100 disabled:opacity-40 disabled:cursor-not-allowed font-bold transition"
                >
                  Anterior
                </button>
                <span className="px-2.5 font-bold text-sapphire-900">
                  Pagina <span className="font-mono text-sapphire-700">{currentPage}</span> din <span className="font-mono">{totalPages}</span>
                </span>
                <button
                  type="button"
                  disabled={currentPage >= totalPages}
                  onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                  className="px-3 py-1 rounded-lg border border-morning-300 bg-white hover:bg-morning-100 disabled:opacity-40 disabled:cursor-not-allowed font-bold transition"
                >
                  Următor
                </button>
                <button
                  type="button"
                  disabled={currentPage >= totalPages}
                  onClick={() => setCurrentPage(totalPages)}
                  className="px-2.5 py-1 rounded-lg border border-morning-300 bg-white hover:bg-morning-100 disabled:opacity-40 disabled:cursor-not-allowed font-bold transition"
                  title="Ultima pagină"
                >
                  »
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ========================================================================= */}
      {/* MODAL 1: INSPECTARE FACTURĂ & ARTICOLE (IMPORT / EXCLUDERE) */}
      {/* ========================================================================= */}
      {selectedFactura && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6">
          <div className="pleasant-card bg-white border border-morning-200 p-6 rounded-2xl w-full max-w-6xl xl:max-w-7xl space-y-4 shadow-2xl max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-morning-200 pb-3">
              <div>
                <h3 className="text-base font-extrabold text-sapphire-900 flex items-center space-x-2">
                  <FileText className="w-5 h-5 text-sapphire-500" />
                  <span>Factura {selectedFactura.numarFactura} - {selectedFactura.numeVanzator}</span>
                </h3>
                <p className="text-xs text-sage-600 font-medium">
                  CUI Furnizor: {selectedFactura.cifVanzator} | Data: {new Date(selectedFactura.dataFactura).toLocaleDateString('ro-RO')} | Total: <strong className="text-sapphire-900 font-mono">{selectedFactura.valoareTotala?.toLocaleString('ro-RO')} {selectedFactura.moneda}</strong>
                </p>
              </div>

              <div className="flex items-center space-x-2">
                <button
                  type="button"
                  onClick={() => openFacturaPdf(selectedFactura, config, authFetch)}
                  className="px-3.5 py-1.5 rounded-xl bg-sapphire-500 hover:bg-sapphire-600 text-white font-bold text-xs flex items-center space-x-1.5 shadow-sm shadow-sapphire-500/20 transition cursor-pointer"
                  title="Deschide și vizualizează factura fiscală în formatul oficial ANAF SPV / PDF printabil"
                >
                  <FileText className="w-4 h-4 text-white" />
                  <span>Deschide Factură PDF (SPV)</span>
                </button>

                <button
                  type="button"
                  onClick={async () => {
                    if (!showRawXml && selectedFactura && !selectedFactura.xmlRawContent) {
                      try {
                        const res = await authFetch(`${API_BASE_URL}/efactura/facturi/${selectedFactura.id}`);
                        if (res.ok) {
                          const full = await res.json();
                          setSelectedFactura({ ...selectedFactura, xmlRawContent: full.xmlRawContent });
                        } else if (res.status !== 401) {
                          const errMsg = await extractApiErrorMessage(res, 'Nu s-a putut încărca XML-ul facturii.');
                          showToast(errMsg, 'error', 4000);
                        }
                      } catch (e) {
                        console.error('XML fetch error:', e);
                      }
                    }
                    setShowRawXml(!showRawXml);
                  }}
                  className="px-3 py-1.5 rounded-xl bg-morning-100 hover:bg-morning-200 text-slate-700 font-bold text-xs flex items-center space-x-1 border border-morning-300 transition cursor-pointer"
                  title="Vizualizează conținutul brut UBL 2.1 XML"
                >
                  <Code className="w-4 h-4 text-slate-500" />
                  <span>{showRawXml ? 'Ascunde XML' : 'Arată XML Brut'}</span>
                </button>

                <button onClick={() => { setSelectedFactura(null); setShowRawXml(false); }} className="text-sage-500 hover:text-sapphire-900">
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* RAW UBL 2.1 XML VIEW */}
            {showRawXml && (
              <div className="p-3 bg-slate-900 text-emerald-400 font-mono text-[11px] rounded-xl overflow-x-auto max-h-60 border border-slate-800">
                <pre>{selectedFactura.xmlRawContent || 'XML indisponibil'}</pre>
              </div>
            )}

            {/* TABEL ARTICOLE DIN FACTURĂ */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-[11px] font-extrabold text-sage-700 uppercase tracking-wider block">
                  Linii Factură / Articole extrase din UBL 2.1:
                </span>
                <div className="flex items-center space-x-3">
                  {(selectedFactura.articole || []).filter((a: any) => a.stare === 'NEPROCESAT' && Math.abs(Number(a.cantitateProcesata || 0)) <= 0.0001).length >= 2 && (
                    <button
                      type="button"
                      onClick={() => showRepartizarePanel ? setShowRepartizarePanel(false) : openRepartizareCosturiPanel(selectedFactura)}
                      className="px-2.5 py-1 rounded-lg bg-cyan-50 hover:bg-cyan-100 text-cyan-800 border border-cyan-300 font-bold text-[11px] transition cursor-pointer"
                      title="Include transportul, taxele sau reducerile în prețul articolelor din factură"
                    >
                      {showRepartizarePanel ? 'Ascunde Repartizarea' : '⚖️ Repartizează Transport / Reduceri'}
                    </button>
                  )}
                  {eligibleItems.length > 1 && (
                    <button
                      type="button"
                      onClick={toggleSelectAllItems}
                      className="text-[11px] text-sapphire-700 hover:text-sapphire-900 font-bold hover:underline"
                    >
                      {selectedItemIds.length === eligibleItems.length ? 'Deselectează toate liniile' : 'Selectează toate liniile'}
                    </button>
                  )}
                </div>
              </div>

              {/* DETECȚIE INTELIGENTĂ TRANSPORT / CURIERAT / TAXE */}
              {!showRepartizarePanel && (() => {
                const artList = selectedFactura.articole || [];
                const cleanUnproc = artList.filter(
                  (a: any) => a.stare === 'NEPROCESAT' && Number(a.cantitateProcesata || 0) <= 0.0001 && Number(a.cantitate || 0) > 0
                );
                const detectedFees = cleanUnproc.filter((a: any) => isCostSuplimentarCandidateHelper(a, artList));
                const feeSet = new Set(detectedFees.map((f: any) => f.id));
                const targets = cleanUnproc.filter(
                  (a: any) => !feeSet.has(a.id) && !isEcoValoareItemHelper(a, artList) && !isReducereSauFinanciar(a)
                );
                if (detectedFees.length === 0 || targets.length === 0) return null;

                const feeSum = Number(
                  detectedFees
                    .reduce((s: number, f: any) => s + Number(f.valoareFaraTVA > 0 ? f.valoareFaraTVA : (f.pretUnitar || 0) * (f.cantitate || 0)), 0)
                    .toFixed(2)
                );
                if (feeSum <= 0) return null;
                const feeNames = detectedFees.map((f: any) => f.descrierePiesa).join(' + ');

                if (targets.length === 1) {
                  const singleTarget = targets[0];
                  const addPerUnit = singleTarget.cantitate > 0 ? Number((feeSum / singleTarget.cantitate).toFixed(2)) : feeSum;
                  return (
                    <div className="p-3 bg-cyan-50/90 border border-cyan-300 rounded-xl flex items-center justify-between gap-3 flex-wrap animate-fade-in">
                      <div className="text-xs text-cyan-950">
                        <span className="font-extrabold">
                          Cost suplimentar detectat: {feeSum.toLocaleString('ro-RO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} RON
                        </span>
                        <span className="text-cyan-800 ml-1.5">({feeNames})</span>
                        <div className="text-[11px] text-cyan-900 mt-0.5">
                          Există un singur articol pe factură (<b>{singleTarget.descrierePiesa}</b>) → poți adăuga automat <b>+{addPerUnit.toLocaleString('ro-RO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} RON/{singleTarget.unitateMasura || 'buc'}</b> înainte de import.
                        </div>
                      </div>
                      <div className="flex items-center space-x-2 shrink-0">
                        <button
                          type="button"
                          disabled={savingRepartizare}
                          onClick={() => handleApplyRepartizareCosturi(detectedFees.map((f: any) => f.id), [singleTarget.id], 'EGAL_LINIE')}
                          className="px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-700 text-white font-extrabold text-xs shadow-xs transition cursor-pointer disabled:opacity-50"
                        >
                          {savingRepartizare ? 'Se aplică...' : `Include în Articol (+${addPerUnit.toLocaleString('ro-RO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} RON/buc)`}
                        </button>
                        <button
                          type="button"
                          onClick={() => openRepartizareCosturiPanel(selectedFactura)}
                          className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-morning-100 text-cyan-900 border border-cyan-300 font-bold text-xs transition cursor-pointer"
                        >
                          Personalizează
                        </button>
                      </div>
                    </div>
                  );
                }

                return (
                  <div className="p-3 bg-cyan-50/90 border border-cyan-300 rounded-xl flex items-center justify-between gap-3 flex-wrap animate-fade-in">
                    <div className="text-xs text-cyan-950">
                      <span className="font-extrabold">
                        Cost suplimentar detectat: {feeSum.toLocaleString('ro-RO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} RON
                      </span>
                      <span className="text-cyan-800 ml-1.5">({feeNames})</span>
                      <div className="text-[11px] text-cyan-900 mt-0.5">
                        Există <b>{targets.length} articole</b> neprocesate — poți repartiza acest cost proporțional sau egal pe piese înainte de import.
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => openRepartizareCosturiPanel(selectedFactura)}
                      className="px-3.5 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-700 text-white font-extrabold text-xs shadow-xs transition cursor-pointer shrink-0"
                    >
                      Repartizează pe Piese ({targets.length})
                    </button>
                  </div>
                );
              })()}

              {/* DETECȚIE INTELIGENTĂ REDUCERI COMERCIALE PE ACEEAȘI FACTURĂ */}
              {!showRepartizarePanel && (() => {
                const artList = selectedFactura.articole || [];
                const cleanUnproc = artList.filter(
                  (a: any) => a.stare === 'NEPROCESAT' && Math.abs(Number(a.cantitateProcesata || 0)) <= 0.0001
                );
                const detectedDiscounts = cleanUnproc.filter(
                  (a: any) => isReducereSauFinanciar(a) && getSignedLineValHelper(a) < 0
                );
                const targets = cleanUnproc.filter(
                  (a: any) =>
                    Number(a.cantitate || 0) > 0 &&
                    !isCostSuplimentarCandidateHelper(a, artList) &&
                    !isEcoValoareItemHelper(a, artList) &&
                    !isReducereSauFinanciar(a)
                );
                if (detectedDiscounts.length === 0 || targets.length === 0) return null;

                const discSum = Number(
                  detectedDiscounts.reduce((s: number, d: any) => s + getSignedLineValHelper(d), 0).toFixed(2)
                );
                if (discSum >= 0) return null;
                const discNames = detectedDiscounts.map((d: any) => d.descrierePiesa).join(' + ');

                if (targets.length === 1) {
                  const singleTarget = targets[0];
                  const targetTotal = getSignedLineValHelper(singleTarget);
                  if (targetTotal + discSum < 0) return null;
                  const subPerUnit = singleTarget.cantitate > 0 ? Number((Math.abs(discSum) / singleTarget.cantitate).toFixed(2)) : Math.abs(discSum);
                  return (
                    <div className="p-3 bg-purple-50/90 border border-purple-300 rounded-xl flex items-center justify-between gap-3 flex-wrap animate-fade-in">
                      <div className="text-xs text-purple-950">
                        <span className="font-extrabold">
                          Reducere detectată pe factură: {discSum.toLocaleString('ro-RO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} RON
                        </span>
                        <span className="text-purple-800 ml-1.5">({discNames})</span>
                        <div className="text-[11px] text-purple-900 mt-0.5">
                          O poți scădea automat din prețul piesei (<b>{singleTarget.descrierePiesa}</b>: <b>-{subPerUnit.toLocaleString('ro-RO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} RON/{singleTarget.unitateMasura || 'buc'}</b>) înainte de import.
                        </div>
                      </div>
                      <div className="flex items-center space-x-2 shrink-0">
                        <button
                          type="button"
                          disabled={savingRepartizare}
                          onClick={() => handleApplyRepartizareCosturi(detectedDiscounts.map((d: any) => d.id), [singleTarget.id], 'EGAL_LINIE')}
                          className="px-3 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-700 text-white font-extrabold text-xs shadow-xs transition cursor-pointer disabled:opacity-50"
                        >
                          {savingRepartizare ? 'Se aplică...' : `Scade din Piesă (-${subPerUnit.toLocaleString('ro-RO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} RON/buc)`}
                        </button>
                      </div>
                    </div>
                  );
                }

                return (
                  <div className="p-3 bg-purple-50/90 border border-purple-300 rounded-xl flex items-center justify-between gap-3 flex-wrap animate-fade-in">
                    <div className="text-xs text-purple-950">
                      <span className="font-extrabold">
                        Reducere detectată pe factură: {discSum.toLocaleString('ro-RO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} RON
                      </span>
                      <span className="text-purple-800 ml-1.5">({discNames})</span>
                      <div className="text-[11px] text-purple-900 mt-0.5">
                        Există <b>{targets.length} articole</b> pe factură — o poți distribui proporțional pe piese înainte de import.
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => openRepartizareCosturiPanel(selectedFactura, 'DISCOUNT')}
                      className="px-3.5 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-700 text-white font-extrabold text-xs shadow-xs transition cursor-pointer shrink-0"
                    >
                      Aplică Reducerea pe Piese ({targets.length})
                    </button>
                  </div>
                );
              })()}

              {/* PANEL REPARTIZARE COSTURI SUPLIMENTARE / REDUCERI PE ARTICOLE */}
              {showRepartizarePanel && (() => {
                const cleanUnproc = (selectedFactura.articole || []).filter(
                  (a: any) =>
                    a.stare === 'NEPROCESAT' &&
                    Math.abs(Number(a.cantitateProcesata || 0)) <= 0.0001 &&
                    !isEcoValoareItemHelper(a, selectedFactura.articole || [])
                );
                const feeIdSet = new Set(repFeeItemIds);
                const availableTargets = cleanUnproc.filter(
                  (a: any) => !feeIdSet.has(a.id) && Number(a.cantitate || 0) > 0 && !isReducereSauFinanciar(a)
                );

                return (
                  <div className="p-4 bg-gradient-to-br from-cyan-50/90 to-sapphire-50/60 border-2 border-cyan-400 rounded-2xl space-y-3 shadow-sm animate-fade-in">
                    <div className="flex items-center justify-between border-b border-cyan-200 pb-2">
                      <div>
                        <h4 className="text-xs font-black text-cyan-950 uppercase tracking-wider">
                          Repartizare Costuri Suplimentare (Transport / Taxe) sau Reduceri pe Piese
                        </h4>
                        <p className="text-[11px] text-cyan-900">
                          Alege liniile de ajustare (+ cost sau - reducere) și articolele din factură pe care se aplică.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowRepartizarePanel(false)}
                        className="px-2.5 py-1 rounded-lg bg-white hover:bg-morning-100 text-slate-600 text-xs font-bold border border-morning-300"
                      >
                        Închide
                      </button>
                    </div>

                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                      {/* 1. Linii de cost / reducere */}
                      <div className="bg-white border border-cyan-200 rounded-xl p-3 space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] font-extrabold text-cyan-950 uppercase">
                            1. Linii de Ajustare (+ Cost / - Reducere)
                          </span>
                          <span className={`text-xs font-mono font-black px-2 py-0.5 rounded ${repPreviewData.totalFee < 0 ? 'bg-purple-100 text-purple-800' : 'bg-cyan-100 text-cyan-800'}`}>
                            Total: {repPreviewData.totalFee.toLocaleString('ro-RO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} RON
                          </span>
                        </div>
                        <div className="max-h-40 overflow-y-auto divide-y divide-morning-100">
                          {cleanUnproc.map((a: any) => {
                            const checked = feeIdSet.has(a.id);
                            const lineVal = getSignedLineValHelper(a);
                            return (
                              <label key={a.id} className="flex items-center justify-between py-1.5 px-1 hover:bg-cyan-50/60 rounded cursor-pointer text-xs">
                                <span className="flex items-center space-x-2 min-w-0 pr-2">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={(e) => {
                                      if (e.target.checked) {
                                        setRepFeeItemIds((prev) => [...prev, a.id]);
                                        setRepTargetItemIds((prev) => prev.filter((id) => id !== a.id));
                                      } else {
                                        setRepFeeItemIds((prev) => prev.filter((id) => id !== a.id));
                                      }
                                    }}
                                    className="w-3.5 h-3.5 rounded accent-cyan-600 shrink-0"
                                  />
                                  <span className={`truncate ${checked ? 'font-extrabold text-cyan-950' : 'text-slate-700'}`}>
                                    {a.descrierePiesa}
                                  </span>
                                </span>
                                <span className={`font-mono font-bold shrink-0 ${lineVal < 0 ? 'text-purple-700' : 'text-slate-800'}`}>
                                  {lineVal.toLocaleString('ro-RO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} RON
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      </div>

                      {/* 2. Mod distribuție + Articole destinație */}
                      <div className="bg-white border border-cyan-200 rounded-xl p-3 space-y-2.5">
                        <span className="text-[11px] font-extrabold text-cyan-950 uppercase block">
                          2. Metodă de Repartizare & Articole Destinație ({repTargetItemIds.length}/{availableTargets.length})
                        </span>

                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
                          {[
                            { id: 'PROPORTIONAL_VALOARE', label: 'Proporțional (Valoare)', hint: 'Piesa mai scumpă preia proporțional mai mult' },
                            { id: 'EGAL_LINIE', label: 'Egal pe Linie', hint: 'Aceeași sumă pe fiecare rând bifat' },
                            { id: 'EGAL_BUCATA', label: 'Egal pe Bucată', hint: 'Împărțit egal la numărul total de bucăți' },
                          ].map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => setRepMod(opt.id as any)}
                              title={opt.hint}
                              className={`p-2 rounded-lg border text-left transition cursor-pointer ${
                                repMod === opt.id
                                  ? 'bg-cyan-600 text-white border-cyan-700 shadow-2xs'
                                  : 'bg-morning-50 hover:bg-morning-100 text-slate-700 border-morning-200'
                              }`}
                            >
                              <div className="text-[11px] font-extrabold leading-tight">{opt.label}</div>
                              <div className={`text-[9px] mt-0.5 leading-tight ${repMod === opt.id ? 'text-cyan-100' : 'text-sage-600'}`}>
                                {opt.hint}
                              </div>
                            </button>
                          ))}
                        </div>

                        <div className="max-h-32 overflow-y-auto divide-y divide-morning-100 border-t border-morning-100 pt-1">
                          {availableTargets.map((t: any) => {
                            const isSelected = repTargetItemIds.includes(t.id);
                            return (
                              <label key={t.id} className="flex items-center justify-between py-1 px-1 hover:bg-morning-50 rounded cursor-pointer text-xs">
                                <span className="flex items-center space-x-2 min-w-0 pr-2">
                                  <input
                                    type="checkbox"
                                    checked={isSelected}
                                    onChange={(e) => {
                                      if (e.target.checked) setRepTargetItemIds((prev) => [...prev, t.id]);
                                      else setRepTargetItemIds((prev) => prev.filter((id) => id !== t.id));
                                    }}
                                    className="w-3.5 h-3.5 rounded accent-cyan-600 shrink-0"
                                  />
                                  <span className="truncate font-semibold text-sapphire-900">{t.descrierePiesa}</span>
                                </span>
                                <span className="font-mono text-[11px] text-sage-700 shrink-0">
                                  {t.cantitate} {t.unitateMasura} × {Number(t.pretUnitar || 0).toFixed(2)} RON
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    </div>

                    {/* Previzualizare live prețuri noi */}
                    {repPreviewData.rows.length > 0 && (
                      <div className="bg-white border border-cyan-200 rounded-xl overflow-x-auto">
                        <table className="w-full text-left text-[11px] border-collapse">
                          <thead>
                            <tr className="bg-cyan-50 text-cyan-950 font-extrabold uppercase border-b border-cyan-200">
                              <th className="p-2">Articol Destinație</th>
                              <th className="p-2">Cant.</th>
                              <th className="p-2">Preț Inițial/buc</th>
                              <th className="p-2">Ajustare / buc</th>
                              <th className="p-2">Preț Nou Intrare/buc</th>
                              <th className="p-2 text-right">Total Nou Articol</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-morning-100">
                            {repPreviewData.rows.map((r: any) => (
                              <tr key={r.id}>
                                <td className="p-2 font-bold text-sapphire-900">{r.descrierePiesa}</td>
                                <td className="p-2 font-mono">{r.cantitate} {r.unitateMasura}</td>
                                <td className="p-2 font-mono text-sage-700">{r.oldUnitPret.toLocaleString('ro-RO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} RON</td>
                                <td className={`p-2 font-mono font-bold ${r.share < 0 ? 'text-purple-700' : 'text-cyan-700'}`}>
                                  {r.addPerUnit >= 0 ? '+' : ''}{r.addPerUnit.toLocaleString('ro-RO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} RON ({r.share.toFixed(2)} tot)
                                </td>
                                <td className="p-2 font-mono font-extrabold text-emerald-700">{r.newUnitPret.toLocaleString('ro-RO', { minimumFractionDigits: 2, maximumFractionDigits: 4 })} RON</td>
                                <td className={`p-2 font-mono font-extrabold text-right ${r.newTotal < 0 ? 'text-rose-700' : 'text-sapphire-950'}`}>{r.newTotal.toLocaleString('ro-RO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} RON</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}

                    {repPreviewData.hasNegativeTarget && (
                      <div className="p-2 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-[11px] font-bold">
                        Reducerea depășește valoarea uneia dintre piese. Alege o altă piesă sau folosește „Procesează Reducere / Storno” pe linia respectivă.
                      </div>
                    )}

                    <div className="flex items-center justify-end space-x-2 pt-1">
                      <button
                        type="button"
                        onClick={() => setShowRepartizarePanel(false)}
                        className="px-3.5 py-1.5 rounded-xl bg-white hover:bg-morning-100 text-slate-700 font-bold text-xs border border-morning-300 cursor-pointer"
                      >
                        Anulează
                      </button>
                      <button
                        type="button"
                        disabled={savingRepartizare || Math.abs(repPreviewData.totalFee) < 0.01 || repPreviewData.rows.length === 0 || repPreviewData.hasNegativeTarget}
                        onClick={() => handleApplyRepartizareCosturi()}
                        className={`px-4 py-1.5 rounded-xl text-white font-extrabold text-xs shadow-xs transition cursor-pointer disabled:opacity-50 ${repPreviewData.totalFee < 0 ? 'bg-purple-600 hover:bg-purple-700' : 'bg-cyan-600 hover:bg-cyan-700'}`}
                      >
                        {savingRepartizare
                          ? 'Se aplică repartizarea...'
                          : `Aplică (${repPreviewData.totalFee.toLocaleString('ro-RO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} RON)`}
                      </button>
                    </div>
                  </div>
                );
              })()}

              {/* BARA ACȚIUNI ÎN MASĂ PENTRU LINII FACTURĂ */}
              {selectedItemIds.length > 0 && (
                <div className="flex items-center justify-between p-2.5 bg-amber-500/10 border border-amber-500/30 rounded-xl animate-fade-in">
                  <div className="flex items-center space-x-2">
                    <span className="px-2.5 py-0.5 rounded-lg bg-amber-500 text-white font-extrabold text-xs">
                      {selectedItemIds.length} linii selectate
                    </span>
                    <span className="text-xs text-amber-950 font-bold hidden sm:inline">pentru excludere</span>
                  </div>
                  <div className="flex items-center space-x-2">
                    <button
                      type="button"
                      onClick={handleBulkEliminaItems}
                      className="px-3 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs flex items-center space-x-1 shadow-xs transition cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Exclude Liniile Selectate ({selectedItemIds.length})</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedItemIds([])}
                      className="px-2.5 py-1 rounded-lg bg-white hover:bg-morning-100 text-slate-700 font-bold text-xs border border-morning-200 transition"
                    >
                      Anulează
                    </button>
                  </div>
                </div>
              )}

              <div className="border border-morning-200 rounded-xl overflow-x-auto shadow-2xs">
                <table className="w-full text-left border-collapse text-xs min-w-[1020px]">
                  <thead>
                    <tr className="bg-morning-100 border-b border-morning-200 text-sage-700 font-extrabold uppercase">
                      <th className="p-2.5 w-8 text-center">
                        <input
                          type="checkbox"
                          checked={eligibleItems.length > 0 && selectedItemIds.length === eligibleItems.length}
                          onChange={toggleSelectAllItems}
                          className="w-3.5 h-3.5 rounded border-morning-300 text-amber-600 focus:ring-amber-500 cursor-pointer accent-amber-600"
                          title="Selectează / Deselectează toate liniile neprocesate"
                        />
                      </th>
                      <th className="p-2.5 w-10">#</th>
                      <th className="p-2.5 min-w-[200px]">Descriere Piesă / Serviciu</th>
                      <th className="p-2.5">Cod Furnizor</th>
                      <th className="p-2.5">Cantitate</th>
                      <th className="p-2.5">Preț Unitar</th>
                      <th className="p-2.5">Total fără TVA</th>
                      <th className="p-2.5">Stare Articol</th>
                      <th className="p-2.5 text-right min-w-[340px] pr-4">Acțiuni Articol</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-morning-200 font-medium text-slate-700">
                    {selectedFactura.articole?.map((art: any, artIdx: number) => (
                      <tr
                        key={art.id}
                        className={`${artIdx % 2 === 1 ? 'bg-slate-50/90 dark:bg-[#142232]' : 'bg-white dark:bg-[#111D28]'} hover:bg-sapphire-50/80 dark:hover:bg-[#1A2D40] transition ${selectedItemIds.includes(art.id) ? '!bg-amber-50/80 dark:!bg-amber-950/40' : ''}`}
                      >
                        <td className="p-2.5 text-center">
                          {art.stare === 'NEPROCESAT' ? (
                            <input
                              type="checkbox"
                              checked={selectedItemIds.includes(art.id)}
                              onChange={() => toggleSelectItem(art.id)}
                              className="w-3.5 h-3.5 rounded border-morning-300 text-amber-600 focus:ring-amber-500 cursor-pointer accent-amber-600"
                            />
                          ) : (
                            <span className="text-slate-300 text-[10px]">-</span>
                          )}
                        </td>
                        <td className="p-2.5 font-mono text-sage-500">{art.numarLinie || artIdx + 1}</td>
                        <td className="p-2.5 font-bold text-sapphire-900">
                          <div className="flex flex-col space-y-1">
                            <div className="flex items-center space-x-1.5 flex-wrap">
                              <span>{art.descrierePiesa}</span>
                              {isReducereSauFinanciar(art) && (
                                <span className="px-1.5 py-0.5 rounded-md text-[10px] font-black bg-purple-100 text-purple-900 border border-purple-300 shadow-2xs">
                                   Reducere / Garanție
                                </span>
                              )}
                              {isEcoValoareItemHelper(art, selectedFactura?.articole || []) && (
                                <span className="px-1.5 py-0.5 rounded-md text-[10px] font-black bg-teal-100 text-teal-900 border border-teal-300 shadow-2xs">
                                  {art.stare === 'IMPORTAT'
                                    ? 'Ecovalor inclus în anvelope'
                                    : 'Taxă Eco Anvelope (se adaugă automat la import)'}
                                </span>
                              )}
                              {isCostSuplimentarCandidateHelper(art, selectedFactura?.articole || []) && (
                                <span className="px-1.5 py-0.5 rounded-md text-[10px] font-black bg-cyan-100 text-cyan-900 border border-cyan-300 shadow-2xs">
                                  {art.stare === 'IMPORTAT'
                                    ? 'Cost repartizat pe piese'
                                    : 'Transport / Taxă (repartizabilă)'}
                                </span>
                              )}
                            </div>
                            {art.observatiiIntern && (
                              <div className="text-[11px] text-sapphire-800 bg-sapphire-50 border border-sapphire-200 px-1.5 py-0.5 rounded-md font-semibold w-fit flex items-center space-x-1">
                                <span>📝 Notă internă:</span>
                                <b>{art.observatiiIntern}</b>
                              </div>
                            )}
                            {(() => {
                              const pkg = detectFluidPackaging(art.descrierePiesa, art.unitateMasura);
                              if (pkg.isPackagedFluid && pkg.detectedVolume && art.stare === 'NEPROCESAT') {
                                return (
                                  <div className="flex items-center space-x-1 text-[10px] font-bold text-amber-800 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded-md w-fit">
                                    <Droplets className="w-3 h-3 text-amber-600" />
                                    <span>Ambalaj detectat: <b>{pkg.detectedVolume} {pkg.detectedUnit}/buc</b> (conversie în litri la import)</span>
                                  </div>
                                );
                              }
                              return null;
                            })()}
                          </div>
                        </td>
                        <td className="p-2.5 font-mono text-sage-600">{art.codArticolFurnizor || '-'}</td>
                        <td className={`p-2.5 font-mono font-bold ${art.cantitate < 0 ? 'text-purple-700 font-extrabold' : 'text-sapphire-900'}`}>
                          {(() => {
                            const cantProc = Number(art.cantitateProcesata || 0);
                            const cantRamasa = Math.max(0, Number((art.cantitate - cantProc).toFixed(2)));
                            const hasPartial = cantProc > 0 && art.stare === 'NEPROCESAT';
                            return (
                              <div>
                                <div className="font-extrabold">{art.cantitate} {art.unitateMasura}</div>
                                {hasPartial && (
                                  <div className="text-[10px] text-amber-800 font-extrabold bg-amber-100/80 px-1.5 py-0.5 rounded border border-amber-300 mt-0.5 w-fit">
                                    Rămas: {cantRamasa} {art.unitateMasura}
                                  </div>
                                )}
                              </div>
                            );
                          })()}
                          {(() => {
                            const pkg = detectFluidPackaging(art.descrierePiesa, art.unitateMasura);
                            if (pkg.isPackagedFluid && pkg.detectedVolume && art.stare === 'NEPROCESAT') {
                              return (
                                <div className="text-[10px] text-amber-700 font-bold mt-0.5">
                                  ({(art.cantitate * pkg.detectedVolume).toFixed(1).replace(/\.0$/, '')} {pkg.detectedUnit} real)
                                </div>
                              );
                            }
                            return null;
                          })()}
                        </td>
                        <td className="p-2.5 font-mono text-slate-800">{art.pretUnitar?.toLocaleString('ro-RO')} RON</td>
                        <td className={`p-2.5 font-mono font-extrabold ${(art.valoareFaraTVA || 0) < 0 ? 'text-purple-700' : 'text-sapphire-900'}`}>
                          {art.valoareFaraTVA?.toLocaleString('ro-RO')} RON
                        </td>
                        <td className="p-2.5">
                          {art.stare === 'NEPROCESAT' && (
                            art.cantitateProcesata && art.cantitateProcesata > 0 ? (
                              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-blue-100 text-blue-900 border border-blue-300">
                                Parțial procesat
                              </span>
                            ) : (
                              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-100 text-amber-900 border border-amber-200">
                                Neprocesat
                              </span>
                            )
                          )}
                          {art.stare === 'IMPORTAT' && (
                            art.comandaLucruId ? (
                              <button
                                type="button"
                                onClick={() => setTrasabilitateItemId(art.id)}
                                className="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-sapphire-100 text-sapphire-800 border border-sapphire-200 flex items-center space-x-1 w-fit hover:bg-sapphire-200 transition cursor-pointer"
                                title="Deschide devizul de lucru peste factură"
                              >
                                <Truck className="w-3 h-3 text-sapphire-600" />
                                <span>
                                  {(art.observatiiIntern || '').startsWith('Reducere aplicată pe ')
                                    ? 'Reducere pe Mașină'
                                    : 'Montat pe Mașină'}
                                </span>
                              </button>
                            ) : (
                              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-100 text-emerald-800 border border-emerald-200 flex items-center space-x-1 w-fit">
                                <Check className="w-3 h-3" />
                                <span>
                                  {isEcoValoareItemHelper(art, selectedFactura?.articole || [])
                                    ? 'Inclus în Anvelope'
                                    : (art.observatiiIntern || '').startsWith('Reducere aplicată pe ')
                                      ? 'Reducere repartizată'
                                      : (art.observatiiIntern || '').startsWith('Reducere comercială furnizor')
                                        ? 'Reducere Furnizor'
                                        : (art.observatiiIntern || '').startsWith('Retur fizic')
                                          ? 'Retur din Stoc'
                                          : (art.observatiiIntern || '').startsWith('Reducere preț stoc')
                                            ? 'Ajustare Preț Stoc'
                                            : (isCostSuplimentarCandidateHelper(art, selectedFactura?.articole || []) ||
                                               (art.observatiiIntern || '').startsWith('Repartizat pe ') ||
                                               (art.observatiiIntern || '').startsWith('Inclus automat în costul'))
                                              ? 'Repartizat pe Piese'
                                              : 'Importat în Stoc'}
                                </span>
                              </span>
                            )
                          )}
                          {art.stare === 'ELIMINAT' && (
                            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-slate-100 text-slate-600 border border-slate-200">Exclus / Servicii</span>
                          )}
                        </td>
                        <td className="p-2.5 text-right min-w-[340px] pr-4">
                          {isReducereSauFinanciar(art) ? (
                            art.stare === 'NEPROCESAT' && (
                              <div className="flex items-center justify-end space-x-1.5 whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() => openReducereModal(art)}
                                  className="px-3 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-700 text-white font-bold text-xs shadow-xs transition inline-flex items-center space-x-1 cursor-pointer"
                                  title="Scade reducerea din costul unei mașini, din stoc, sau din totalul furnizorului"
                                >
                                  <span>Procesează Reducere / Storno</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleEliminaItem(art.id, art.descrierePiesa)}
                                  className="px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-bold text-xs transition cursor-pointer"
                                  title="Ignoră această linie (nu afectează rapoartele sau stocul)"
                                >
                                  <span>Exclude</span>
                                </button>
                              </div>
                            )
                          ) : (
                            <div className="flex items-center justify-end space-x-1.5 whitespace-nowrap">
                              {art.stare !== 'IMPORTAT' && (() => {
                                const detectedAsTire = isAnvelopaItemHelper(art);
                                return (
                                  <>
                                    <button
                                      onClick={() => {
                                        if (
                                          detectedAsTire &&
                                          !confirm(
                                            'Acest articol pare a fi o anvelopă (care de obicei se recepționează prin "Cu Serii" în Magazie Anvelope).\n\nDoriți să îl alocați totuși ca piesă standard Direct pe Mașină?',
                                          )
                                        ) {
                                          return;
                                        }
                                        openImportItemModal(art, false, true, detectedAsTire);
                                      }}
                                      className="px-2.5 py-1.5 rounded-lg bg-sapphire-600 hover:bg-sapphire-700 text-white font-bold text-xs shadow-xs transition cursor-pointer flex items-center space-x-1"
                                      title="Alocă piesa direct pe mașină / comandă de lucru deschisă sau nouă"
                                    >
                                      <Truck className="w-3.5 h-3.5" />
                                      <span>Direct pe Mașină</span>
                                    </button>

                                    <button
                                      onClick={() => {
                                        if (
                                          detectedAsTire &&
                                          !confirm(
                                            'Acest articol pare a fi o anvelopă (care de obicei se recepționează prin "Cu Serii" în Magazie Anvelope).\n\nDoriți să îl recepționați totuși ca piesă standard În Depozit (în vrac)?',
                                          )
                                        ) {
                                          return;
                                        }
                                        openImportItemModal(art, false, false, detectedAsTire);
                                      }}
                                      className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-xs transition cursor-pointer flex items-center space-x-1"
                                      title="Recepționează cantitatea în depozit / magazie"
                                    >
                                      <Database className="w-3.5 h-3.5" />
                                      <span>În Depozit</span>
                                    </button>

                                    <button
                                      onClick={() => openImportItemModal(art, true, false, false)}
                                      className={
                                        detectedAsTire
                                          ? 'px-2.5 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-700 text-white font-bold text-xs shadow-xs transition cursor-pointer flex items-center space-x-1'
                                          : 'px-2 py-1.5 rounded-lg bg-morning-100 hover:bg-morning-200 text-slate-700 border border-morning-200 font-bold text-xs transition cursor-pointer flex items-center space-x-1'
                                      }
                                      title={
                                        detectedAsTire
                                          ? 'Recepționează anvelopele bucată cu bucată cu serii/DOT direct în Magazie Anvelope'
                                          : 'Importă bucată cu bucată cu introducerea seriilor unice (anvelope, baterii, garanții)'
                                      }
                                    >
                                      {detectedAsTire && <CircleDot className="w-3.5 h-3.5" />}
                                      <span>{detectedAsTire ? 'Cu Serii (Anvelope)' : 'Cu Serii'}</span>
                                    </button>
                                  </>
                                );
                              })()}
                              {(art.stare === 'IMPORTAT' ||
                                (Number(art.cantitateProcesata || 0) > 0 && (art.articolStocId || art.comandaLucruId))) &&
                                (art.articolStocId || art.comandaLucruId || isAnvelopaItemHelper(art)) && (
                                  <button
                                    type="button"
                                    onClick={() => setTrasabilitateItemId(art.id)}
                                    className="px-2.5 py-1.5 rounded-lg bg-sapphire-50 hover:bg-sapphire-100 text-sapphire-700 hover:text-sapphire-900 border border-sapphire-200 font-bold text-xs transition cursor-pointer inline-flex items-center space-x-1.5 hover:underline"
                                    title="Vezi locația actuală a piesei (Depozit, FIFO, Deviz de Lucru) într-o fereastră peste factură"
                                  >
                                    {art.comandaLucruId ? (
                                      <>
                                        <Wrench className="w-3.5 h-3.5 text-sapphire-600" />
                                        <span>Vezi Deviz de Lucru</span>
                                      </>
                                    ) : isAnvelopaItemHelper(art) ? (
                                      <>
                                        <CircleDot className="w-3.5 h-3.5 text-sapphire-600" />
                                        <span>Vezi Locație Anvelopă</span>
                                      </>
                                    ) : (
                                      <>
                                        <Building2 className="w-3.5 h-3.5 text-emerald-600" />
                                        <span>Vezi în Depozit / Stoc</span>
                                      </>
                                    )}
                                    <ExternalLink className="w-3 h-3 opacity-80" />
                                  </button>
                                )}
                              {art.stare === 'NEPROCESAT' && (
                                <button
                                  onClick={() => handleEliminaItem(art.id, art.descrierePiesa)}
                                  className="px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-bold text-xs transition cursor-pointer flex items-center space-x-1"
                                  title="Exclude această linie (cheltuială/servicii)"
                                >
                                  <span>Exclude</span>
                                </button>
                              )}
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="flex items-center justify-between pt-3 border-t border-morning-200">
              {getStareFactura(selectedFactura) !== 'IMPORTAT_TOTAL' && getStareFactura(selectedFactura) !== 'ELIMINAT' ? (
                <button
                  type="button"
                  onClick={() => handleEliminaToataFactura(selectedFactura.id, selectedFactura.numarFactura, selectedFactura.numeVanzator, selectedFactura.articole?.length || 0)}
                  className="px-3.5 py-2 rounded-xl bg-morning-100 hover:bg-roseash-200 text-slate-700 hover:text-rose-700 font-bold text-xs flex items-center space-x-1.5 transition border border-morning-200 hover:border-rose-200"
                >
                  <Trash2 className="w-4 h-4 text-rose-600" />
                  <span>Exclude Toată Factura (Servicii)</span>
                </button>
              ) : (
                <div />
              )}

              <button
                type="button"
                onClick={() => { setSelectedFactura(null); setShowRawXml(false); }}
                className="px-5 py-2 rounded-xl bg-morning-200 hover:bg-morning-300 text-slate-700 font-bold text-xs transition"
              >
                Închide
              </button>
            </div>
          </div>
        </div>
      )}

      {trasabilitateItemId && (
        <ItemTrasabilitateModal
          itemId={trasabilitateItemId}
          onClose={() => setTrasabilitateItemId(null)}
        />
      )}
        </>
      )}

      {/* TAB 2: RECEPȚIE MANUALĂ PE FACTURĂ NOUĂ */}
      {activeTab === 'manual' && (
        <div className="pleasant-card p-6 rounded-2xl space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-sapphire-900 flex items-center space-x-2">
                <ShoppingCart className="w-5 h-5 text-sapphire-500" />
                <span>Recepție Manuală Factură (Piese, Consumabile &amp; Uleiuri)</span>
              </h2>
              <p className="text-xs text-sage-700 font-medium mt-1">
                Introduceți Prețul Total al Facturii și Cantitatea, iar sistemul va calcula automat Prețul Unitar (RON/unitate)!
              </p>
            </div>
            {(bevFurnizor.trim() || bevNumarFactura.trim() || bevMotivManual.trim()) && (
              <button
                type="button"
                onClick={handleResetManualInvoice}
                className="px-3 py-1.5 rounded-xl bg-morning-100 hover:bg-morning-200 border border-morning-300 text-sapphire-900 text-xs font-bold inline-flex items-center space-x-1.5 self-start sm:self-auto transition cursor-pointer shrink-0"
                title="Golește furnizorul, numărul, data și motivul facturii memorate pentru a începe o factură nouă"
              >
                <RotateCcw className="w-3.5 h-3.5 text-sapphire-600" />
                <span>Factură nouă</span>
              </button>
            )}
          </div>

          <form onSubmit={handleManualBevetelez} className="space-y-4 text-xs">
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
              <div>
                <label className="text-sage-700 block mb-1 font-bold">Selectează Depozit Destinație:</label>
                <FilterableSelect
                  value={bevDepozitId}
                  onChange={(e) => setBevDepozitId(e.target.value)}
                  searchPlaceholder="Caută depozit..."
                  className="w-full bg-morning-100 border border-morning-200 rounded-xl p-2.5 text-sapphire-900 font-bold"
                >
                  {depozite.map((d) => (
                    <option key={d.id} value={d.id}>{d.nume}</option>
                  ))}
                </FilterableSelect>
              </div>

              <div>
                <label className="text-sage-700 block mb-1 font-bold">Cod Articol / Cod Piesă:</label>
                <input
                  required
                  value={bevCodArticol}
                  onChange={(e) => setBevCodArticol(e.target.value)}
                  placeholder="ex: OIL-HID-46 sau FLT-VOL-001"
                  className="w-full bg-morning-100 border border-morning-200 rounded-xl p-2.5 text-sapphire-900 font-mono font-bold"
                />
              </div>

              <div>
                <label className="text-sage-700 block mb-1 font-bold">Denumire Articol / Ulei:</label>
                <input
                  required
                  value={bevDenumire}
                  onChange={(e) => setBevDenumire(e.target.value)}
                  placeholder="ex: Ulei Hidraulic Mobil DTE 25 HLP 46"
                  className="w-full bg-morning-100 border border-morning-200 rounded-xl p-2.5 text-sapphire-900 font-semibold"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1 gap-2">
                  <label className="text-sage-700 font-bold">Categorie Stoc:</label>
                  {!isAddingNewCat && (
                    <button
                      type="button"
                      onClick={() => {
                        setIsAddingNewCat(true);
                        setIsAddingNewSubcat(false);
                        setNewCatNume('');
                      }}
                      className="text-emerald-700 hover:text-emerald-800 font-bold text-[11px] flex items-center space-x-0.5 cursor-pointer shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Categorie Nouă</span>
                    </button>
                  )}
                </div>

                {isAddingNewCat ? (
                  <div className="p-2.5 bg-emerald-50/70 border border-emerald-300 rounded-xl space-y-2">
                    <input
                      type="text"
                      autoFocus
                      value={newCatNume}
                      onChange={(e) => setNewCatNume(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void handleQuickCreateCategory('MANUAL');
                        } else if (e.key === 'Escape') {
                          setIsAddingNewCat(false);
                        }
                      }}
                      placeholder="Nume categorie nouă..."
                      className="w-full bg-white border border-emerald-300 rounded-lg p-2 text-sapphire-900 font-bold text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                    />
                    <div className="flex justify-end space-x-2">
                      <button
                        type="button"
                        onClick={() => setIsAddingNewCat(false)}
                        className="px-2.5 py-1 rounded-lg bg-white border border-morning-200 text-slate-700 text-[11px] font-semibold cursor-pointer"
                      >
                        Anulează
                      </button>
                      <button
                        type="button"
                        onClick={() => handleQuickCreateCategory('MANUAL')}
                        disabled={savingNewCat || !newCatNume.trim()}
                        className="px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] shadow-xs disabled:opacity-50 cursor-pointer"
                      >
                        {savingNewCat ? 'Se salvează...' : 'Salvează'}
                      </button>
                    </div>
                  </div>
                ) : (
                  <FilterableSelect
                    value={bevCategorie}
                    onChange={(e) => {
                      setBevCategorie(e.target.value);
                      setBevSubcategorie('');
                    }}
                    searchPlaceholder="Caută categorie..."
                    className="w-full bg-morning-100 border border-morning-200 rounded-xl p-2.5 text-sapphire-900 font-bold"
                  >
                    {categoriiStoc.map((c, idx) => (
                      <option key={c.id || idx} value={c.nume}>{c.nume}</option>
                    ))}
                  </FilterableSelect>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
              <div>
                <div className="flex items-center justify-between mb-1 gap-2">
                  <label className="text-sage-700 font-bold">Subcategorie Stoc:</label>
                  {!isAddingNewSubcat && (
                    <button
                      type="button"
                      onClick={() => {
                        setIsAddingNewSubcat(true);
                        setIsAddingNewCat(false);
                        setNewSubcatNume('');
                      }}
                      className="text-sapphire-700 hover:text-sapphire-800 font-bold text-[11px] flex items-center space-x-0.5 cursor-pointer shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Subcategorie Nouă</span>
                    </button>
                  )}
                </div>

                {isAddingNewSubcat ? (
                  <div className="p-2.5 bg-sapphire-50/70 border border-sapphire-300 rounded-xl space-y-2">
                    <input
                      type="text"
                      autoFocus
                      value={newSubcatNume}
                      onChange={(e) => setNewSubcatNume(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void handleQuickCreateSubcategory('MANUAL');
                        } else if (e.key === 'Escape') {
                          setIsAddingNewSubcat(false);
                        }
                      }}
                      placeholder={`Subcategorie pentru "${bevCategorie}"...`}
                      className="w-full bg-white border border-sapphire-300 rounded-lg p-2 text-sapphire-900 font-bold text-xs focus:outline-none focus:ring-2 focus:ring-sapphire-500/20"
                    />
                    <div className="flex justify-end space-x-2">
                      <button
                        type="button"
                        onClick={() => setIsAddingNewSubcat(false)}
                        className="px-2.5 py-1 rounded-lg bg-white border border-morning-200 text-slate-700 text-[11px] font-semibold cursor-pointer"
                      >
                        Anulează
                      </button>
                      <button
                        type="button"
                        onClick={() => handleQuickCreateSubcategory('MANUAL')}
                        disabled={savingNewSubcat || !newSubcatNume.trim()}
                        className="px-3 py-1 rounded-lg bg-sapphire-600 hover:bg-sapphire-700 text-white font-bold text-[11px] shadow-xs disabled:opacity-50 cursor-pointer"
                      >
                        {savingNewSubcat ? 'Se salvează...' : 'Salvează'}
                      </button>
                    </div>
                  </div>
                ) : (
                  <FilterableSelect
                    value={bevSubcategorie}
                    onChange={(e) => {
                      const val = e.target.value;
                      setBevSubcategorie(val);
                      const subObj = getSubcategoriiPentruCategorie(bevCategorie).find((s: any) => s.nume === val);
                      if (subObj?.tipLichid) {
                        setBevTipLichid(subObj.tipLichid);
                      }
                    }}
                    searchPlaceholder="Caută subcategorie..."
                    className="w-full bg-morning-100 border border-morning-200 rounded-xl p-2.5 text-sapphire-900 font-bold"
                  >
                    <option value="">Fără subcategorie</option>
                    {getSubcategoriiPentruCategorie(bevCategorie).map((sub: any, idx: number) => (
                      <option key={sub.id || idx} value={sub.nume}>{sub.nume}</option>
                    ))}
                  </FilterableSelect>
                )}
              </div>

              <div className="relative">
                <label className="text-sage-700 block mb-1 font-bold">Furnizor (Companie / Producător):</label>
                <input
                  required
                  autoComplete="off"
                  value={bevFurnizor}
                  onFocus={() => {
                    setFurnizorDropdownOpen(true);
                    setFurnizorActiveIdx(0);
                  }}
                  onBlur={() => {
                    setTimeout(() => setFurnizorDropdownOpen(false), 140);
                  }}
                  onChange={(e) => {
                    setBevFurnizor(e.target.value);
                    setFurnizorDropdownOpen(true);
                    setFurnizorActiveIdx(0);
                  }}
                  onKeyDown={(e) => {
                    if (!furnizorDropdownOpen || filteredManualSuppliers.length === 0) return;
                    if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      setFurnizorActiveIdx((prev) => (prev + 1) % filteredManualSuppliers.length);
                    } else if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      setFurnizorActiveIdx((prev) =>
                        prev - 1 < 0 ? filteredManualSuppliers.length - 1 : prev - 1,
                      );
                    } else if (e.key === 'Enter') {
                      const chosen = filteredManualSuppliers[furnizorActiveIdx];
                      if (chosen) {
                        e.preventDefault();
                        setBevFurnizor(chosen.nume);
                        setFurnizorDropdownOpen(false);
                      }
                    } else if (e.key === 'Escape') {
                      setFurnizorDropdownOpen(false);
                    }
                  }}
                  placeholder="ex: AUTONET SRL / LUBRICANTS ROMANIA"
                  className="w-full bg-morning-100 border border-morning-200 rounded-xl p-2.5 text-sapphire-900 font-bold"
                />

                {furnizorDropdownOpen && filteredManualSuppliers.length > 0 && (
                  <div className="absolute left-0 right-0 top-full mt-1 z-30 bg-white border border-morning-300 rounded-xl shadow-xl max-h-56 overflow-y-auto py-1">
                    <div className="px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-wider text-sage-500 border-b border-morning-200">
                      Firme introduse anterior ({filteredManualSuppliers.length})
                    </div>
                    {filteredManualSuppliers.map((opt, idx) => {
                      const isHighlighted = idx === furnizorActiveIdx;
                      return (
                        <button
                          key={`${opt.nume}-${idx}`}
                          type="button"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            setBevFurnizor(opt.nume);
                            setFurnizorDropdownOpen(false);
                          }}
                          onMouseEnter={() => setFurnizorActiveIdx(idx)}
                          className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 transition cursor-pointer ${
                            isHighlighted
                              ? 'bg-sapphire-50 text-sapphire-900'
                              : 'text-slate-700 hover:bg-morning-50'
                          }`}
                        >
                          <div className="flex items-center space-x-2 min-w-0">
                            <Building2 className="w-3.5 h-3.5 text-sapphire-500 shrink-0" />
                            <span className="font-bold text-xs truncate">{opt.nume}</span>
                          </div>
                          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-morning-100 border border-morning-200 text-sage-600 shrink-0">
                            {opt.source}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <div>
                <label className="text-sage-700 block mb-1 font-bold">Număr Factură și Dată:</label>
                <div className="flex space-x-2">
                  <input
                    required
                    value={bevNumarFactura}
                    onChange={(e) => setBevNumarFactura(e.target.value)}
                    placeholder="Factură: FACT-2026-99"
                    className="w-1/2 bg-morning-100 border border-morning-200 rounded-xl p-2.5 text-sapphire-900 font-mono font-bold"
                  />
                  <input
                    type="date"
                    required
                    value={bevDataFactura}
                    onChange={(e) => setBevDataFactura(e.target.value)}
                    className="w-1/2 bg-morning-100 border border-morning-200 rounded-xl p-2.5 text-sapphire-900 font-bold"
                  />
                </div>
              </div>

              <div>
                <label className="text-sage-700 block mb-1 font-bold">UM (Unitate Măsură):</label>
                <select
                  value={bevUM}
                  onChange={(e) => setBevUM(e.target.value)}
                  className="w-full bg-morning-100 border border-morning-200 rounded-xl p-2.5 text-sapphire-900 font-bold"
                >
                  <option value="buc">buc (Bucăți)</option>
                  <option value="L">L (Litri)</option>
                  <option value="kg">kg (Kilograme)</option>
                  <option value="set">set (Seturi)</option>
                </select>
              </div>
            </div>

            {/* Suport Special Achiziție Uleiuri */}
            <div className="p-4 bg-morning-100 border border-morning-200 rounded-2xl grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="text-sapphire-900 block mb-1 font-bold">Dacă este Achiziție Ulei / Fluid, alegeți Tipul (Norma):</label>
                <FilterableSelect
                  value={bevTipLichid}
                  onChange={(e) => setBevTipLichid(e.target.value)}
                  searchPlaceholder="Caută normă..."
                  className="w-full bg-white border border-morning-200 rounded-xl p-2 text-sapphire-900 font-semibold"
                >
                  <option value="NICIUNUL">Nu este fluid (Piesă / Filtru / Consumabil)</option>
                  {tipuriFluide.map((tf) => (
                    <option key={tf.cod} value={tf.cod}>
                      {tf.nume} ({tf.cod})
                    </option>
                  ))}
                </FilterableSelect>
              </div>

              <div>
                <label className="text-sapphire-900 block mb-1 font-bold">Marcă Ulei (Mobil, Castrol, Liebherr):</label>
                <input
                  value={bevMarcaUlei}
                  onChange={(e) => setBevMarcaUlei(e.target.value)}
                  placeholder="ex: Mobil1 Delvac / Castrol / Fuchs"
                  className="w-full bg-white border border-morning-200 rounded-xl p-2 text-sapphire-900 font-semibold"
                />
              </div>
            </div>

            {/* PREȚ TOTAL FACTURĂ & CALCUL AUTOMAT PREȚ UNITAR */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 p-4 bg-periwinkle-100 border border-periwinkle-300 rounded-2xl">
              <div>
                <label className="text-periwinkle-700 block mb-1 font-extrabold">1. Preț Total Factură (RON):</label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  required
                  value={bevPretTotal}
                  onFocus={(e) => e.currentTarget.select()}
                  onChange={(e) => setBevPretTotal(e.target.value)}
                  placeholder="0"
                  className="w-full bg-white border border-periwinkle-300 rounded-xl p-2.5 text-sapphire-900 font-mono font-extrabold text-sm"
                />
              </div>

              <div>
                <label className="text-periwinkle-700 block mb-1 font-extrabold">2. Cantitate Recepționată:</label>
                <input
                  type="number"
                  min="0.01"
                  step="any"
                  required
                  value={bevCantitate}
                  onFocus={(e) => e.currentTarget.select()}
                  onChange={(e) => setBevCantitate(e.target.value)}
                  placeholder="1"
                  className="w-full bg-white border border-periwinkle-300 rounded-xl p-2.5 text-sapphire-900 font-mono font-extrabold text-sm"
                />
              </div>

              <div>
                <label className="text-periwinkle-700 block mb-1 font-extrabold">3. Calcul Automat Preț Unitar:</label>
                <input
                  disabled
                  value={`${((Number(bevPretTotal) || 0) / (Number(bevCantitate) > 0 ? Number(bevCantitate) : 1)).toFixed(2)} RON / ${bevUM}`}
                  className="w-full bg-white border border-periwinkle-300 rounded-xl p-2.5 text-sapphire-600 font-mono font-extrabold text-sm opacity-95"
                />
              </div>
            </div>

            {/* ÎNREGISTRARE GARANȚIE PRODUCĂTOR */}
            <div className="p-4 bg-morning-100 border border-morning-200 rounded-2xl space-y-3">
              <div className="flex items-center space-x-2">
                <input
                  type="checkbox"
                  id="areGarantieManual"
                  checked={bevAreGarantie}
                  onChange={(e) => setBevAreGarantie(e.target.checked)}
                  className="w-4 h-4 rounded text-sapphire-500 cursor-pointer"
                />
                <label htmlFor="areGarantieManual" className="text-sapphire-900 font-extrabold text-xs cursor-pointer flex items-center space-x-1.5">
                  <ShieldCheck className="w-4 h-4 text-sapphire-500" />
                  <span>Piesa / Componenta Are Garanție de la Producător? (Va fi salvată în "Garanții Componente")</span>
                </label>
              </div>

              {bevAreGarantie && (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-2">
                  <div>
                    <label className="text-sage-700 block mb-1 font-bold">Serie Unică / SN (Serial Number):</label>
                    <input
                      value={bevSerieUnica}
                      onChange={(e) => setBevSerieUnica(e.target.value)}
                      placeholder="ex: SN-GARRETT-998822"
                      className="w-full bg-white border border-morning-200 rounded-xl p-2 text-sapphire-900 font-mono font-bold"
                    />
                  </div>
                  <div>
                    <label className="text-sage-700 block mb-1 font-bold">Durată Garanție (Luni):</label>
                    <input
                      type="number"
                      value={bevDurataGarantieLuni}
                      onChange={(e) => setBevDurataGarantieLuni(Number(e.target.value))}
                      placeholder="ex: 24 Luni"
                      className="w-full bg-white border border-morning-200 rounded-xl p-2 text-sapphire-900 font-mono font-bold"
                    />
                  </div>
                  <div>
                    <label className="text-sage-700 block mb-1 font-bold">Durată Garanție Rulaj (KM / mTH):</label>
                    <input
                      type="number"
                      value={bevDurataGarantieRulaj}
                      onChange={(e) => setBevDurataGarantieRulaj(Number(e.target.value))}
                      placeholder="ex: 2000 mTH sau 50000 KM"
                      className="w-full bg-white border border-morning-200 rounded-xl p-2 text-sapphire-900 font-mono font-bold"
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label htmlFor="motivReceptieManualaInput" className="text-sage-700 block mb-1 font-bold">
                  Motiv Recepție Manuală: <span className="text-terracotta-600">*</span>
                </label>
                <input
                  id="motivReceptieManualaInput"
                  type="text"
                  required
                  value={bevMotivManual}
                  onChange={(e) => setBevMotivManual(e.target.value)}
                  placeholder="ex: Factură externă fără SPV, altă firmă din grup..."
                  className="w-full bg-morning-100 border border-morning-200 rounded-xl p-2.5 text-sapphire-900 font-semibold"
                />
              </div>

              <div>
                <label className="text-sage-700 block mb-1 font-bold">Observații &amp; Notițe Recepție:</label>
                <input
                  value={bevObservatii}
                  onChange={(e) => setBevObservatii(e.target.value)}
                  placeholder="ex: Recepție 200L butoi ulei hidraulic sau turbină în garanție"
                  className="w-full bg-morning-100 border border-morning-200 rounded-xl p-2.5 text-sapphire-900"
                />
              </div>
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="submit"
                className="px-6 py-3 rounded-xl bg-sapphire-500 hover:bg-sapphire-600 text-white font-bold text-xs shadow-md shadow-sapphire-500/20 cursor-pointer"
              >
                Salvează Recepție Marfă pe Factură
              </button>
            </div>
          </form>
        </div>
      )}

      {/* TAB 3: CĂUTARE RETROACTIVĂ FACTURI */}
      {activeTab === 'istoric' && (
        <div className="pleasant-card rounded-2xl p-6 space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <h2 className="text-base font-bold text-sapphire-900 flex items-center space-x-2">
              <History className="w-5 h-5 text-sapphire-500" />
              <span>Istoric Recepții Marfă & Căutare Retroactivă Facturi</span>
            </h2>

            <div className="relative w-72">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-sage-500" />
              <input
                type="text"
                value={searchQueryHistory}
                onChange={(e) => setSearchQueryHistory(e.target.value)}
                placeholder="Căutare după furnizor, factură, motiv..."
                className="w-full bg-morning-100 border border-morning-200 rounded-xl pl-9 pr-4 py-2 text-xs text-sapphire-900 font-bold"
              />
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-slate-700 min-w-[850px]">
              <thead className="bg-morning-100 text-sage-700 uppercase text-[10px] tracking-wider font-bold border-b border-morning-200">
                <tr>
                  <th className="p-3">Data Recepției</th>
                  <th className="p-3">Furnizor</th>
                  <th className="p-3">Număr Factură &amp; Motiv</th>
                  <th className="p-3">Articol Achiziționat</th>
                  <th className="p-3 font-mono">Cantitate</th>
                  <th className="p-3 font-mono">Preț Unitar</th>
                  <th className="p-3 font-mono text-right">Valoare Totală</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-morning-200">
                {intrariHistory
                  .filter((i) => {
                    const q = searchQueryHistory.toLowerCase().trim();
                    if (!q) return true;
                    return (
                      i.furnizor?.toLowerCase().includes(q) ||
                      i.numarFactura?.toLowerCase().includes(q) ||
                      i.motivReceptieManuala?.toLowerCase().includes(q) ||
                      i.articolStoc?.denumire?.toLowerCase().includes(q) ||
                      i.articolStoc?.codArticol?.toLowerCase().includes(q)
                    );
                  })
                  .map((i) => (
                    <tr key={i.id} className="hover:bg-morning-50 transition">
                      <td className="p-3 font-semibold text-sage-700">{new Date(i.dataFactura).toLocaleDateString('ro-RO')}</td>
                      <td className="p-3 font-bold text-sapphire-900">{i.furnizor}</td>
                      <td className="p-3">
                        <div className="font-mono font-bold text-sapphire-600">{i.numarFactura}</div>
                        {i.motivReceptieManuala && (
                          <div
                            className="mt-1 inline-flex items-center px-2 py-0.5 rounded-md bg-amber-50 border border-amber-300 text-amber-800 text-[10px] font-bold max-w-[260px] truncate"
                            title={`Motiv recepție manuală: ${i.motivReceptieManuala}`}
                          >
                            Manual: {i.motivReceptieManuala}
                          </div>
                        )}
                      </td>
                      <td className="p-3 font-medium text-slate-800">{i.articolStoc?.denumire}</td>
                      <td className="p-3 font-mono font-bold text-sage-700">{i.cantitateIntrata} {i.articolStoc?.unitateMasura}</td>
                      <td className="p-3 font-mono text-slate-700">{Number(i.pretUnitar || 0).toLocaleString('ro-RO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} RON</td>
                      <td className="p-3 text-right font-extrabold text-sapphire-900 font-mono text-sm">
                        {Number(i.pretTotal || 0).toLocaleString('ro-RO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} RON
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 2: IMPORT ARTICOL ÎN STOC (SELECTARE DEPOZIT, CATEGORIE & SUBCATEGORIE) */}
      {/* ========================================================================= */}
      {importingItem && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6 overflow-y-auto">
          <div className="pleasant-card bg-white border border-morning-200 rounded-2xl w-full max-w-xl shadow-2xl flex flex-col max-h-[92vh] my-auto overflow-hidden animate-fade-in">
            {/* ANTET FIXAT (STICKY HEADER) */}
            <div className="flex items-center justify-between border-b border-morning-200 px-6 py-4 bg-white shrink-0">
              <h3 className="text-base font-extrabold text-sapphire-900 flex items-center space-x-2">
                {tipDestinatieImport === 'DIRECT_MASINA' ? (
                  <>
                    <Truck className="w-5 h-5 text-sapphire-600" />
                    <span>Alocare Directă pe Mașină / Comandă de Lucru</span>
                  </>
                ) : (
                  <>
                    <PackageCheck className="w-5 h-5 text-emerald-600" />
                    <span>Import Articol în Stoc</span>
                  </>
                )}
              </h3>
              <button
                type="button"
                onClick={() => setImportingItem(null)}
                className="w-8 h-8 rounded-xl bg-morning-100 hover:bg-morning-200 text-sage-600 hover:text-sapphire-900 flex items-center justify-center transition cursor-pointer"
                title="Închide fereastra"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* FORMULAR CU CORP SCROLLABIL & FOOTER FIXAT */}
            <form onSubmit={handleConfirmImportItem} className="flex flex-col flex-1 min-h-0 overflow-hidden">
              <div className="p-6 overflow-y-auto space-y-4 flex-1 text-xs">
                {/* SELECTOR DESTINAȚIE PRINCIPALĂ: DEPOZIT STOC VS DIRECT PE MAȘINĂ */}
                <div className="flex items-center space-x-2 bg-morning-100 p-1.5 rounded-xl border border-morning-200 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setIsAddingNewCat(false);
                      setIsAddingNewSubcat(false);
                      setTipDestinatieImport('DEPOZIT');
                    }}
                    className={`flex-1 py-2 px-3 rounded-lg text-xs font-black flex items-center justify-center space-x-1.5 transition cursor-pointer ${
                      tipDestinatieImport === 'DEPOZIT'
                        ? 'bg-emerald-600 text-white shadow-xs'
                        : 'text-sage-700 hover:bg-morning-200'
                    }`}
                  >
                    <Database className="w-4 h-4" />
                    <span>
                      {isModalTireActive(importingItem, targetCategorie, targetSubcategorie)
                        ? '1. În Magazie Anvelope'
                        : '1. În Depozit Stoc (Magazie)'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      const isItemTire = isModalTireActive(importingItem, targetCategorie, targetSubcategorie);
                      if (isItemTire) {
                        if (
                          !confirm(
                            'Acest articol este detectat ca anvelopă (care se recepționează de obicei în Magazie Anvelope).\n\nDacă NU este o anvelopă, confirmați pentru a-l trata ca piesă standard și a-l aloca Direct pe Mașină.',
                          )
                        ) {
                          return;
                        }
                        setForceNonTireOverride(true);
                        if (/anvelop|cauciuc|pneu/i.test(targetCategorieDirect || '')) {
                          setTargetCategorieDirect('Alte');
                          setTargetSubcategorieDirect('');
                        }
                      }
                      setIsAddingNewCat(false);
                      setIsAddingNewSubcat(false);
                      setTipDestinatieImport('DIRECT_MASINA');
                      if (comenziDeschiseFlota.length === 0) fetchComenziDeschise();
                    }}
                    className={`flex-1 py-2 px-3 rounded-lg text-xs font-black flex items-center justify-center space-x-1.5 transition cursor-pointer ${
                      tipDestinatieImport === 'DIRECT_MASINA'
                        ? 'bg-sapphire-600 text-white shadow-xs'
                        : 'text-sage-700 hover:bg-morning-200'
                    }`}
                  >
                    <Truck className="w-4 h-4" />
                    <span>2. Direct pe Mașină (Comandă de Lucru)</span>
                  </button>
                </div>

                {tipDestinatieImport === 'DEPOZIT' ? (
                  <div className="space-y-4">
                    {isModalTireActive(importingItem, targetCategorie, targetSubcategorie) && (
                      <div className="p-3 bg-emerald-50 border border-emerald-300 rounded-xl flex items-start justify-between gap-3 text-xs text-emerald-950">
                        <div className="flex items-start space-x-2.5 min-w-0">
                          <CircleDot className="w-4 h-4 text-emerald-600 mt-0.5 shrink-0" />
                          <div className="space-y-0.5">
                            <p className="font-extrabold">Recepție dedicată în Magazie Anvelope</p>
                            <p className="text-[11px] text-emerald-800 leading-snug">
                              Articolul este identificat ca anvelopă și va fi înregistrat direct în <strong>Magazie Anvelope</strong> (cu furnizor, factură și serii individuale/auto-generate), fără a dubla stocul de piese din atelier.
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setForceNonTireOverride(true);
                            setIsImportSerializat(false);
                            setIncludeEcovalor(false);
                            setEcovalorPerBuc(0);
                            if (/anvelop|cauciuc|pneu/i.test(targetCategorie || '')) {
                              setTargetCategorie('Alte');
                              setTargetSubcategorie('');
                            }
                            if (/anvelop|cauciuc|pneu/i.test(targetCategorieDirect || '')) {
                              setTargetCategorieDirect('Alte');
                              setTargetSubcategorieDirect('');
                            }
                          }}
                          className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-morning-100 border border-emerald-300 text-[11px] font-extrabold text-sapphire-900 whitespace-nowrap shrink-0 cursor-pointer transition"
                        >
                          Nu este anvelopă (Piesă standard)
                        </button>
                      </div>
                    )}
                    {/* TAB SELECTOR: IMPORT STANDARD VS CU SERII PER BUCATĂ */}
                    <div className="flex items-center space-x-2 bg-morning-100 p-1.5 rounded-xl border border-morning-200 shrink-0">
                      <button
                        type="button"
                        onClick={() => setIsImportSerializat(false)}
                        className={`flex-1 py-1.5 rounded-lg text-xs font-bold transition ${
                          !isImportSerializat ? 'bg-emerald-600 text-white shadow-xs' : 'text-sage-700 hover:bg-morning-200'
                        }`}
                      >
                         Import Rapid În Vrac
                      </button>

                      <button
                        type="button"
                        onClick={() => setIsImportSerializat(true)}
                        className={`flex-1 py-1.5 rounded-lg text-xs font-bold transition ${
                          isImportSerializat ? 'bg-sapphire-600 text-white shadow-xs' : 'text-sage-700 hover:bg-morning-200'
                        }`}
                      >
                         Import cu Serii / Bucată ({getActiveSerialCount(cantitateDepozitImport)} buc)
                      </button>
                    </div>
                  <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl space-y-1">
                    <p className="font-extrabold text-emerald-950 text-xs truncate" title={importingItem.descrierePiesa}>
                      {importingItem.descrierePiesa}
                    </p>
                    <div className="flex items-center space-x-3 text-[11px] text-emerald-800 font-mono">
                      <span>Cantitate Factură: <b>{importingItem.cantitate} {importingItem.unitateMasura || 'buc'}</b></span>
                      <span>•</span>
                      <span>Preț Unitar: <b>{Number(importingItem.pretUnitar || 0).toLocaleString('ro-RO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} RON</b></span>
                    </div>
                  </div>

                  {/* BANNER RECUNOAȘTERE AUTOMATĂ ARTICOL ÎN STOC DUPĂ COD */}
                  {articolRecunoscutInStoc && (
                    <div className="p-3 bg-blue-50 border-2 border-blue-400 rounded-xl flex items-center justify-between text-xs animate-fade-in shadow-xs">
                      <div>
                        <span className="font-extrabold text-sapphire-900 flex items-center space-x-1.5">
                          <Sparkles className="w-4 h-4 text-sapphire-600" />
                          <span>Articol Identificat în Stoc (Cod: {articolRecunoscutInStoc.codPiesa || articolRecunoscutInStoc.codFurnizor})</span>
                        </span>
                        <p className="text-[11px] text-slate-700 mt-0.5">
                          <b>{articolRecunoscutInStoc.denumire}</b> • Depozit: <b>{depozite.find((d) => d.id === articolRecunoscutInStoc.depozitId)?.nume || 'Depozit'}</b> • Categorie: <b>{articolRecunoscutInStoc.categorie}</b> • Stoc curent: <b>{articolRecunoscutInStoc.stocCurent} {articolRecunoscutInStoc.unitateMasura}</b>
                        </p>
                        <span className="text-[10px] text-emerald-700 font-semibold">
                          ✓ Recepția va păstra loturile de achiziție FIFO în același articol de stoc.
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          if (articolRecunoscutInStoc.depozitId) setTargetDepozitId(articolRecunoscutInStoc.depozitId);
                          if (articolRecunoscutInStoc.categorie) setTargetCategorie(articolRecunoscutInStoc.categorie);
                          if (articolRecunoscutInStoc.subcategorie) setTargetSubcategorie(articolRecunoscutInStoc.subcategorie);
                          if (articolRecunoscutInStoc.observatiiIntern && !observatiiInternPiesa) {
                            setObservatiiInternPiesa(articolRecunoscutInStoc.observatiiIntern);
                          }
                        }}
                        className="px-3 py-1.5 bg-sapphire-600 hover:bg-sapphire-700 text-white rounded-lg font-bold text-xs shadow-xs transition shrink-0 ml-3 cursor-pointer"
                      >
                        Preluare Depozit & Categorie
                      </button>
                    </div>
                  )}

                  {/* CANTITATE DE RECEPȚIONAT ÎN ACEST DEPOZIT (SUPORT IMPORT PARȚIAL / SPLIT) */}
                  <div className="p-3 bg-morning-50 border border-morning-200 rounded-xl space-y-2">
                    <div className="flex items-center justify-between">
                      <label className="text-sage-800 font-bold text-xs flex items-center space-x-1">
                        <span>Cantitate de Recepționat în Depozit: *</span>
                      </label>
                      {(() => {
                        const cantTotala = Number(importingItem.cantitate || 1);
                        const cantProc = Number(importingItem.cantitateProcesata || 0);
                        const cantRamasa = Math.max(0, Number((cantTotala - cantProc).toFixed(4)));
                        return (
                          <span className="text-[11px] font-mono text-sapphire-800 font-bold bg-sapphire-50 border border-sapphire-200 px-2 py-0.5 rounded">
                            Rămas de procesat: <b>{cantRamasa}</b> / {cantTotala} {importingItem.unitateMasura || 'buc'}
                          </span>
                        );
                      })()}
                    </div>
                    <div className="flex items-center space-x-2">
                      <input
                        type="number"
                        step="any"
                        min="0.01"
                        max={Math.max(0, Number((importingItem.cantitate - Number(importingItem.cantitateProcesata || 0)).toFixed(4))) || importingItem.cantitate}
                        required
                        value={cantitateDepozitImport}
                        onChange={(e) => handleCantitateDepozitChange(Number(e.target.value))}
                        className="flex-1 bg-white border border-morning-300 rounded-xl p-2.5 text-sapphire-900 font-mono font-black text-sm focus:ring-2 focus:ring-emerald-500/20"
                      />
                      <span className="px-3 py-2.5 bg-morning-200 border border-morning-300 rounded-xl font-bold text-slate-700 text-xs">
                        {importingItem.unitateMasura || 'buc'}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          const cantProc = Number(importingItem.cantitateProcesata || 0);
                          const cantRamasa = Math.max(0, Number((importingItem.cantitate - cantProc).toFixed(4)));
                          handleCantitateDepozitChange(cantRamasa || 1);
                        }}
                        className="px-2.5 py-2 bg-morning-100 hover:bg-morning-200 border border-morning-300 text-sapphire-700 rounded-xl text-xs font-bold transition cursor-pointer"
                        title="Setează cantitatea maximă rămasă"
                      >
                        Toată Cantitatea
                      </button>
                    </div>
                    <p className="text-[10px] text-sage-600">
                      Dacă recepționați doar o parte din bucăți, restul rămân pe factură pentru alt depozit sau montaj direct pe mașină.
                    </p>
                  </div>

                  {/* NOTĂ INTERNĂ / DESCRIERE */}
                  <div>
                    <label className="text-sage-700 block mb-1 font-bold text-xs flex items-center space-x-1">
                      <span>Notă Internă / Descriere Clarificatoare Piesă (Opțional):</span>
                      <span className="text-[10px] font-normal text-sage-500">(salvată pe articol și căutabilă rapid)</span>
                    </label>
                    <input
                      type="text"
                      value={observatiiInternPiesa}
                      onChange={(e) => setObservatiiInternPiesa(e.target.value)}
                      placeholder="ex: Rulment punte spate, filtru aer secundar, etc."
                      className="w-full bg-morning-100 border border-morning-200 rounded-xl p-2.5 text-sapphire-900 text-xs focus:bg-white transition"
                    />
                  </div>

                  <div>
                    <label className="text-sage-700 block mb-1 font-bold">Selectează Depozit Stoc Target: *</label>
                    <FilterableSelect
                      required
                      value={targetDepozitId}
                      onChange={(e) => {
                        if (e.target.value === 'DIRECT_PE_MASINA') {
                          const isItemTire = isModalTireActive(importingItem, targetCategorie, targetSubcategorie);
                          if (isItemTire) {
                            if (
                              !confirm(
                                'Acest articol este detectat ca anvelopă. Dacă NU este o anvelopă, confirmați pentru a-l aloca ca piesă standard Direct pe Mașină.',
                              )
                            ) {
                              return;
                            }
                            setForceNonTireOverride(true);
                          }
                          setTipDestinatieImport('DIRECT_MASINA');
                          if (comenziDeschiseFlota.length === 0) fetchComenziDeschise();
                        } else {
                          setTargetDepozitId(e.target.value);
                        }
                      }}
                      searchPlaceholder="Caută depozit sau import direct..."
                      className="w-full bg-morning-100 border border-morning-200 rounded-xl p-2.5 text-sapphire-900 font-bold"
                    >
                      {!isModalTireActive(importingItem, targetCategorie, targetSubcategorie) && (
                        <option value="DIRECT_PE_MASINA">
                          🚗 [Import Direct pe Mașină / Comandă de Lucru] (Fără stocare în depozit)
                        </option>
                      )}
                      {depozite.map((d) => (
                        <option key={d.id} value={d.id}>{d.nume} ({d.adresa || 'Atelier'})</option>
                      ))}
                    </FilterableSelect>
                  </div>

              {/* CATEGORIE & SUBCATEGORIE STOC CU CREARE RAPIDĂ */}
              {renderCategoryAndSubcategoryFields('DEPOZIT')}

              {/* SECȚIUNE CONVERSIE AMBALAJ ÎN LITRI / KG (PENTRU ULEIURI, ANTIGEL, LUBRIFIANȚI) */}
              {(Boolean(targetTipLichid) || categoriiStoc.find((c: any) => c.nume === targetCategorie)?.esteFluid || /ulei|lubrifiant|antigel|racire|adblue|lichid/i.test(targetCategorie) || detectFluidPackaging(importingItem.descrierePiesa, importingItem.unitateMasura).detectedVolume !== null) && (
                <div className="p-3.5 bg-gradient-to-br from-amber-500/10 via-emerald-500/5 to-morning-50 border-2 border-amber-300 rounded-2xl space-y-3 shadow-xs">
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <div className="flex items-center space-x-2">
                      <div className="w-7 h-7 rounded-lg bg-amber-100 text-amber-800 flex items-center justify-center shrink-0">
                        <Droplets className="w-4 h-4 text-amber-600" />
                      </div>
                      <div>
                        <h4 className="font-extrabold text-slate-900 text-xs flex items-center space-x-1.5">
                          <span>Conversie Ambalaj în Volum Real</span>
                          <span className="px-1.5 py-0.2 rounded text-[10px] bg-amber-200 text-amber-900 font-bold">Smart Fluid</span>
                        </h4>
                        <p className="text-[11px] text-sage-600">
                          Recepție la litru/kg cu recalculare automată a prețului unitar pentru consum corect la utilaje.
                        </p>
                      </div>
                    </div>
                    <label className="flex items-center space-x-1.5 cursor-pointer text-[11px] font-extrabold text-amber-950 bg-amber-100 hover:bg-amber-200 px-2.5 py-1 rounded-lg border border-amber-300 transition select-none">
                      <input
                        type="checkbox"
                        checked={esteConversieVolum}
                        onChange={(e) => handleToggleConversieVolum(e.target.checked)}
                        className="w-3.5 h-3.5 rounded border-amber-300 text-amber-600 focus:ring-amber-500 cursor-pointer accent-amber-600"
                      />
                      <span>Activează Conversia</span>
                    </label>
                  </div>

                  {esteConversieVolum && (
                    <div className="pt-2 border-t border-amber-200 space-y-2.5 animate-fade-in">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div className="p-2 bg-white/80 border border-morning-200 rounded-xl space-y-1">
                          <span className="text-[10px] text-sage-500 font-bold block uppercase tracking-wider">Factură Furnizor</span>
                          <div className="flex items-baseline space-x-1 font-mono">
                            <span className="text-sm font-black text-slate-900">{importingItem.cantitate}</span>
                            <span className="text-xs font-bold text-slate-600">{importingItem.unitateMasura || 'buc'}</span>
                            <span className="text-xs text-sage-500 ml-1">× {Number(importingItem.pretUnitar || 0).toFixed(2)} RON</span>
                          </div>
                          <div className="text-[10px] text-slate-600">
                            Total linie factură: <b>{(importingItem.valoareFaraTVA || (importingItem.cantitate * (importingItem.pretUnitar || 0))).toFixed(2)} RON</b>
                          </div>
                        </div>

                        <div className="p-2 bg-white/80 border border-morning-200 rounded-xl space-y-1">
                          <label className="text-[10px] text-sage-700 font-bold block uppercase tracking-wider">
                            Volum per Ambalaj / Unitate: *
                          </label>
                          <div className="flex items-center space-x-1.5">
                            <input
                              type="number"
                              min="0.1"
                              step="any"
                              required
                              value={volumAmbalaj}
                              onChange={(e) => handleVolumAmbalajChange(e.target.value)}
                              className="w-24 bg-white border border-amber-300 rounded-lg p-1.5 font-mono font-black text-amber-950 text-xs focus:ring-2 focus:ring-amber-500/20"
                            />
                            <select
                              value={umConversie}
                              onChange={(e) => setUmConversie(e.target.value as any)}
                              className="bg-white border border-morning-200 rounded-lg p-1.5 font-bold text-slate-800 text-xs"
                            >
                              <option value="L">Litri (L)</option>
                              <option value="kg">Kilograme (kg)</option>
                            </select>
                          </div>
                        </div>
                      </div>

                      {/* BUTOANE RAPIDE PRESETĂRI AMBALAJE */}
                      <div className="flex items-center space-x-1.5 flex-wrap gap-y-1 text-[10px]">
                        <span className="text-sage-500 font-semibold">Presetări rapide:</span>
                        {[
                          { label: '5 L', vol: 5, unit: 'L' },
                          { label: '20 L (Canistră)', vol: 20, unit: 'L' },
                          { label: '60 L (Butoiaș)', vol: 60, unit: 'L' },
                          { label: '208 L (Butoi)', vol: 208, unit: 'L' },
                          { label: '1000 L (IBC)', vol: 1000, unit: 'L' },
                          { label: '18 kg (Vaselină)', vol: 18, unit: 'kg' },
                        ].map((preset) => (
                          <button
                            key={preset.label}
                            type="button"
                            onClick={() => {
                              setUmConversie(preset.unit as any);
                              handleVolumAmbalajChange(preset.vol);
                            }}
                            className={`px-2 py-0.5 rounded-lg border font-bold transition cursor-pointer ${
                              Number(volumAmbalaj) === preset.vol && umConversie === preset.unit
                                ? 'bg-amber-600 text-white border-amber-700 shadow-2xs'
                                : 'bg-white text-slate-700 border-morning-200 hover:bg-amber-50 hover:border-amber-300'
                            }`}
                          >
                            {preset.label}
                          </button>
                        ))}
                      </div>

                      {/* REZULTAT FINAL RECALCULAT PENTRU STOC & FIFO */}
                      {(() => {
                        const cFact = Number(importingItem.cantitate || 1);
                        const vNum = parseFloat(String(volumAmbalaj)) || 1;
                        const cantReal = Number((cFact * vNum).toFixed(2));
                        const totVal = Number(importingItem.valoareFaraTVA > 0 ? importingItem.valoareFaraTVA : (cFact * Number(importingItem.pretUnitar || 0)));
                        const pretUnitCalculat = cantReal > 0 ? Number((totVal / cantReal).toFixed(2)) : 0;

                        return (
                          <div className="p-2.5 bg-emerald-50 border border-emerald-300 rounded-xl flex items-center justify-between gap-3 text-xs">
                            <div className="flex items-center space-x-2">
                              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                              <div>
                                <div className="font-extrabold text-emerald-950">
                                  Recepție în Stoc: <span className="font-mono text-emerald-700 text-sm">+{cantReal} {umConversie}</span>
                                </div>
                                <div className="text-[11px] text-emerald-800">
                                  Calculat: {cFact} {importingItem.unitateMasura || 'buc'} × {vNum} {umConversie}/buc
                                </div>
                              </div>
                            </div>

                            <div className="text-right shrink-0">
                              <div className="font-extrabold text-emerald-950 font-mono text-sm">
                                {pretUnitCalculat.toFixed(2)} RON / {umConversie}
                              </div>
                              <div className="text-[10px] text-emerald-700 font-semibold">
                                (Preț recalculat pe {umConversie})
                              </div>
                            </div>
                          </div>
                        );
                      })()}
                    </div>
                  )}
                </div>
              )}

              {/* NOTIFICARE CONSOLIDARE FLUIDE & LOTURI FIFO */}
              {(() => {
                const cFact = Number(importingItem.cantitate || 1);
                const vNum = parseFloat(String(volumAmbalaj)) || 1;
                const cantIntrare = esteConversieVolum ? Number((cFact * vNum).toFixed(2)) : cFact;
                const umIntrare = esteConversieVolum ? umConversie : (importingItem.unitateMasura || 'L');
                const pretIntrare = Number(pretUnitarImport || 0).toFixed(2);

                if (articolConsolidareExistent) {
                  return (
                    <div className="px-3 py-2 bg-emerald-50/90 border border-emerald-300 rounded-xl flex items-center justify-between text-xs text-emerald-900">
                      <div className="flex items-center space-x-2 truncate">
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                        <span className="truncate">
                          Consolidare în stoc existent: <strong>{articolConsolidareExistent.denumire}</strong>
                        </span>
                      </div>
                      <span className="text-[11px] font-mono font-bold text-emerald-800 shrink-0 ml-2">
                        Stoc: {articolConsolidareExistent.stocCurent} {articolConsolidareExistent.unitateMasura}
                      </span>
                    </div>
                  );
                }

                return null;
              })()}

              <div>
                <label className="text-sage-700 block mb-1 font-bold">Cod Articol în Stoc (Cod furnizor sau intern): *</label>
                <input
                  required
                  value={codArticolCalculat}
                  onChange={(e) => setCodArticolCalculat(e.target.value)}
                  className="w-full bg-morning-100 border border-morning-200 rounded-xl p-2.5 text-sapphire-900 font-mono font-bold"
                />
              </div>

              {/* SECȚIUNE SERII INDIVIDUALE DACĂ ESTE ACTIVAT IMPORTUL SERIALIZAT */}
              {isImportSerializat ? (() => {
                const activeSeriiCount = getActiveSerialCount(cantitateDepozitImport);
                const displayedSerii = Array.from({ length: activeSeriiCount }, (_, idx) => {
                  const existing = seriiList[idx];
                  if (existing) return existing;
                  return {
                    id: idx + 1,
                    serie: `${codArticolCalculat || 'SN'}-${String(idx + 1).padStart(2, '0')}`,
                    dot: '',
                  };
                });
                return (
                <div className="p-3.5 bg-gradient-to-br from-sapphire-50/90 via-morning-50 to-morning-50 border border-sapphire-300 rounded-2xl space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center space-x-2">
                      <Tag className="w-4 h-4 text-sapphire-600" />
                      <p className="font-extrabold text-sapphire-900 text-xs">
                        Serii Unice per Bucată ({activeSeriiCount} {activeSeriiCount === 1 ? 'bucată de recepționat' : 'bucăți de recepționat'})
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const prefix = codArticolCalculat || 'SN';
                        const timestamp = Date.now().toString().slice(-4);
                        setSeriiList(
                          displayedSerii.map((s, idx) => ({
                            ...s,
                            serie: `${prefix}-${timestamp}-${String(idx + 1).padStart(2, '0')}`,
                            dot: s.dot || 'DOT-2026',
                          }))
                        );
                      }}
                      className="text-[11px] font-bold text-sapphire-700 hover:text-sapphire-900 bg-white border border-sapphire-200 px-2 py-1 rounded-lg shadow-2xs transition"
                    >
                      Generează Serii Automate
                    </button>
                  </div>

                  <p className="text-[11px] text-sage-700 font-medium">
                    {isModalTireActive(importingItem, targetCategorie, targetSubcategorie)
                      ? 'Introduceți seria fizică / codul DOT pentru fiecare bucată. Anvelopele vor fi înregistrate direct în Magazie Anvelope (nu în stocul de piese atelier) și pot fi montate din Harta Axe.'
                      : 'Introduceți seria fizică / codul de bare pentru fiecare bucată serializată cu garanție.'}
                  </p>

                  <div className="space-y-2 max-h-52 overflow-y-auto pr-1">
                    {displayedSerii.map((item, index) => (
                      <div key={item.id} className="p-2.5 bg-white border border-morning-200 rounded-xl flex items-center space-x-2 shadow-2xs">
                        <span className="w-6 h-6 rounded-lg bg-sapphire-100 text-sapphire-900 font-mono font-black text-[10px] flex items-center justify-center shrink-0">
                          #{index + 1}
                        </span>
                        <div className="flex-1">
                          <label className="text-[10px] text-sage-600 font-bold block">Serie Unică (SN):</label>
                          <input
                            type="text"
                            required
                            value={item.serie}
                            onChange={(e) => {
                              const updated = [...displayedSerii];
                              updated[index] = { ...updated[index], serie: e.target.value };
                              setSeriiList((prev) => {
                                const merged = prev.length > updated.length ? [...prev] : [...updated];
                                merged[index] = updated[index];
                                return merged;
                              });
                            }}
                            className="w-full bg-morning-100 border border-morning-200 rounded-lg p-1.5 font-mono font-bold text-sapphire-900 text-xs"
                          />
                        </div>
                        <div className="w-32">
                          <label className="text-[10px] text-sage-600 font-bold block">DOT / Garanție:</label>
                          <input
                            type="text"
                            value={item.dot}
                            onChange={(e) => {
                              const updated = [...displayedSerii];
                              updated[index] = { ...updated[index], dot: e.target.value };
                              setSeriiList((prev) => {
                                const merged = prev.length > updated.length ? [...prev] : [...updated];
                                merged[index] = updated[index];
                                return merged;
                              });
                            }}
                            placeholder="DOT-2026"
                            className="w-full bg-morning-100 border border-morning-200 rounded-lg p-1.5 font-mono text-sapphire-900 text-xs"
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
                );
              })() : (
                /* SECȚIUNE GARANȚIE PRODUCĂTOR SIMPLĂ */
                <div className="p-3 bg-sapphire-50/70 border border-sapphire-200 rounded-xl space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center space-x-1.5">
                      <ShieldCheck className="w-4 h-4 text-sapphire-600" />
                      <label className="text-sapphire-900 font-extrabold text-xs cursor-pointer select-none">
                        Garanție Producător / Componentă Serializată
                      </label>
                    </div>
                    <label className="flex items-center space-x-1.5 cursor-pointer text-[11px] font-extrabold text-sapphire-900 bg-sapphire-100 hover:bg-sapphire-200 px-2.5 py-1 rounded-lg border border-sapphire-300 transition select-none">
                      <input
                        type="checkbox"
                        checked={areGarantieProducator}
                        onChange={(e) => setAreGarantieProducator(e.target.checked)}
                        className="w-3.5 h-3.5 rounded border-sapphire-300 text-sapphire-600 focus:ring-sapphire-500 cursor-pointer accent-sapphire-600"
                      />
                      <span>Înregistrează Garanție</span>
                    </label>
                  </div>

                  {areGarantieProducator && (
                    <div className="pt-2 border-t border-sapphire-200/80 space-y-2 animate-fade-in">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <div>
                          <label className="text-sage-700 font-bold text-[11px] block mb-1">Durată Garanție (Luni):</label>
                          <input
                            type="number"
                            min="1"
                            max="120"
                            value={durataGarantieLuni}
                            onChange={(e) => setDurataGarantieLuni(Number(e.target.value))}
                            className="w-full bg-white border border-morning-200 rounded-xl p-2 text-sapphire-900 font-bold font-mono text-xs"
                          />
                        </div>
                        <div>
                          <label className="text-sage-700 font-bold text-[11px] block mb-1">Limită Rulaj Garanție (km / ore):</label>
                          <input
                            type="number"
                            step="100"
                            value={durataGarantieKm}
                            onChange={(e) => setDurataGarantieKm(Number(e.target.value))}
                            className="w-full bg-white border border-morning-200 rounded-xl p-2 text-sapphire-900 font-bold font-mono text-xs"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="text-sage-700 font-bold text-[11px] block mb-1">
                          Serie Unică (SN) Piesă (Opțional):
                        </label>
                        <input
                          type="text"
                          placeholder="Lăsați liber pentru generare automată din cod și factură..."
                          value={serieUnicaCustom}
                          onChange={(e) => setSerieUnicaCustom(e.target.value)}
                          className="w-full bg-white border border-morning-200 rounded-xl p-2 text-sapphire-900 font-mono text-xs"
                        />
                      </div>

                      <p className="text-[10px] text-sapphire-800 font-medium">
                         Componenta va fi adăugată automat în registrul <b>Garanții Componente</b> (Gestiune Stocuri), monitorizată la montajul pe utilaj.
                      </p>
                    </div>
                  )}
                </div>
              )}

              {/* PREȚ UNITAR DE INTRARE ÎN STOC & OPȚIUNE GARANȚIE GRATUITĂ */}
              <div className="p-3 bg-purple-500/5 border border-purple-500/20 rounded-xl space-y-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center space-x-1.5 flex-wrap">
                    <label className="text-sage-700 font-bold text-xs">
                      Preț Unitar de Intrare în Stoc (RON / {esteConversieVolum ? umConversie : (importingItem.unitateMasura || 'buc')}):
                    </label>
                    {esteConversieVolum && (
                      <span className="text-[10px] text-amber-700 font-bold bg-amber-100 border border-amber-200 px-1.5 py-0.5 rounded-md">
                        Recalculat pe {umConversie}
                      </span>
                    )}
                  </div>
                  <label className="flex items-center space-x-1.5 cursor-pointer text-[11px] font-extrabold text-purple-900 bg-purple-100 hover:bg-purple-200 px-2.5 py-1 rounded-lg border border-purple-300 transition select-none">
                    <input
                      type="checkbox"
                      checked={isGarantieGratuita}
                      onChange={(e) => {
                        setIsGarantieGratuita(e.target.checked);
                        recomputeImportPret({ isFree: e.target.checked });
                      }}
                      className="w-3.5 h-3.5 rounded border-purple-300 text-purple-600 focus:ring-purple-500 cursor-pointer accent-purple-600"
                    />
                    <span>Garanție Gratuită (0 RON)</span>
                  </label>
                </div>

                {!isGarantieGratuita && ecovalorPerBuc > 0 && (
                  <div className="p-2.5 bg-emerald-50 border border-emerald-300 rounded-xl flex items-start justify-between gap-2">
                    <label className="flex items-start space-x-2 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={includeEcovalor}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          setIncludeEcovalor(checked);
                          recomputeImportPret({ ecoOn: checked });
                        }}
                        className="mt-0.5 w-3.5 h-3.5 rounded border-emerald-400 text-emerald-600 focus:ring-emerald-500 cursor-pointer accent-emerald-600"
                      />
                      <div className="text-[11px] leading-tight">
                        <span className="font-extrabold text-emerald-950 block">
                          Include automat ECOVALOARE (+{ecovalorPerBuc.toLocaleString('ro-RO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} RON/buc)
                        </span>
                        <span className="text-emerald-800 font-mono">
                          Anvelopă {Number(importingItem.pretUnitar || 0).toLocaleString('ro-RO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} + Ecovalor {ecovalorPerBuc.toLocaleString('ro-RO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} = <b>{Number((Number(importingItem.pretUnitar || 0) + ecovalorPerBuc).toFixed(2)).toLocaleString('ro-RO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} RON/buc</b>
                        </span>
                      </div>
                    </label>
                  </div>
                )}

                {!isGarantieGratuita && extraFeeInfo.feeTotal > 0 && (
                  <div className="p-2.5 bg-cyan-50 border border-cyan-300 rounded-xl flex items-start justify-between gap-2">
                    <label className="flex items-start space-x-2 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={includeCostSuplimentar}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          setIncludeCostSuplimentar(checked);
                          recomputeImportPret({ feeOn: checked });
                        }}
                        className="mt-0.5 w-3.5 h-3.5 rounded border-cyan-400 text-cyan-600 focus:ring-cyan-500 cursor-pointer accent-cyan-600"
                      />
                      <div className="text-[11px] leading-tight">
                        <span className="font-extrabold text-cyan-950 block">
                          Include cost suplimentar: {extraFeeInfo.feeItems.map((f: any) => f.descrierePiesa).join(' + ')} (+{extraFeeInfo.feeTotal.toLocaleString('ro-RO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} RON total)
                        </span>
                        <span className="text-cyan-800 font-mono">
                          +{extraFeeInfo.feePerInvoiceUnit.toLocaleString('ro-RO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} RON/{importingItem.unitateMasura || 'buc'} adăugat în prețul de intrare în stoc
                        </span>
                      </div>
                    </label>
                  </div>
                )}

                {!isGarantieGratuita ? (
                  <input
                    type="number"
                    step="0.0001"
                    required
                    value={pretUnitarImport}
                    onChange={(e) => setPretUnitarImport(Number(e.target.value))}
                    className="w-full bg-white border border-morning-200 rounded-xl p-2.5 text-sapphire-900 font-bold font-mono text-xs focus:ring-2 focus:ring-sapphire-500/20"
                  />
                ) : (
                  <p className="text-[11px] text-purple-800 font-medium italic">
                    Articolul va fi introdus în stoc cu preț de 0 RON (nu va încărca costurile flotei).
                  </p>
                )}
              </div>
            </div>
          ) : (
            /* RAMURA DIRECT PE MAȘINĂ (FĂRĂ STOCARE ÎN DEPOZIT) */
            <div className="space-y-4">
              {/* SUMAR TÉTEL FEJLÉC */}
              <div className="p-3 bg-sapphire-50 border border-sapphire-200 rounded-xl space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] uppercase font-black tracking-wider text-sapphire-800 bg-sapphire-100 px-2 py-0.5 rounded">
                    Piesă din Factură pentru Montaj Direct pe Utilaj
                  </span>
                  <span className="text-[11px] font-mono text-sapphire-900 font-bold truncate max-w-[280px]">
                    Factură: {selectedFactura?.numarFactura || 'N/A'} • {selectedFactura?.numeVanzator || ''}
                  </span>
                </div>
                <p className="font-extrabold text-sapphire-950 text-xs truncate" title={importingItem.descrierePiesa}>
                  {importingItem.descrierePiesa}
                </p>
                <div className="flex items-center space-x-3 text-[11px] text-sapphire-800 font-mono">
                  <span>Cantitate Facturată: <b>{importingItem.cantitate} {importingItem.unitateMasura || 'buc'}</b></span>
                  <span>•</span>
                  <span>Preț Unitar: <b>{Number(importingItem.pretUnitar || 0).toLocaleString('ro-RO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} RON</b></span>
                </div>
              </div>

              {/* PASUL 1: SELECTARE UTILAJ / VEHICUL FIRST (COMBOBOX UNIC CU FILTRU ACTIV) */}
              <div className="p-3.5 bg-gradient-to-br from-sapphire-50/70 to-morning-50 border border-sapphire-200 rounded-2xl space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-black text-sapphire-950 uppercase tracking-wider flex items-center space-x-1.5">
                    <Truck className="w-4 h-4 text-sapphire-600" />
                    <span>Pasul 1: Selectează Utilajul / Vehiculul din Flotă *</span>
                  </span>
                  <span className="text-[11px] text-sage-600 font-bold">
                    {vehiculeFlota.length} utilaje în listă
                  </span>
                </div>

                <SearchableCombobox
                  options={vehiculComboboxOptions}
                  value={selectedVehiculId}
                  onChange={handleSelectVehiculDirect}
                  placeholder="Scrie nr. înmatriculare, nr. intern, marcă sau categorie (ex. CV06, Volvo, Excavator)..."
                  emptyText="Niciun utilaj nu corespunde filtrului."
                  pinnedFilterLabel="Comandă deschisă"
                  required
                />
              </div>

              {/* DETECȚIE AUTOMATĂ COMANDĂ DESCHISĂ PE VEHICULUL SELECTAT */}
              {selectedVehiculId && (() => {
                const openOrdersForVeh = comenziDeschiseFlota.filter((c) => c.vehiculId === selectedVehiculId);
                const veh = vehiculeFlota.find((v) => v.id === selectedVehiculId);

                if (openOrdersForVeh.length > 0) {
                  return (
                    <div className="p-3.5 bg-amber-50 border-2 border-amber-300 rounded-2xl space-y-3 animate-fade-in shadow-xs">
                      <div className="flex items-start space-x-2.5">
                        <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                        <div className="flex-1 text-xs">
                          <p className="font-extrabold text-amber-950">
                            Vehiculul {veh?.numarIntern} ({veh?.numarInmatriculare}) are DEJA {openOrdersForVeh.length === 1 ? 'o comandă deschisă' : `${openOrdersForVeh.length} comenzi deschise`} în atelier!
                          </p>
                          <p className="text-amber-900 text-[11px] mt-0.5">
                            Cum doriți să procedați cu această piesă?
                          </p>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            setModAlocareMasina('EXISTENTA');
                            if (!selectedComandaLucruId && openOrdersForVeh.length > 0) {
                              setSelectedComandaLucruId(openOrdersForVeh[0].id);
                            }
                          }}
                          className={`p-2.5 rounded-xl border text-left transition flex flex-col justify-between cursor-pointer ${
                            modAlocareMasina === 'EXISTENTA'
                              ? 'bg-white border-emerald-500 ring-2 ring-emerald-500/20 shadow-xs'
                              : 'bg-white/70 border-amber-200 text-sage-700 hover:bg-white'
                          }`}
                        >
                          <div className="flex items-center space-x-2">
                            <CheckCircle2 className={`w-4 h-4 ${modAlocareMasina === 'EXISTENTA' ? 'text-emerald-600' : 'text-sage-500'}`} />
                            <span className="font-extrabold text-xs text-emerald-950">1. Pe Comandă Deschisă Existentă (Recomandat)</span>
                          </div>
                          <p className="text-[11px] text-emerald-800 mt-1">
                            Adaugă piesa direct pe devizul activ deschis în atelier, fără a crea o comandă nouă.
                          </p>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setModAlocareMasina('NOUA');
                            setForceNewComanda(true);
                          }}
                          className={`p-2.5 rounded-xl border text-left transition flex flex-col justify-between cursor-pointer ${
                            modAlocareMasina === 'NOUA'
                              ? 'bg-white border-sapphire-500 ring-2 ring-sapphire-500/20 shadow-xs'
                              : 'bg-white/70 border-amber-200 text-sage-700 hover:bg-white'
                          }`}
                        >
                          <div className="flex items-center space-x-2">
                            <Plus className={`w-4 h-4 ${modAlocareMasina === 'NOUA' ? 'text-sapphire-600' : 'text-sage-500'}`} />
                            <span className="font-extrabold text-xs text-sapphire-950">2. Deschide o Comandă NOUĂ</span>
                          </div>
                          <p className="text-[11px] text-sapphire-800 mt-1">
                            Generează o comandă nouă de lucru separată pentru această intervenție.
                          </p>
                        </button>
                      </div>

                      {modAlocareMasina === 'EXISTENTA' && (
                        <div className="pt-2 border-t border-amber-200 space-y-2">
                          {openOrdersForVeh.length > 1 ? (
                            <div>
                              <label className="text-amber-950 font-bold block mb-1 text-[11px]">
                                Alegeți comanda deschisă pe care adăugați piesa:
                              </label>
                              <FilterableSelect
                                value={selectedComandaLucruId}
                                onChange={(e) => setSelectedComandaLucruId(e.target.value)}
                                searchPlaceholder="Caută comandă de lucru / mecanic..."
                                className="w-full bg-white border border-amber-300 rounded-lg p-2 font-bold text-xs text-slate-800"
                              >
                                {openOrdersForVeh.map((c) => (
                                  <option key={c.id} value={c.id}>
                                    {c.numarComanda} — Mecanic: {c.mecanicResponsabil} (Deschisă: {new Date(c.dataDeschidere).toLocaleDateString('ro-RO')}) [{c.stare}]
                                  </option>
                                ))}
                              </FilterableSelect>
                            </div>
                          ) : (
                            <div className="p-2 bg-emerald-100/70 border border-emerald-300 rounded-lg flex items-center justify-between text-xs text-emerald-950 font-medium">
                              <span>
                                Comandă activă: <b className="font-mono">{openOrdersForVeh[0].numarComanda}</b> • Mecanic: <b>{openOrdersForVeh[0].mecanicResponsabil}</b> ({new Date(openOrdersForVeh[0].dataDeschidere).toLocaleDateString('ro-RO')})
                              </span>
                              <span className="px-2 py-0.5 rounded bg-emerald-600 text-white text-[10px] font-black">
                                {openOrdersForVeh[0].stare}
                              </span>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                } else {
                  return (
                    <div className="p-3 bg-emerald-50/80 border border-emerald-200 rounded-xl flex items-center space-x-2 text-xs text-emerald-900 animate-fade-in">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span>
                        Utilajul {veh?.numarIntern} ({veh?.numarInmatriculare}) nu are comenzi deschise în acest moment. Se va deschide o comandă de lucru nouă.
                      </span>
                    </div>
                  );
                }
              })()}

              {/* PASUL 2: DETALII COMANDĂ DE LUCRU & MONTAJ */}
              <div className="p-3.5 bg-morning-100 border border-morning-200 rounded-2xl space-y-3">
                <span className="text-xs font-black text-sapphire-950 uppercase tracking-wider block">
                  Pasul 2: Parametri Comandă de Lucru & Mecanici
                </span>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {/* DATA COMANDA DE LUCRU (EDITABILĂ) */}
                  <div>
                    <label className="text-sage-700 block mb-1 font-bold text-xs flex items-center space-x-1">
                      <Calendar className="w-3.5 h-3.5 text-sapphire-600" />
                      <span>Data Deschidere Comandă de Lucru: *</span>
                    </label>
                    <input
                      type="date"
                      required
                      value={dataComandaDirect}
                      onChange={(e) => setDataComandaDirect(e.target.value)}
                      className="w-full bg-white border border-morning-300 rounded-xl p-2.5 text-sapphire-900 font-bold text-xs focus:ring-2 focus:ring-sapphire-500/20"
                    />
                    <span className="text-[10px] text-sage-500 block mt-0.5">
                      Puteți alege data reală a intervenției dacă înregistrați comanda retroactiv.
                    </span>
                  </div>

                  {/* INDEX CONTOR (OPȚIONAL) */}
                  <div>
                    <label className="text-sage-700 block mb-1 font-bold text-xs">
                      Index Contor la Montaj ({vehiculeFlota.find((v) => v.id === selectedVehiculId)?.tipMasurare || 'KM/mTH'}):
                      <span className="font-normal text-sage-500 ml-1">(Opțional)</span>
                    </label>
                    <input
                      type="number"
                      value={valoareContorDirectText}
                      onChange={(e) => setValoareContorDirectText(e.target.value)}
                      placeholder="Lăsați gol dacă nu este cunoscut..."
                      className="w-full bg-white border border-morning-300 rounded-xl p-2.5 text-sapphire-900 font-bold font-mono text-xs focus:ring-2 focus:ring-sapphire-500/20"
                    />
                    <span className="text-[10px] text-sage-500 block mt-0.5">
                      Opțional, nu blochează înregistrarea comenzii.
                    </span>
                  </div>
                </div>

                {/* SELECTOR MULTIPLU MECANICI */}
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-sage-700 font-bold text-xs flex items-center space-x-1.5">
                      <Wrench className="w-3.5 h-3.5 text-sapphire-600" />
                      <span>Mecanici Responsabili (Selecție Multiplă): *</span>
                    </label>
                    <span className="text-[11px] text-sapphire-700 font-bold">
                      {selectedMecaniciList.length} selectat{selectedMecaniciList.length > 1 ? 'i' : ''}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5 p-2 bg-white border border-morning-300 rounded-xl min-h-[42px] items-center">
                    {optiuniMecanici.map((mec) => {
                      const isSel = selectedMecaniciList.includes(mec);
                      return (
                        <button
                          key={mec}
                          type="button"
                          onClick={() => toggleMecanicDirect(mec)}
                          className={`px-2.5 py-1 rounded-lg text-xs font-bold transition flex items-center space-x-1 cursor-pointer select-none ${
                            isSel
                              ? 'bg-sapphire-600 text-white shadow-xs'
                              : 'bg-morning-100 text-slate-700 hover:bg-morning-200 border border-morning-200'
                          }`}
                        >
                          {isSel ? <Check className="w-3.5 h-3.5" /> : null}
                          <span>{mec}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* CATEGORIE & SUBCATEGORIE DIRECT PE MAȘINĂ (CU CREARE RAPIDĂ ÎN BAZA DE DATE) */}
                {renderCategoryAndSubcategoryFields('DIRECT')}
              </div>

              {/* PASUL 3: CANTITATE, PREȚ & NOTE */}
              <div className="p-3.5 bg-white border border-morning-200 rounded-2xl space-y-3">
                <span className="text-xs font-black text-sapphire-950 uppercase tracking-wider block">
                  Pasul 3: Cantitate Alocată & Notă Piesă
                </span>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-sage-700 font-bold text-xs">
                        Cantitate Montată pe Utilaj: *
                      </label>
                      {(() => {
                        const cTot = Number(importingItem.cantitate || 1);
                        const cProc = Number(importingItem.cantitateProcesata || 0);
                        const cRamasa = Math.max(0, Number((cTot - cProc).toFixed(4)));
                        return (
                          <span className="text-[10px] font-mono text-sapphire-800 font-bold bg-sapphire-50 border border-sapphire-200 px-1.5 py-0.5 rounded">
                            Rămas: <b>{cRamasa}</b> / {cTot} {importingItem.unitateMasura || 'buc'}
                          </span>
                        );
                      })()}
                    </div>
                    <div className="flex items-center space-x-1.5">
                      <input
                        type="number"
                        step="any"
                        min="0.01"
                        max={Math.max(0, Number((importingItem.cantitate - Number(importingItem.cantitateProcesata || 0)).toFixed(4))) || importingItem.cantitate}
                        required
                        value={cantitateAlocata}
                        onChange={(e) => setCantitateAlocata(Number(e.target.value))}
                        className="w-full bg-morning-100 border border-morning-200 rounded-xl p-2.5 text-sapphire-900 font-bold font-mono text-xs focus:bg-white transition"
                      />
                      <span className="px-3 py-2 bg-morning-100 border border-morning-200 rounded-xl font-bold text-slate-700 text-xs shrink-0">
                        {importingItem.unitateMasura || 'buc'}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          const cProc = Number(importingItem.cantitateProcesata || 0);
                          const cRamasa = Math.max(0, Number((importingItem.cantitate - cProc).toFixed(4)));
                          setCantitateAlocata(cRamasa || 1);
                        }}
                        className="px-2.5 py-2 bg-morning-100 hover:bg-morning-200 border border-morning-300 text-sapphire-700 rounded-xl text-xs font-bold transition shrink-0 cursor-pointer"
                        title="Setează cantitatea maximă rămasă"
                      >
                        Toată
                      </button>
                    </div>
                    <span className="text-[10px] text-sage-500 block mt-0.5">
                      Puteți monta o cantitate parțială, restul rămâne disponibil pe factură.
                    </span>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-sage-700 font-bold text-xs">Preț Unitar Achiziție:</label>
                      <label className="flex items-center space-x-1 cursor-pointer text-[10px] font-bold text-purple-900">
                        <input
                          type="checkbox"
                          checked={isGarantieGratuita}
                          onChange={(e) => {
                            setIsGarantieGratuita(e.target.checked);
                            recomputeImportPret({ isFree: e.target.checked });
                          }}
                          className="w-3 h-3 rounded accent-purple-600"
                        />
                        <span>0 RON (Garanție)</span>
                      </label>
                    </div>
                    {!isGarantieGratuita && extraFeeInfo.feeTotal > 0 && (
                      <label className="flex items-center space-x-1.5 mb-1.5 p-1.5 bg-cyan-50 border border-cyan-300 rounded-lg cursor-pointer text-[10px] font-bold text-cyan-950">
                        <input
                          type="checkbox"
                          checked={includeCostSuplimentar}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            setIncludeCostSuplimentar(checked);
                            recomputeImportPret({ feeOn: checked });
                          }}
                          className="w-3 h-3 rounded accent-cyan-600 shrink-0"
                        />
                        <span className="truncate" title={extraFeeInfo.feeItems.map((f: any) => f.descrierePiesa).join(' + ')}>
                          Include {extraFeeInfo.feeItems.map((f: any) => f.descrierePiesa).join(' + ')} (+{extraFeeInfo.feePerInvoiceUnit.toFixed(2)} RON/buc)
                        </span>
                      </label>
                    )}
                    <div className="flex items-center space-x-1.5">
                      <input
                        type="number"
                        step="0.0001"
                        disabled={isGarantieGratuita}
                        value={pretUnitarImport}
                        onChange={(e) => setPretUnitarImport(Number(e.target.value))}
                        className="w-full bg-morning-100 border border-morning-200 rounded-xl p-2.5 text-sapphire-900 font-bold font-mono text-xs disabled:opacity-50 focus:bg-white transition"
                      />
                      <span className="px-3 py-2 bg-morning-100 border border-morning-200 rounded-xl font-bold text-slate-700 text-xs shrink-0">
                        RON
                      </span>
                    </div>
                    <span className="text-[10px] text-sage-500 block mt-0.5">
                      Cost total alocat: <b>{(Number(cantitateAlocata || 0) * Number(pretUnitarImport || 0)).toFixed(2)} RON</b>
                    </span>
                  </div>
                </div>

                {/* NOTĂ INTERNĂ / DESCRIERE */}
                <div>
                  <label className="text-sage-700 block mb-1 font-bold text-xs flex items-center space-x-1">
                    <span>Notă Internă / Descriere Clarificatoare Piesă (Opțional):</span>
                    <span className="text-[10px] font-normal text-sage-500">(salvată pe deviz și căutabilă)</span>
                  </label>
                  <input
                    type="text"
                    value={observatiiInternPiesa}
                    onChange={(e) => setObservatiiInternPiesa(e.target.value)}
                    placeholder="ex: Rulment roată punte spate, curea alternator 6PK..."
                    className="w-full bg-morning-100 border border-morning-200 rounded-xl p-2.5 text-sapphire-900 text-xs focus:bg-white transition"
                  />
                </div>

                {/* DESCRIERE INTERVENȚIE / DEFECȚIUNE (OPȚIONAL) */}
                <div>
                  <label className="text-sage-700 block mb-1 font-bold text-xs">Descriere Intervenție / Motiv Înlocuire (Opțional):</label>
                  <input
                    type="text"
                    value={observatiiComanda}
                    onChange={(e) => setObservatiiComanda(e.target.value)}
                    placeholder="ex: Înlocuire piesă uzată constatată la revizie..."
                    className="w-full bg-morning-100 border border-morning-200 rounded-xl p-2.5 text-sapphire-900 text-xs font-medium focus:bg-white transition"
                  />
                </div>

                {/* SINCRONIZARE AUTOMATĂ ULEIURI & FLUIDE (CÂND ARTICOLUL ESTE LUBRIFIANT / ANTIGEL / ADBLUE) */}
                {(() => {
                  const isNonF = /\b(filtru|filter|senzor|vas\s+expansiune|furtun|pompa|bec|vopsea|spray|spuma|degresant|sapun|taxa)\b/i.test(importingItem?.descrierePiesa || '');
                  const isF = !isNonF && (
                    /lubrifian|ulei|antigel|adblue|racire|vaselin/i.test(targetCategorieDirect || '') ||
                    /\b(ulei|antigel|adblue|hlp|10w40|15w40|5w30|5w40|80w90|75w90|atf)\b/i.test(importingItem?.descrierePiesa || '')
                  );
                  if (!isF) return null;
                  const pkg = detectFluidPackaging(importingItem?.descrierePiesa, importingItem?.unitateMasura);
                  const realVol = esteConversieVolum && Number(volumAmbalaj) > 0
                    ? Number((Number(cantitateAlocata || 0) * Number(volumAmbalaj)).toFixed(2))
                    : pkg.detectedVolume && pkg.detectedVolume > 0
                    ? Number((Number(cantitateAlocata || 0) * pkg.detectedVolume).toFixed(2))
                    : Number(cantitateAlocata || 0);

                  return (
                    <div className="p-3 bg-sapphire-50 border border-sapphire-200 rounded-xl space-y-2 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-extrabold text-sapphire-900 flex items-center space-x-1.5">
                          <Droplets className="w-4 h-4 text-sapphire-600" />
                          <span>Sincronizare Uleiuri &amp; Fluide ({realVol} {pkg.detectedUnit || 'L'} echivalent real)</span>
                        </span>
                        <div className="flex items-center space-x-1.5">
                          <button
                            type="button"
                            onClick={() => setTipOperatiuneFluidDirect('SCHIMB_ULEI')}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition ${
                              tipOperatiuneFluidDirect === 'SCHIMB_ULEI'
                                ? 'bg-sapphire-600 text-white border-sapphire-700'
                                : 'bg-white text-sapphire-900 border-morning-300'
                            }`}
                          >
                            Schimb Complet (resetează normă)
                          </button>
                          <button
                            type="button"
                            onClick={() => setTipOperatiuneFluidDirect('COMPLETARE_ULEI')}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition ${
                              tipOperatiuneFluidDirect === 'COMPLETARE_ULEI'
                                ? 'bg-amber-600 text-white border-amber-700'
                                : 'bg-white text-sapphire-900 border-morning-300'
                            }`}
                          >
                            Completare (Top-up)
                          </button>
                        </div>
                      </div>
                      <p className="text-[11px] text-sage-700">
                        La finalizarea comenzii, consumul de <strong>{realVol} {pkg.detectedUnit || 'L'}</strong> se înregistrează automat în registrul <strong>Uleiuri &amp; Fluide</strong> și actualizează contorul utilajului.
                      </p>
                    </div>
                  );
                })()}

                {/* FINALIZARE IMEDIATĂ */}
                <label className="flex items-center space-x-2.5 p-3 bg-emerald-50/80 border border-emerald-200 rounded-xl cursor-pointer hover:bg-emerald-50 transition">
                  <input
                    type="checkbox"
                    checked={autoFinalizeComanda}
                    onChange={(e) => setAutoFinalizeComanda(e.target.checked)}
                    className="w-4 h-4 rounded text-emerald-600 focus:ring-emerald-500 cursor-pointer accent-emerald-600 shrink-0"
                  />
                  <div className="text-xs">
                    <span className="font-extrabold text-emerald-950 block">Finalizează Comanda Imediat (Reparație Finalizată)</span>
                    <span className="text-[11px] text-emerald-800">
                      Bifați dacă piesa a fost deja montată și doriți închiderea imediată a comenzii cu decontarea costului pe mașină.
                    </span>
                  </div>
                </label>

                {/* GARANȚIE PIESĂ OPȚIONALĂ */}
                <div className="pt-2 border-t border-morning-100 space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center space-x-1.5">
                      <ShieldCheck className="w-4 h-4 text-sapphire-600" />
                      <span className="font-extrabold text-xs text-sapphire-900">Înregistrare Garanție & Serie Unică Piesă</span>
                    </div>
                    <label className="flex items-center space-x-1.5 cursor-pointer text-[11px] font-bold text-sapphire-900 bg-sapphire-50 px-2.5 py-1 rounded-lg border border-sapphire-200">
                      <input
                        type="checkbox"
                        checked={areGarantieProducator}
                        onChange={(e) => setAreGarantieProducator(e.target.checked)}
                        className="w-3.5 h-3.5 rounded accent-sapphire-600"
                      />
                      <span>Activează Garanție</span>
                    </label>
                  </div>

                  {areGarantieProducator && (
                    <div className="p-3 bg-sapphire-50/60 border border-sapphire-200 rounded-xl space-y-2 animate-fade-in">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <div>
                          <label className="text-[10px] text-sage-700 font-bold block mb-0.5">Durată Garanție (Luni):</label>
                          <input
                            type="number"
                            min="1"
                            value={durataGarantieLuni}
                            onChange={(e) => setDurataGarantieLuni(Number(e.target.value))}
                            className="w-full bg-white border border-morning-200 rounded-lg p-1.5 text-xs font-mono font-bold"
                          />
                        </div>
                        <div>
                          <label className="text-[10px] text-sage-700 font-bold block mb-0.5">Limită Rulaj Garanție (km/ore):</label>
                          <input
                            type="number"
                            step="100"
                            value={durataGarantieKm}
                            onChange={(e) => setDurataGarantieKm(Number(e.target.value))}
                            className="w-full bg-white border border-morning-200 rounded-lg p-1.5 text-xs font-mono font-bold"
                          />
                        </div>
                      </div>
                      <div>
                        <label className="text-[10px] text-sage-700 font-bold block mb-0.5">Serie Unică Piesă (SN):</label>
                        <input
                          type="text"
                          placeholder="Lăsați liber pentru auto-generare din cod și factură..."
                          value={serieUnicaCustom}
                          onChange={(e) => setSerieUnicaCustom(e.target.value)}
                          className="w-full bg-white border border-morning-200 rounded-lg p-1.5 text-xs font-mono"
                        />
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
              </div>

              {/* BARA BUTOANE FIXATĂ LA BAZĂ (STICKY FOOTER) */}
              <div className="flex items-center justify-end space-x-3 px-6 py-3.5 border-t border-morning-200 bg-morning-50/90 shrink-0">
                <button
                  type="button"
                  onClick={() => setImportingItem(null)}
                  className="px-4 py-2.5 rounded-xl bg-white border border-morning-200 hover:bg-morning-100 text-slate-700 font-bold text-xs transition cursor-pointer"
                >
                  Anulează
                </button>
                <button
                  type="submit"
                  disabled={savingAlocareDirecta}
                  className={`px-5 py-2.5 rounded-xl text-white font-extrabold text-xs shadow-md transition flex items-center space-x-1.5 cursor-pointer disabled:opacity-50 ${
                    tipDestinatieImport === 'DIRECT_MASINA'
                      ? 'bg-sapphire-600 hover:bg-sapphire-700 shadow-sapphire-600/20'
                      : 'bg-emerald-600 hover:bg-emerald-700 shadow-emerald-600/20'
                  }`}
                >
                  {tipDestinatieImport === 'DIRECT_MASINA' ? (
                    <>
                      <Truck className="w-4 h-4" />
                      <span>
                        {savingAlocareDirecta
                          ? 'Se alocă pe mașină...'
                          : modAlocareMasina === 'EXISTENTA'
                          ? `Confirmă Alocarea pe ${comenziDeschiseFlota.find((c) => c.id === selectedComandaLucruId)?.numarComanda || 'Comandă'}`
                          : forceNewComanda
                          ? 'Deschide Comandă Nouă Separată'
                          : 'Deschide Comanda & Montează Piesa'}
                      </span>
                    </>
                  ) : (
                    <>
                      <PackageCheck className="w-4 h-4" />
                      <span>
                        {isModalTireActive(importingItem, targetCategorie, targetSubcategorie)
                          ? 'Confirmă Recepția în Magazie Anvelope'
                          : 'Confirmă Importul în Stoc'}
                      </span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL NOU: REGULI EXCLUDERE AUTOMATĂ FURNIZORI (SERVICII, UTILITĂȚI, ETC.) */}
      {/* ========================================================================= */}
      {showFurnizoriExclusiModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6 overflow-y-auto">
          <div className="pleasant-card bg-white dark:bg-[#111D28] border border-morning-200 dark:border-morning-300 rounded-2xl w-full max-w-4xl shadow-2xl flex flex-col max-h-[92vh] my-auto overflow-hidden animate-fade-in">
            {/* ANTET FIXAT */}
            <div className="flex items-center justify-between border-b border-morning-200 dark:border-morning-300 px-6 py-4 bg-white dark:bg-[#111D28] shrink-0">
              <div className="flex items-center space-x-3">
                <div className="w-10 h-10 rounded-xl bg-terracotta-100 dark:bg-terracotta-900/40 text-terracotta-600 flex items-center justify-center">
                  <ShieldAlert className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="text-base font-extrabold text-sapphire-900 dark:text-white flex items-center space-x-2">
                    <span>Filtru Excludere Automată Furnizori (Servicii & Utilități)</span>
                    <span className="text-[10px] bg-terracotta-100 dark:bg-terracotta-900/40 text-terracotta-700 dark:text-terracotta-300 font-mono px-2 py-0.5 rounded-full font-bold">
                      {furnizoriExclusiList.filter((f) => f.activ).length} active
                    </span>
                  </h3>
                  <p className="text-xs text-sage-600 dark:text-slate-400 font-medium">
                    Facturile de la acești furnizori (telefonie, apă-canal, energie, catering/protocol, chirii) sunt direcționate automat în secțiunea <strong>Excluse / Servicii</strong> fără a mai aglomera recepția de stoc.
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowFurnizoriExclusiModal(false)}
                className="w-8 h-8 rounded-xl bg-morning-100 dark:bg-morning-200 text-sage-600 dark:text-slate-300 hover:text-sapphire-900 flex items-center justify-center transition cursor-pointer"
                title="Închide"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* CORP MODAL DERULABIL */}
            <div className="p-6 space-y-6 overflow-y-auto max-h-[calc(92vh-130px)]">
              {/* FORMULAR ADĂUGARE REGULĂ */}
              <div className="p-4 rounded-2xl bg-morning-50 dark:bg-morning-100/40 border border-morning-200 dark:border-morning-300 space-y-4">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-extrabold text-sapphire-900 dark:text-white uppercase tracking-wider flex items-center space-x-1.5">
                    <Plus className="w-4 h-4 text-emerald-600" />
                    <span>Adaugă Furnizor în Lista de Excludere Permanentă</span>
                  </h4>

                  {/* SELECTARE RAPIDĂ DIN FACTURI EXISTENTE CU CĂUTARE ȘI ORDINE ALFABETICĂ (A-Z) */}
                  <div className="relative flex items-center space-x-2">
                    <span className="text-[11px] text-sage-600 dark:text-slate-400 font-bold shrink-0">Preia rapid:</span>
                    <div className="relative">
                      <div className="flex items-center bg-white dark:bg-[#142232] border border-morning-300 dark:border-morning-200 rounded-xl px-2.5 py-1 text-xs shadow-xs">
                        <Search className="w-3.5 h-3.5 text-sage-400 mr-1.5 shrink-0" />
                        <input
                          type="text"
                          placeholder="Caută firmă din facturi (A-Z)..."
                          value={preiaRapidSearch}
                          onChange={(e) => {
                            setPreiaRapidSearch(e.target.value);
                            setPreiaRapidOpen(true);
                          }}
                          onFocus={() => setPreiaRapidOpen(true)}
                          className="bg-transparent border-none outline-none text-xs text-sapphire-900 dark:text-white font-bold w-52 sm:w-72"
                        />
                        {preiaRapidSearch && (
                          <button
                            type="button"
                            onClick={() => {
                              setPreiaRapidSearch('');
                              setPreiaRapidOpen(false);
                            }}
                            className="text-sage-400 hover:text-sage-600 ml-1"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>

                      {preiaRapidOpen && (
                        <>
                          {/* Backdrop for closing dropdown */}
                          <div className="fixed inset-0 z-40" onClick={() => setPreiaRapidOpen(false)} />
                          <div className="absolute right-0 top-full mt-1.5 w-80 sm:w-96 max-h-64 overflow-y-auto bg-white dark:bg-[#142232] border border-morning-300 dark:border-morning-200 rounded-2xl shadow-2xl z-50 divide-y divide-morning-100 dark:divide-morning-300/30 animate-fade-in">
                            <div className="p-2.5 text-[10px] font-bold text-sapphire-700 dark:text-sapphire-300 uppercase tracking-wider bg-sapphire-50 dark:bg-sapphire-950/40 flex items-center justify-between sticky top-0 backdrop-blur-md">
                              <span>{filteredSuppliersABC.length} firme în ordine alfabetică (A-Z)</span>
                              <span className="text-sage-500 font-normal">Click pentru preluare</span>
                            </div>
                            {filteredSuppliersABC.length > 0 ? (
                              filteredSuppliersABC.map((item) => (
                                <button
                                  key={item.cif}
                                  type="button"
                                  onClick={() => {
                                    setNewExclusCif(item.cif);
                                    setNewExclusNume(item.nume);
                                    setPreiaRapidSearch('');
                                    setPreiaRapidOpen(false);
                                  }}
                                  className="w-full text-left px-3.5 py-2.5 text-xs hover:bg-sapphire-50 dark:hover:bg-sapphire-950/40 transition flex items-center justify-between group"
                                >
                                  <span className="font-bold text-sapphire-900 dark:text-white truncate pr-2 group-hover:text-sapphire-600" title={item.nume}>
                                    {item.nume}
                                  </span>
                                  <span className="text-[10px] font-mono text-sage-600 dark:text-slate-400 bg-morning-100 dark:bg-morning-100/40 px-2 py-0.5 rounded-md font-bold shrink-0">
                                    {item.cif}
                                  </span>
                                </button>
                              ))
                            ) : (
                              <div className="p-4 text-center text-xs text-sage-500 italic">
                                Nicio firmă găsită conform căutării.
                              </div>
                            )}
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                <form onSubmit={handleAddFurnizorExclus} className="grid grid-cols-1 md:grid-cols-12 gap-3">
                  <div className="md:col-span-3">
                    <label className="text-[11px] font-bold text-sage-700 dark:text-slate-300 block mb-1">
                      CUI Furnizor:
                    </label>
                    <input
                      required
                      value={newExclusCif}
                      onChange={(e) => setNewExclusCif(e.target.value)}
                      placeholder="ex: RO14827769 sau 14827769"
                      className="w-full bg-white dark:bg-[#142232] border border-morning-300 dark:border-morning-200 rounded-xl p-2.5 text-xs text-sapphire-900 dark:text-white font-mono font-bold"
                    />
                  </div>

                  <div className="md:col-span-4">
                    <label className="text-[11px] font-bold text-sage-700 dark:text-slate-300 block mb-1">
                      Denumire Furnizor:
                    </label>
                    <input
                      required
                      value={newExclusNume}
                      onChange={(e) => setNewExclusNume(e.target.value)}
                      placeholder="ex: Vodafone Romania SA / Compania de Apă"
                      className="w-full bg-white dark:bg-[#142232] border border-morning-300 dark:border-morning-200 rounded-xl p-2.5 text-xs text-sapphire-900 dark:text-white font-bold"
                    />
                  </div>

                  <div className="md:col-span-3">
                    <label className="text-[11px] font-bold text-sage-700 dark:text-slate-300 block mb-1">
                      Categorie / Motiv Excludere:
                    </label>
                    <FilterableSelect
                      value={newExclusMotiv}
                      onChange={(e) => setNewExclusMotiv(e.target.value)}
                      searchPlaceholder="Caută categorie excludere..."
                      className="w-full bg-white dark:bg-[#142232] border border-morning-300 dark:border-morning-200 rounded-xl p-2.5 text-xs text-sapphire-900 dark:text-white font-bold"
                    >
                      <option value="Telecomunicații & IT">Telecomunicații & IT</option>
                      <option value="Utilități Apă & Salubritate">Utilități Apă & Salubritate</option>
                      <option value="Energie Electrică & Gaze">Energie Electrică & Gaze</option>
                      <option value="Protocol, Catering & Băuturi">Protocol, Catering & Băuturi</option>
                      <option value="Chirii & Spații / Sediu">Chirii & Spații / Sediu</option>
                      <option value="Servicii Juridice & Contabilitate">Servicii Juridice & Contabilitate</option>
                      <option value="Servicii Diverse & Operaționale">Servicii Diverse & Operaționale</option>
                    </FilterableSelect>
                  </div>

                  <div className="md:col-span-2 flex items-end">
                    <button
                      type="submit"
                      disabled={savingExclus}
                      className="w-full py-2.5 px-3 rounded-xl bg-terracotta-600 hover:bg-terracotta-700 text-white font-bold text-xs shadow-md shadow-terracotta-600/20 transition cursor-pointer flex items-center justify-center space-x-1.5 disabled:opacity-50"
                    >
                      <Plus className="w-4 h-4" />
                      <span>{savingExclus ? 'Se salvează...' : 'Adaugă'}</span>
                    </button>
                  </div>

                  <div className="md:col-span-12 pt-1">
                    <label className="flex items-center space-x-2 text-xs font-bold text-slate-700 dark:text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={newExclusAplicaRetroactiv}
                        onChange={(e) => setNewExclusAplicaRetroactiv(e.target.checked)}
                        className="w-4 h-4 rounded text-terracotta-600 focus:ring-terracotta-500 accent-terracotta-600"
                      />
                      <span>Aplică retroactiv: mută automat toate facturile neprocesate existente de la acest furnizor în secțiunea Excluse / Servicii</span>
                    </label>
                  </div>
                </form>
              </div>

              {/* BARA DE CĂUTARE ȘI STATISTICI */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2">
                <div className="relative flex-1 max-w-md">
                  <Search className="w-4 h-4 text-sage-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    value={searchExclus}
                    onChange={(e) => setSearchExclus(e.target.value)}
                    placeholder="Căutare furnizor exclus după nume sau CUI..."
                    className="w-full bg-white dark:bg-[#142232] border border-morning-300 dark:border-morning-200 rounded-xl pl-9 pr-3 py-2 text-xs text-sapphire-900 dark:text-white font-bold"
                  />
                </div>

                <div className="text-xs text-sage-600 dark:text-slate-400 font-medium">
                  Afișate: <strong>{furnizoriExclusiList.filter((f) => !searchExclus || f.nume.toLowerCase().includes(searchExclus.toLowerCase()) || f.cif.includes(searchExclus)).length}</strong> reguli de excludere
                </div>
              </div>

              {/* TABEL REGULI FURNIZORI EXCLUȘI */}
              <div className="border border-morning-200 dark:border-morning-300 rounded-2xl overflow-hidden bg-white dark:bg-[#111D28]">
                <table className="w-full text-left text-xs">
                  <thead className="bg-morning-100 dark:bg-morning-200/50 text-sapphire-900 dark:text-slate-200 font-extrabold border-b border-morning-200 dark:border-morning-300 uppercase text-[10px] tracking-wider">
                    <tr>
                      <th className="p-3">Furnizor & CUI</th>
                      <th className="p-3">Categorie / Motiv</th>
                      <th className="p-3 text-center">Facturi Excluse</th>
                      <th className="p-3 text-center">Ultima Factură</th>
                      <th className="p-3 text-center">Stare Regulă</th>
                      <th className="p-3 text-right pr-4">Acțiuni</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-morning-200 dark:divide-morning-300">
                    {loadingFurnizoriExclusi ? (
                      <tr>
                        <td colSpan={6} className="p-8 text-center text-sage-500 font-bold">
                          Se încarcă lista regulilor de excludere...
                        </td>
                      </tr>
                    ) : furnizoriExclusiList.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="p-8 text-center text-sage-500">
                          <p className="font-bold text-sm text-slate-700 dark:text-slate-300">Nu aveți încă reguli de excludere automată configurate.</p>
                          <p className="text-xs pt-1">Adăugați mai sus furnizorii de utilități, telecomunicații sau protocol pe care doriți să-i excludeți automat din recepția de stoc.</p>
                        </td>
                      </tr>
                    ) : (
                      furnizoriExclusiList
                        .filter((f) => !searchExclus || f.nume.toLowerCase().includes(searchExclus.toLowerCase()) || f.cif.includes(searchExclus))
                        .map((fe) => (
                          <tr key={fe.id} className="hover:bg-morning-50 dark:hover:bg-[#162637] transition">
                            <td className="p-3 font-extrabold text-sapphire-900 dark:text-white">
                              <div>{fe.nume}</div>
                              <div className="text-[10px] font-mono text-sage-500 font-normal">CUI: {fe.cifOriginal || `RO${fe.cif}`}</div>
                            </td>
                            <td className="p-3">
                              <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-extrabold border ${
                                fe.motiv?.includes('Telecom')
                                  ? 'bg-blue-100 text-blue-900 border-blue-300 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-800'
                                  : fe.motiv?.includes('Apă')
                                  ? 'bg-cyan-100 text-cyan-900 border-cyan-300 dark:bg-cyan-950/40 dark:text-cyan-300 dark:border-cyan-800'
                                  : fe.motiv?.includes('Energie')
                                  ? 'bg-amber-100 text-amber-900 border-amber-300 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800'
                                  : fe.motiv?.includes('Protocol') || fe.motiv?.includes('Băuturi')
                                  ? 'bg-purple-100 text-purple-900 border-purple-300 dark:bg-purple-950/40 dark:text-purple-300 dark:border-purple-800'
                                  : 'bg-slate-100 text-slate-800 border-slate-300 dark:bg-slate-800 dark:text-slate-200'
                              }`}>
                                {fe.motiv || 'Servicii / Utilități'}
                              </span>
                            </td>
                            <td className="p-3 text-center font-mono font-extrabold text-terracotta-700 dark:text-terracotta-400">
                              {fe.facturiExcluse} / {fe.totalFacturi}
                            </td>
                            <td className="p-3 text-center text-[11px] font-mono text-sage-600 dark:text-slate-400">
                              {fe.ultimaFactura ? new Date(fe.ultimaFactura).toLocaleDateString('ro-RO') : '-'}
                            </td>
                            <td className="p-3 text-center">
                              <button
                                type="button"
                                onClick={() => handleToggleFurnizorExclus(fe.id)}
                                className={`px-3 py-1 rounded-full text-[10px] font-black uppercase transition cursor-pointer ${
                                  fe.activ
                                    ? 'bg-emerald-100 text-emerald-800 border border-emerald-300 hover:bg-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300'
                                    : 'bg-slate-100 text-slate-600 border border-slate-300 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-400'
                                }`}
                                title="Click pentru activare / dezactivare regulă"
                              >
                                {fe.activ ? 'ACTIV' : 'INACTIV'}
                              </button>
                            </td>
                            <td className="p-3 text-right pr-4">
                              <button
                                type="button"
                                onClick={() => handleDeleteFurnizorExclus(fe.id, fe.nume)}
                                className="p-1.5 rounded-lg bg-morning-100 dark:bg-morning-200 hover:bg-roseash-200 dark:hover:bg-roseash-900 text-slate-600 hover:text-rose-700 transition cursor-pointer"
                                title="Șterge regula de excludere"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* BARA BUTOANE FIXATĂ LA BAZĂ */}
            <div className="flex items-center justify-between px-6 py-3.5 border-t border-morning-200 dark:border-morning-300 bg-morning-50/90 dark:bg-[#142232] shrink-0">
              <div className="text-xs text-sage-600 dark:text-slate-400 font-medium">
                Regulile active se aplică automat la sincronizarea orară ANAF SPV și la încărcările manuale XML.
              </div>

              <button
                type="button"
                onClick={() => setShowFurnizoriExclusiModal(false)}
                className="px-5 py-2 rounded-xl bg-sapphire-600 hover:bg-sapphire-700 text-white font-bold text-xs shadow-md shadow-sapphire-600/20 transition cursor-pointer"
              >
                Gata / Închide Fereastra
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODAL SIMPLU PROCESARE REDUCERE / STORNO (GESTIUNE CORECTĂ)           */}
      {/* ===================================================================== */}
      {reducereModalItem && (
        <div className="fixed inset-0 z-[10050] bg-slate-950/65 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <div className="pleasant-card bg-white w-full max-w-xl rounded-2xl shadow-2xl border border-morning-200 flex flex-col max-h-[92vh] overflow-hidden">
            {/* Header */}
            <div className="px-5 py-4 bg-gradient-to-r from-purple-700 to-sapphire-900 text-white flex items-center justify-between gap-3 shrink-0">
              <div>
                <span className="text-[10px] font-black uppercase tracking-wider text-purple-200 block">
                  Gestiune Reducere / Factură Negativă / Storno
                </span>
                <h3 className="text-sm font-black truncate max-w-md">
                  {reducereModalItem.descrierePiesa}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setReducereModalItem(null)}
                className="p-1.5 rounded-lg hover:bg-white/10 text-purple-100 hover:text-white transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs text-sapphire-900 overflow-y-auto flex-1">
              {/* Sumar sumă */}
              <div className="p-3 rounded-xl bg-purple-50 border border-purple-200 flex items-center justify-between">
                <div>
                  <span className="text-[10px] font-bold text-purple-700 uppercase block">Valoare fără TVA de aplicat</span>
                  <span className="font-mono font-black text-base text-purple-900">
                    -{Math.abs(getSignedLineValHelper(reducereModalItem)).toLocaleString('ro-RO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} RON
                  </span>
                </div>
                <div className="text-right text-[11px] text-purple-800">
                  <div>Cantitate factură: <b>{reducereModalItem.cantitate} {reducereModalItem.unitateMasura || 'buc'}</b></div>
                  <div>Furnizor: <b>{selectedFactura?.numeVanzator}</b></div>
                </div>
              </div>

              {/* 3 opțiuni clare */}
              <div className="space-y-2">
                <label className="text-[11px] font-extrabold text-sage-700 uppercase block">
                  Unde se aplică această reducere / stornare?
                </label>

                <div className="grid grid-cols-1 gap-2">
                  {/* Opțiunea 1: Pe o Mașină */}
                  <button
                    type="button"
                    onClick={() => setReducereTip('VEHICUL')}
                    className={`p-3 rounded-xl border text-left transition cursor-pointer ${
                      reducereTip === 'VEHICUL'
                        ? 'bg-sapphire-50 border-sapphire-600 ring-1 ring-sapphire-600'
                        : 'bg-white border-morning-200 hover:bg-morning-50'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-extrabold text-sapphire-900">1. Aplică pe o Mașină / Utilaj</span>
                      <Truck className="w-4 h-4 text-sapphire-600" />
                    </div>
                    <p className="text-[11px] text-sage-700 mt-0.5">
                      Piesa a fost deja montată pe mașină — scade costul din rapoartele mașinii (fără să modifice stocul).
                    </p>
                  </button>

                  {/* Opțiunea 2: Pe Depozit (Stoc) */}
                  <button
                    type="button"
                    onClick={() => setReducereTip('DEPOZIT')}
                    className={`p-3 rounded-xl border text-left transition cursor-pointer ${
                      reducereTip === 'DEPOZIT'
                        ? 'bg-emerald-50 border-emerald-600 ring-1 ring-emerald-600'
                        : 'bg-white border-morning-200 hover:bg-morning-50'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-extrabold text-sapphire-900">2. Aplică pe Depozit (Piesă din Stoc)</span>
                      <Database className="w-4 h-4 text-emerald-600" />
                    </div>
                    <p className="text-[11px] text-sage-700 mt-0.5">
                      Fie scade doar prețul piesei din magazie (reducere comercială), fie scade și bucățile (retur fizic la furnizor).
                    </p>
                  </button>

                  {/* Opțiunea 3: Reducere Generală Furnizor */}
                  <button
                    type="button"
                    onClick={() => setReducereTip('FURNIZOR')}
                    className={`p-3 rounded-xl border text-left transition cursor-pointer ${
                      reducereTip === 'FURNIZOR'
                        ? 'bg-purple-50 border-purple-600 ring-1 ring-purple-600'
                        : 'bg-white border-morning-200 hover:bg-morning-50'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-extrabold text-sapphire-900">3. Reducere Generală Furnizor (Doar Rapoarte)</span>
                      <FileText className="w-4 h-4 text-purple-600" />
                    </div>
                    <p className="text-[11px] text-sage-700 mt-0.5">
                      Discount general sau bonus comercial — scade totalul cumpărat de la furnizor fără să atingă stocul sau mașinile.
                    </p>
                  </button>
                </div>
              </div>

              {/* Detaliu dinamic simplu pentru opțiunea aleasă */}
              {reducereTip === 'VEHICUL' && (
                <div className="p-3 rounded-xl bg-sapphire-50/60 border border-sapphire-200 space-y-2">
                  <label className="text-[11px] font-extrabold text-sapphire-900 block">
                    Alege Mașina / Utilajul:
                  </label>
                  <SearchableCombobox
                    options={vehiculComboboxOptions}
                    value={reducereVehiculId}
                    onChange={setReducereVehiculId}
                    placeholder="Caută după nr. înmatriculare, nr. intern, marcă..."
                    emptyText="Niciun vehicul găsit."
                    pinnedFilterLabel="Comandă deschisă"
                    dropUp
                  />
                </div>
              )}

              {reducereTip === 'DEPOZIT' && (
                <div className="p-3 rounded-xl bg-emerald-50/60 border border-emerald-200 space-y-2.5">
                  <div>
                    <label className="text-[11px] font-extrabold text-sapphire-900 block mb-1">
                      Caută și alege piesa din depozit:
                    </label>
                    <SearchableCombobox
                      options={stocComboboxOptions}
                      value={reducereArticolStocId}
                      onChange={setReducereArticolStocId}
                      placeholder="Caută după nume, cod sau depozit..."
                      emptyText="Niciun articol găsit în stoc."
                      pinnedFilterLabel="În stoc (>0)"
                      defaultOnlyPinned
                      dropUp
                    />
                  </div>

                  {/* Previzualizare clară a efectului asupra piesei selectate */}
                  {(() => {
                    const selArt = stocuriFlota.find((s: any) => s.id === reducereArticolStocId);
                    if (!selArt) return null;
                    const absVal = Math.abs(getSignedLineValHelper(reducereModalItem));
                    const stocFizic = Number(selArt.stocCurent || 0);
                    const rezervat = Number(selArt.stocRezervat || 0);
                    const disp = selArt.stocDisponibil !== undefined ? Number(selArt.stocDisponibil) : Math.max(0, stocFizic - rezervat);
                    const pretCur = Number(selArt.pretUnitar || 0);
                    const um = selArt.unitateMasura || 'buc';
                    const depNume = selArt.depozit?.nume || 'Depozit Central';
                    const unitRed = stocFizic > 0 ? absVal / stocFizic : 0;
                    const newPret = Math.max(0, pretCur - unitRed);
                    const retQty = Number(reducereCantitateRetur || 0);
                    const afterRetStock = Math.max(0, Number((stocFizic - retQty).toFixed(2)));
                    const exceedsDisp = reducereStocMode === 'RETUR_FIZIC' && retQty > disp + 0.0001;

                    return (
                      <div
                        className={`p-2.5 rounded-lg border text-[11px] space-y-1 ${
                          exceedsDisp
                            ? 'bg-red-50 border-red-300 text-red-900 dark:bg-red-950/40 dark:border-red-700/60 dark:text-red-200'
                            : 'bg-white/90 border-emerald-200 text-sapphire-900 dark:bg-slate-900/80 dark:border-emerald-700/50 dark:text-slate-100'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 font-bold">
                          <span className="truncate">
                            {selArt.denumire} <span className="opacity-70 font-mono">({depNume})</span>
                          </span>
                          <span className="font-mono shrink-0">
                            {rezervat > 0 ? `Disp. ${disp}/${stocFizic} ${um}` : `Stoc: ${stocFizic} ${um}`}
                          </span>
                        </div>
                        {reducereStocMode === 'AJUSTARE_VALOARE' ? (
                          <div className="text-[10.5px] opacity-90">
                            {stocFizic > 0 ? (
                              <>
                                Stocul rămâne <b>{stocFizic} {um}</b> • Preț unitar estimat:{' '}
                                <span className="font-mono font-bold">{pretCur.toFixed(2)} → {newPret.toFixed(2)} RON</span>{' '}
                                <span className="opacity-75">(-{unitRed.toFixed(2)} RON/{um}, aplicat pe loturile FIFO rămase)</span>
                              </>
                            ) : (
                              <span className="text-amber-700 dark:text-amber-300 font-semibold">
                                Articolul are stoc 0 în depozit — alege o piesă cu stoc &gt; 0 sau opțiunea 1 / 3.
                              </span>
                            )}
                          </div>
                        ) : (
                          <div className="text-[10.5px] opacity-90">
                            {exceedsDisp ? (
                              <span className="font-bold">
                                Stoc disponibil insuficient pentru retur ({disp} {um} disponibil{rezervat > 0 ? `, ${rezervat} ${um} rezervat în devize deschise` : ''})!
                              </span>
                            ) : (
                              <>
                                Stocul fizic scade:{' '}
                                <span className="font-mono font-bold">{stocFizic} → {afterRetStock} {um}</span>{' '}
                                <span className="opacity-75">(-{retQty} {um} retur, scăzut prioritar din loturile FIFO ale furnizorului)</span>
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setReducereStocMode('AJUSTARE_VALOARE')}
                      className={`p-2 rounded-lg border text-left text-[11px] transition cursor-pointer ${
                        reducereStocMode === 'AJUSTARE_VALOARE'
                          ? 'bg-emerald-600 text-white border-emerald-700 font-extrabold'
                          : 'bg-white text-slate-700 border-morning-300 font-semibold'
                      }`}
                    >
                      <div>Doar scad prețul</div>
                      <div className={`text-[10px] ${reducereStocMode === 'AJUSTARE_VALOARE' ? 'text-emerald-100' : 'text-sage-600'}`}>
                        Bucățile rămân în depozit
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => setReducereStocMode('RETUR_FIZIC')}
                      className={`p-2 rounded-lg border text-left text-[11px] transition cursor-pointer ${
                        reducereStocMode === 'RETUR_FIZIC'
                          ? 'bg-amber-600 text-white border-amber-700 font-extrabold'
                          : 'bg-white text-slate-700 border-morning-300 font-semibold'
                      }`}
                    >
                      <div>Scad și bucățile (Retur)</div>
                      <div className={`text-[10px] ${reducereStocMode === 'RETUR_FIZIC' ? 'text-amber-100' : 'text-sage-600'}`}>
                        Piesa s-a trimis înapoi
                      </div>
                    </button>
                  </div>

                  {reducereStocMode === 'RETUR_FIZIC' && (
                    <div className="flex items-center space-x-2">
                      <label className="text-[11px] font-bold text-sapphire-900">Cantitate returnată:</label>
                      <input
                        type="number"
                        min={0.01}
                        step="any"
                        value={reducereCantitateRetur}
                        onChange={(e) => setReducereCantitateRetur(Number(e.target.value))}
                        className="w-24 px-2.5 py-1 rounded-lg border border-morning-300 bg-white font-mono font-bold text-xs"
                      />
                    </div>
                  )}
                </div>
              )}

              <div>
                <label className="text-[11px] font-bold text-sage-700 block mb-1">
                  Observație internă (opțional):
                </label>
                <input
                  type="text"
                  value={reducereObservatii}
                  onChange={(e) => setReducereObservatii(e.target.value)}
                  placeholder="Ex: Reducere comercială / Piesă returnată"
                  className="w-full px-3 py-1.5 rounded-lg border border-morning-300 bg-white text-xs"
                />
              </div>

              <div className="flex items-center justify-end space-x-2 pt-2 border-t border-morning-200">
                <button
                  type="button"
                  onClick={() => setReducereModalItem(null)}
                  className="px-4 py-2 rounded-xl bg-morning-100 hover:bg-morning-200 text-slate-700 font-bold text-xs transition"
                >
                  Anulează
                </button>
                <button
                  type="button"
                  disabled={savingReducere}
                  onClick={handleSubmitReducere}
                  className="px-5 py-2 rounded-xl bg-purple-600 hover:bg-purple-700 text-white font-extrabold text-xs shadow-md transition disabled:opacity-50 cursor-pointer"
                >
                  {savingReducere ? 'Se procesează...' : 'Aplică Reducerea / Storno'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function EFacturaPage() {
  return (
    <Suspense fallback={<div className="p-8 text-center text-xs font-bold text-slate-500">Se încarcă Facturi & Recepție Marfă...</div>}>
      <EFacturaContent />
    </Suspense>
  );
}
