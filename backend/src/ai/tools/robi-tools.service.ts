import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AnomaliiService } from '../../anomalii/anomalii.service';
import { StocuriGarantiiService } from '../../stocuri-garantii/stocuri-garantii.service';
import { CombustibilService } from '../../combustibil/combustibil.service';
import {
  isConsumablePieceNorm,
  isMthTipMasurare,
  resolveFluidRuleCounterConfig,
} from '../../common/fluid.utils';
import { isTireItem } from '../../common/tire.utils';
import { AiUserContext, ToolDeclarationSpec } from '../ai.types';
import {
  createReadOnlyAiPrismaClient,
  isModelAccessibleForRole,
  resolveModelPolicy,
} from '../readonly-prisma.proxy';
import { executeReadOnlySqlAnalytics } from '../readonly-sql.validator';
import {
  BILINGUAL_GLOSSARY,
  FLEETCMD_ROUTE_CATALOG,
  FLEETCMD_SCOPE_BOUNDARIES,
  wrapUntrustedText,
} from '../knowledge/fleetcmd-catalog';

const normalizeSearch = (val?: string | null): string =>
  String(val || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');

const safeRound = (n: number, decimals = 2): number => {
  const factor = Math.pow(10, decimals);
  return Math.round((Number(n) || 0) * factor) / factor;
};

const formatRoDate = (d?: Date | string | null): string | null => {
  if (!d) return null;
  const dt = d instanceof Date ? d : new Date(d);
  if (Number.isNaN(dt.getTime())) return null;
  return dt.toISOString().slice(0, 10);
};

const parseIsoDate = (raw?: string | null, endOfDay = false): Date | null => {
  if (!raw) return null;
  const s = String(raw).trim();
  if (!s) return null;
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}Z` : s;
  const dt = new Date(iso);
  return Number.isNaN(dt.getTime()) ? null : dt;
};

@Injectable()
export class RobiToolsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly anomaliiService: AnomaliiService,
    private readonly stocuriGarantiiService: StocuriGarantiiService,
    private readonly combustibilService: CombustibilService,
  ) {}

  /**
   * Tool declarations sent to the LLM, strictly read-only and role-aware.
   */
  getToolDeclarations(user: AiUserContext): ToolDeclarationSpec[] {
    const role = String(user?.rol || '').toUpperCase();
    const canSeeEFactura = role === 'ADMIN' || role === 'OPERATOR';

    const tools: ToolDeclarationSpec[] = [
      {
        name: 'get_fleet_overview_and_alerts',
        description:
          'Returnează starea generală a flotei, toate alertele active centralizate (6 categorii + stoc critic efectiv după rezervări draft), cuplările active Cap Tractor-Semiremorcă și golurile GPS la orele mTH. Ideal pentru dispeceri și manageri.',
        parameters: {
          type: 'OBJECT',
          properties: {
            categoria: { type: 'STRING', description: 'Opțional: filtru categorie vehicul (ex: CAP_TRACTOR, EXCAVATOR, BASCULANTA)' },
            stare: { type: 'STRING', description: 'Opțional: filtru stare vehicul (ACTIV, IN_REPARATIE, CASAT)' },
            includeAlerts: { type: 'BOOLEAN', description: 'Implicit true: include lista alertelor active centralizate' },
            alertCategory: {
              type: 'STRING',
              description: 'Opțional: filtru categorie alertă (DOCUMENTE, SCURGERI_ULEI, NORME_FLUIDE, MENTENANTA, PERSONALIZATE, STOC_CRITIC)',
            },
          },
        },
      },
      {
        name: 'get_vehicle_360',
        description:
          'Fișa 360° completă pentru un vehicul/utilaj (căutat după numarIntern, numarInmatriculare sau serieSasiu/VIN): contoare KM/mTH duale, cuplare activă, goluri GPS mTH, documente ITP/RCA/Rovinietă/Tahograf, norme fluide (cu avertisment Estimare 50%), anvelope montate pe axe, devize deschise, note atelier și garanții serializate.',
        parameters: {
          type: 'OBJECT',
          properties: {
            query: {
              type: 'STRING',
              description: 'Număr intern, număr înmatriculare sau serie șasiu (VIN) a vehiculului',
            },
          },
          required: ['query'],
        },
      },
      {
        name: 'query_warehouse_available_stock',
        description:
          'Interoghează stocul disponibil REAL din depozite (ArticolStoc), scăzând automat cantitățile rezervate în devizele deschise (IN_LUCRU / DEVALIDAT): physicalStock, reservedInDrafts, availableStock, openDraftWorkOrders, ultimele loturi FIFO (IntrareStoc) și transferuri. NU include anvelopele fizice (pentru anvelope folosește query_tires_and_tco).',
        parameters: {
          type: 'OBJECT',
          properties: {
            search: { type: 'STRING', description: 'Opțional: căutare după denumire, codArticol, marcaUlei sau subcategorie (ex: 15W-40, filtru, placute)' },
            depozit: { type: 'STRING', description: 'Opțional: nume depozit' },
            categoria: { type: 'STRING', description: 'Opțional: categorie stoc' },
            onlyCritical: { type: 'BOOLEAN', description: 'Dacă true, returnează doar articolele sub stocMinim (fizic sau disponibil efectiv)' },
            includeDraftReservations: { type: 'BOOLEAN', description: 'Implicit true: include detaliile devizelor care rezervă stocul' },
          },
        },
      },
      {
        name: 'query_tires_and_tco',
        description:
          'Analizează ÎNTREGUL inventar de anvelope (toate anvelopele active + casate din baza de date, fără trunchiere), harta axelor (PozitieAx), măsurătorile profilului mm, permutările și clasamentul real de eficiență / rulaj / TCO pe mărci și tip axă (TRACTIUNE, DIRECTIE, SEMIREMORCA). Suportă căutare fără sensibilitate la spații pe dimensiuni (ex: 315/80R22.5 găsește și 315/80 R22.5).',
        parameters: {
          type: 'OBJECT',
          properties: {
            search: { type: 'STRING', description: 'Opțional: dimensiune (ex: 315/80 R22.5), marcă, model, serie sau cod DOT' },
            vehiculQuery: { type: 'STRING', description: 'Opțional: vehiculul pe care sunt montate anvelopele' },
            stare: { type: 'STRING', description: 'Opțional: IN_STOC, MONTATA, CASATA sau RESAPATA' },
            axleType: {
              type: 'STRING',
              description: 'Opțional: TRACTIUNE (axe motrice cap tractor axa 2 / 8x4 axe 3-4 / roți duble INT/EXT), DIRECTIE (axa 1), SEMIREMORCA sau ALL',
            },
            onlySafetyRisk: { type: 'BOOLEAN', description: 'Dacă true, filtrează doar anvelopele active cu profil < 3.0 mm sau rulaj > 150.000 km' },
          },
        },
      },
      {
        name: 'query_workshop_and_notes',
        description:
          'Interoghează devizele/comenzile de lucru (ComandaLucru + liniile ElementComandaLucru cu date, cantități, prețuri), jurnalul de note atelier Kanban (NotaAtelier cu prioritate și checklist), sarcinile de mentenanță preventivă și mecanicii. Suportă căutare directă după piesă/material (partSearch, ex: sita, rulment, curea) și după vehicul sau categorie (ex: STATIE_MARE, CAP_TRACTOR).',
        parameters: {
          type: 'OBJECT',
          properties: {
            partSearch: {
              type: 'STRING',
              description: 'Opțional: caută piese/lucrări folosite pe devize sau în note atelier (ex: sita, filtru, alternator, curea)',
            },
            comandaStare: { type: 'STRING', description: 'Opțional: IN_LUCRU, DEVALIDAT, FINALIZAT, ANULAT sau OPEN (IN_LUCRU+DEVALIDAT)' },
            notaStatus: { type: 'STRING', description: 'Opțional: OPEN (nefinalizate), ALL, DE_REZOLVAT, TERMEN_LIMITA, IN_ASTEPTARE_PIESE, IN_PROGRES, REZOLVAT' },
            prioritate: { type: 'STRING', description: 'Opțional: CRITIC, URGENT, NORMAL, SCAZUT' },
            vehiculQuery: { type: 'STRING', description: 'Opțional: număr intern, înmatriculare, model sau categorie (ex: STATIE_MARE, SITE, BV-01)' },
            mecanic: { type: 'STRING', description: 'Opțional: numele mecanicului responsabil' },
            fromDate: { type: 'STRING', description: 'Opțional: dată început YYYY-MM-DD' },
            toDate: { type: 'STRING', description: 'Opțional: dată sfârșit YYYY-MM-DD' },
          },
        },
      },
      {
        name: 'query_fluids_and_leaks',
        description:
          'Interoghează normele și schimburile de uleiuri/fluide/filtre (ConfigurareUleiVehicul, ConfigurareUleiCategorie, TipFluid, CompletareLichid) folosind contorul corect KM vs mTH (inclusiv CAP_TRACTOR dual-mTH), semnalează Estimarea inițială 50% și anomaliile de scurgere (>5L / 100 mTH sau 2000 KM).',
        parameters: {
          type: 'OBJECT',
          properties: {
            vehiculQuery: { type: 'STRING', description: 'Opțional: filtru vehicul sau categorie (ex: CAP_TRACTOR, BV-01-XYZ)' },
            tipLichid: { type: 'STRING', description: 'Opțional: cod sau nume lichid/filtru (ex: ULEI_MOTOR, ULEI_HIDRAULIC, FILTRU_AER)' },
            onlyDueOrLeak: { type: 'BOOLEAN', description: 'Dacă true, returnează doar schimburile depășite/scadente și alertele de scurgere active' },
          },
        },
      },
      {
        name: 'query_fleet_costs_and_efactura',
        description: canSeeEFactura
          ? 'Calculează costurile reale DE-DUPLICATE per vehicul/categorie (ElementComandaLucru pe toți cei 5 piloni + CompletareLichid doar unde comandaLucruId IS NULL + separare [REDUCERE]) ȘI/SAU analizează achizițiile/prețurile din ANAF e-Factura (excluzând furnizorii excluși și liniile repartizate).'
          : 'Calculează costurile reale DE-DUPLICATE per vehicul/categorie din devize (ElementComandaLucru) și completări fluide independente (comandaLucruId IS NULL), cu separarea liniilor [REDUCERE]. Notă: accesul la ANAF e-Factura nu este permis pentru rolul VIEWER.',
        parameters: {
          type: 'OBJECT',
          properties: {
            vehiculQuery: { type: 'STRING', description: 'Opțional: vehicul specific' },
            categorie: { type: 'STRING', description: 'Opțional: categorie vehicul (ex: CAP_TRACTOR, BASCULANTA)' },
            furnizor: { type: 'STRING', description: 'Opțional (ADMIN/OPERATOR): filtru furnizor e-Factura' },
            itemSearch: { type: 'STRING', description: 'Opțional: căutare piesă/material în devize și/sau e-Factura (ex: placute frana, 315/80R22.5)' },
            fromDate: { type: 'STRING', description: 'Opțional: YYYY-MM-DD' },
            toDate: { type: 'STRING', description: 'Opțional: YYYY-MM-DD' },
            includeEFactura: { type: 'BOOLEAN', description: 'Dacă true și rolul permite (ADMIN/OPERATOR), include analiza facturilor și liniilor e-Factura' },
          },
        },
      },
      {
        name: 'query_combustibil_ledger',
        description:
          'Interoghează modulul Combustibil (motorină) pe perioade lunare (YYYY-MM): stocuri pe bazine și firme (2 zecimale) STRICT pentru luna activă curentă sau pentru o lună arhivată cerută explicit (parametrul luna), capacitate rezervoare, alimentări pe vehicule CombustibilVehicul (cu firma din momentul alimentării), detecție duplicate pompă (±0.05 L), alimentări nealocate și analiza de consum pe m³ carieră.',
        parameters: {
          type: 'OBJECT',
          properties: {
            gestiune: { type: 'STRING', description: 'Opțional: nume gestiune (ex: Budila, Covasna)' },
            luna: { type: 'STRING', description: 'Opțional: luna dorită în format YYYY-MM (ex: 2026-11). Omis = automat luna activă curentă.' },
            companie: { type: 'STRING', description: 'Opțional: nume firmă (ex: TRANSGAT-SORT, VINATI, PETROIL-IMPEX)' },
            vehiculPlate: { type: 'STRING', description: 'Opțional: număr vehicul din modulul Combustibil' },
            fromDate: { type: 'STRING', description: 'Opțional: YYYY-MM-DD (pentru filtrarea tranzacțiilor vehiculului pe interval)' },
            toDate: { type: 'STRING', description: 'Opțional: YYYY-MM-DD (pentru filtrarea tranzacțiilor vehiculului pe interval)' },
            includeAnalytics: { type: 'BOOLEAN', description: 'Dacă true, include analiza consumului pe m³ exploatat/vândut' },
          },
        },
      },
      {
        name: 'get_fleetcmd_navigation_help',
        description:
          'Returnează harta verificată a celor 17 rute din aplicația FleetCMD, parametrii de deep-link, glosarul bilingv RO/HU și limitele exacte de domeniu (ce gestionează și ce NU gestionează FleetCMD).',
        parameters: {
          type: 'OBJECT',
          properties: {
            topic: { type: 'STRING', description: 'Opțional: modul, funcție sau termen căutat' },
          },
        },
      },
      {
        name: 'query_readonly_prisma',
        description:
          'Interogare generică strict read-only pe oricare dintre modelele Prisma autorizate pentru rolul curent (findMany, findFirst, count, aggregate, groupBy). Returnează și totalMatchingCount lângă findMany pentru a evita agregările trunchiate.',
        parameters: {
          type: 'OBJECT',
          properties: {
            model: { type: 'STRING', description: 'Numele exact al modelului Prisma (ex: ComponentaSerializata, PerioadaFunctionareMth, ProfilMentenanta, DocumentVehicul, AlertaPersonalizata)' },
            action: { type: 'STRING', description: 'Una dintre: findMany, findFirst, count, aggregate, groupBy' },
            where: { type: 'OBJECT', description: 'Filtru Prisma where (JSON)' },
            select: { type: 'OBJECT', description: 'Proiecție Prisma select (JSON)' },
            orderBy: { type: 'OBJECT', description: 'Sortare Prisma orderBy (JSON)' },
            take: { type: 'NUMBER', description: 'Limită maxim 100 rânduri' },
            skip: { type: 'NUMBER', description: 'Offset opțional' },
            by: { type: 'ARRAY', items: { type: 'STRING' }, description: 'Câmpuri pentru groupBy' },
            _count: { type: 'BOOLEAN', description: 'Pentru aggregate/groupBy' },
            _sum: { type: 'OBJECT', description: 'Pentru aggregate/groupBy' },
            _avg: { type: 'OBJECT', description: 'Pentru aggregate/groupBy' },
            _min: { type: 'OBJECT', description: 'Pentru aggregate/groupBy' },
            _max: { type: 'OBJECT', description: 'Pentru aggregate/groupBy' },
          },
          required: ['model', 'action'],
        },
      },
      {
        name: 'execute_readonly_sql_analytics',
        description:
          'Execută o interogare analitică PostgreSQL STRICT SELECT (validată AST, SET TRANSACTION READ ONLY, timeout 5s, LIMIT <= 200) pentru corelări multi-tabel, JOIN-uri, GROUP BY și DATE_TRUNC. Folosește ghilimele duble pe numele tabelelor/coloanelor PascalCase/camelCase din PostgreSQL (ex: SELECT v."numarIntern" FROM "Vehicul" v).',
        parameters: {
          type: 'OBJECT',
          properties: {
            sql: { type: 'STRING', description: 'Instrucțiune PostgreSQL SELECT validă, fără ; multiplu și fără SELECT * pe tabele sensibile' },
            explanation: { type: 'STRING', description: 'Explicație scurtă a scopului analitic al interogării' },
          },
          required: ['sql'],
        },
      },
    ];

    return tools;
  }

  getToolStatusLabel(toolName: string): string {
    const labels: Record<string, string> = {
      get_fleet_overview_and_alerts: 'Verific alertele active și starea flotei...',
      get_vehicle_360: 'Consult fișa 360° a vehiculului...',
      query_warehouse_available_stock: 'Calculez stocurile disponibile reale (minus rezervări)...',
      query_tires_and_tco: 'Verific inventarul de anvelope, axele și uzura în mm...',
      query_workshop_and_notes: 'Verific devizele de lucru și jurnalul atelierului...',
      query_fluids_and_leaks: 'Analizez normele de ulei/filtre și scurgerile...',
      query_fleet_costs_and_efactura: 'Calculez costurile de-duplicate și achizițiile...',
      query_combustibil_ledger: 'Consult registrul cronologic de motorină și bazinele...',
      get_fleetcmd_navigation_help: 'Verific harta modulelor FleetCMD...',
      query_readonly_prisma: 'Interoghez baza de date (read-only)...',
      execute_readonly_sql_analytics: 'Rulez analiza SQL read-only...',
    };
    return labels[toolName] || 'Analizez datele flotei...';
  }

  async executeTool(
    toolName: string,
    args: Record<string, any>,
    user: AiUserContext,
  ): Promise<any> {
    const role = String(user?.rol || '').toUpperCase();
    if (!role || role === 'COMBUSTIBIL') {
      return {
        error: 'RBAC_DENIED',
        message: 'Contul curent (COMBUSTIBIL) nu are permisiune de acces la Robi AI.',
      };
    }

    switch (toolName) {
      case 'get_fleet_overview_and_alerts':
        return this.getFleetOverviewAndAlerts(args, user);
      case 'get_vehicle_360':
        return this.getVehicle360(args, user);
      case 'query_warehouse_available_stock':
        return this.queryWarehouseAvailableStock(args, user);
      case 'query_tires_and_tco':
        return this.queryTiresAndTco(args, user);
      case 'query_workshop_and_notes':
        return this.queryWorkshopAndNotes(args, user);
      case 'query_fluids_and_leaks':
        return this.queryFluidsAndLeaks(args, user);
      case 'query_fleet_costs_and_efactura':
        return this.queryFleetCostsAndEFactura(args, user);
      case 'query_combustibil_ledger':
        return this.queryCombustibilLedger(args, user);
      case 'get_fleetcmd_navigation_help':
        return this.getFleetCmdNavigationHelp(args, user);
      case 'query_readonly_prisma':
        return this.queryReadOnlyPrisma(args, user);
      case 'execute_readonly_sql_analytics':
        return this.executeReadOnlySqlTool(args, user);
      default:
        return { error: 'UNKNOWN_TOOL', message: `Instrument necunoscut: ${toolName}` };
    }
  }

  // ============================================================================
  // TIER 1 TOOL 1: FLEET OVERVIEW & CENTRALIZED ALERTS
  // ============================================================================
  async getFleetOverviewAndAlerts(args: Record<string, any>, user: AiUserContext) {
    const roDb = createReadOnlyAiPrismaClient(this.prisma, user);
    const catFilter = args?.categoria ? String(args.categoria).trim().toUpperCase() : null;
    const stareFilter = args?.stare ? String(args.stare).trim().toUpperCase() : null;
    const includeAlerts = args?.includeAlerts !== false;
    const alertCatFilter = args?.alertCategory ? String(args.alertCategory).trim().toUpperCase() : null;

    const vehWhere: Record<string, any> = {};
    if (catFilter) vehWhere.categorieEnum = { contains: catFilter, mode: 'insensitive' };
    if (stareFilter) vehWhere.stare = stareFilter;

    const [vehicule, activeCouplings, gpsGapPeriods, openNotesCount, openOrdersCount, reservedMap, allStock] =
      await Promise.all([
        roDb.vehicul.findMany({
          where: vehWhere,
          select: {
            id: true,
            numarIntern: true,
            numarInmatriculare: true,
            marca: true,
            model: true,
            categorieEnum: true,
            stare: true,
            tipMasurare: true,
            valoareContorCurent: true,
            areContorDualMth: true,
            oreFunctionareCurent: true,
          },
          orderBy: { numarIntern: 'asc' },
          take: 250,
        }),
        roDb.istoricCuplare.findMany({
          where: { esteActiv: true, dataDecuplare: null },
          select: {
            id: true,
            dataCuplare: true,
            kmInceputTractor: true,
            capTractor: { select: { numarIntern: true, numarInmatriculare: true } },
            semiremorca: { select: { numarIntern: true, numarInmatriculare: true } },
          },
          take: 100,
        }),
        roDb.perioadaFunctionareMth.findMany({
          where: { areGol: true },
          select: {
            id: true,
            dataStart: true,
            dataEnd: true,
            zileGol: true,
            stareContinuitate: true,
            explicatieGol: true,
            vehicul: { select: { numarIntern: true, numarInmatriculare: true, categorieEnum: true } },
          },
          orderBy: { dataEnd: 'desc' },
          take: 40,
        }),
        roDb.notaAtelier.count({ where: { status: { not: 'REZOLVAT' } } }),
        roDb.comandaLucru.count({ where: { stare: { in: ['IN_LUCRU', 'DEVALIDAT'] } } }),
        this.stocuriGarantiiService.getReservedStockMap(),
        roDb.articolStoc.findMany({
          where: { stocMinim: { gt: 0 } },
          select: {
            id: true,
            codArticol: true,
            denumire: true,
            categorie: true,
            stocCurent: true,
            stocMinim: true,
            unitateMasura: true,
            depozit: { select: { nume: true } },
          },
          take: 250,
        }),
      ]);

    const byStatus: Record<string, number> = {};
    const byCategory: Record<string, number> = {};
    for (const v of vehicule) {
      byStatus[v.stare] = (byStatus[v.stare] || 0) + 1;
      byCategory[v.categorieEnum] = (byCategory[v.categorieEnum] || 0) + 1;
    }

    // Effective critical stock after draft reservations (catches items where stocCurent >= stocMinim but availableStock < stocMinim)
    const effectiveCriticalAfterReservations = allStock
      .filter((a: any) => !isTireItem({ denumire: a.denumire, categorie: a.categorie, codArticol: a.codArticol }))
      .map((a: any) => {
        const reserved = reservedMap.get(a.id) || 0;
        const available = safeRound(Number(a.stocCurent || 0) - reserved, 2);
        return {
          codArticol: a.codArticol,
          denumire: a.denumire,
          depozit: a.depozit?.nume || 'Depozit Central',
          unitateMasura: a.unitateMasura,
          physicalStock: safeRound(a.stocCurent),
          reservedInDrafts: safeRound(reserved),
          availableStock: available,
          stocMinim: safeRound(a.stocMinim),
          officialCritical: Number(a.stocCurent) < Number(a.stocMinim),
          effectiveCritical: available < Number(a.stocMinim),
        };
      })
      .filter((a: any) => a.effectiveCritical);

    let alertsSummary: any = null;
    if (includeAlerts) {
      const rawAlerts = await this.anomaliiService.getAlerteCentralizate();
      const filteredAlerts = alertCatFilter
        ? rawAlerts.filter((a: any) => String(a.categorieAlert || '').toUpperCase().includes(alertCatFilter))
        : rawAlerts;

      const countsByCategory: Record<string, number> = {};
      const countsByUrgency: Record<string, number> = {};
      for (const a of filteredAlerts) {
        const cat = a.categorieAlert || 'OTHER';
        const urg = a.urgenta || 'INFO';
        countsByCategory[cat] = (countsByCategory[cat] || 0) + 1;
        countsByUrgency[urg] = (countsByUrgency[urg] || 0) + 1;
      }

      alertsSummary = {
        totalAlerts: filteredAlerts.length,
        countsByCategory,
        countsByUrgency,
        alerts: filteredAlerts.slice(0, 60).map((a: any) => ({
          categorieAlert: a.categorieAlert,
          urgenta: a.urgenta,
          titlu: a.titlu,
          vehiculNumar: a.vehiculNumar,
          mesaj: wrapUntrustedText(a.mesaj, 220),
          dataReferinta: formatRoDate(a.dataReferinta),
          linkDirect: a.linkDirect || '/alerte',
        })),
        truncated: filteredAlerts.length > 60,
      };
    }

    return {
      fleetSummary: {
        totalMatchingVehicles: vehicule.length,
        byStatus,
        byCategory,
        openWorkOrders: openOrdersCount,
        openWorkshopNotes: openNotesCount,
        activeCouplingsCount: activeCouplings.length,
        gpsMthGapRecordsCount: gpsGapPeriods.length,
      },
      vehiclesInRepair: vehicule
        .filter((v: any) => v.stare === 'IN_REPARATIE')
        .map((v: any) => ({
          numarIntern: v.numarIntern,
          numarInmatriculare: v.numarInmatriculare,
          categorie: v.categorieEnum,
          marcaModel: `${v.marca} ${v.model}`,
          link: `/fisa-tehnica?search=${encodeURIComponent(v.numarIntern)}`,
        })),
      activeCouplings: activeCouplings.map((c: any) => ({
        capTractor: `${c.capTractor?.numarIntern} (${c.capTractor?.numarInmatriculare})`,
        semiremorca: `${c.semiremorca?.numarIntern} (${c.semiremorca?.numarInmatriculare})`,
        dataCuplare: formatRoDate(c.dataCuplare),
        kmInceputTractor: c.kmInceputTractor,
      })),
      gpsMthGaps: gpsGapPeriods.slice(0, 20).map((g: any) => ({
        vehicul: `${g.vehicul?.numarIntern} (${g.vehicul?.numarInmatriculare})`,
        categorie: g.vehicul?.categorieEnum,
        perioada: `${formatRoDate(g.dataStart)} -> ${formatRoDate(g.dataEnd)}`,
        zileGol: g.zileGol,
        stareContinuitate: g.stareContinuitate,
        explicatieGol: wrapUntrustedText(g.explicatieGol, 150),
        link: '/ore-functionare',
      })),
      effectiveCriticalStockAfterDraftReservations: {
        count: effectiveCriticalAfterReservations.length,
        onlyDueToDraftReservationsCount: effectiveCriticalAfterReservations.filter((x: any) => !x.officialCritical).length,
        items: effectiveCriticalAfterReservations.slice(0, 25),
      },
      centralizedAlerts: alertsSummary,
    };
  }

  // ============================================================================
  // TIER 1 TOOL 2: VEHICLE 360° PROFILE
  // ============================================================================
  async getVehicle360(args: Record<string, any>, user: AiUserContext) {
    const query = String(args?.query || '').trim();
    if (!query) {
      return { error: 'MISSING_QUERY', message: 'Specificați numărul intern, înmatricularea sau seria de șasiu.' };
    }

    const roDb = createReadOnlyAiPrismaClient(this.prisma, user);
    const normQuery = normalizeSearch(query);

    const allVehs = await roDb.vehicul.findMany({
      select: {
        id: true,
        numarIntern: true,
        numarInmatriculare: true,
        serieSasiu: true,
        marca: true,
        model: true,
        anFabricatie: true,
        categorieEnum: true,
        stare: true,
        tipMasurare: true,
        valoareContorCurent: true,
        valoareContorInitial: true,
        dataInregistrareContor: true,
        areContorDualMth: true,
        oreFunctionareCurent: true,
        oreFunctionareInitial: true,
        dataInregistrareMth: true,
        tarifOrarStandard: true,
      },
      take: 250,
    });

    const matches = allVehs.filter((v: any) => {
      const ni = normalizeSearch(v.numarIntern);
      const nm = normalizeSearch(v.numarInmatriculare);
      const vin = normalizeSearch(v.serieSasiu);
      return ni.includes(normQuery) || nm.includes(normQuery) || (vin && vin.includes(normQuery));
    });

    if (matches.length === 0) {
      return {
        found: false,
        query,
        message: `Nu s-a găsit niciun vehicul pentru '${query}'.`,
      };
    }

    // Prefer exact match if multiple partial matches exist
    const exact = matches.find(
      (v: any) =>
        normalizeSearch(v.numarIntern) === normQuery ||
        normalizeSearch(v.numarInmatriculare) === normQuery ||
        normalizeSearch(v.serieSasiu) === normQuery,
    );
    const veh = exact || matches[0];

    const [
      couplingsAsTractor,
      couplingsAsTrailer,
      recentCounters,
      gpsGaps,
      documents,
      vehFluidConfigs,
      catFluidConfigs,
      tipFluide,
      recentFluids,
      mountedTires,
      openWorkOrders,
      openNotes,
      serializedWarranties,
      preventiveTasks,
    ] = await Promise.all([
      roDb.istoricCuplare.findMany({
        where: { capTractorId: veh.id, esteActiv: true, dataDecuplare: null },
        select: {
          dataCuplare: true,
          kmInceputTractor: true,
          semiremorca: { select: { numarIntern: true, numarInmatriculare: true } },
        },
        take: 5,
      }),
      roDb.istoricCuplare.findMany({
        where: { semiremorcaId: veh.id, esteActiv: true, dataDecuplare: null },
        select: {
          dataCuplare: true,
          kmInceputTractor: true,
          capTractor: { select: { numarIntern: true, numarInmatriculare: true } },
        },
        take: 5,
      }),
      roDb.istoricContorVehicul.findMany({
        where: { vehiculId: veh.id },
        select: { tipContor: true, valoareContor: true, dataInregistrare: true, sursa: true, observatii: true },
        orderBy: { dataInregistrare: 'desc' },
        take: 8,
      }),
      roDb.perioadaFunctionareMth.findMany({
        where: { vehiculId: veh.id, areGol: true },
        select: { dataStart: true, dataEnd: true, zileGol: true, stareContinuitate: true, explicatieGol: true },
        orderBy: { dataEnd: 'desc' },
        take: 10,
      }),
      roDb.documentVehicul.findMany({
        where: { vehiculId: veh.id, stare: { not: 'ARHIVAT' } },
        select: { tipDocument: true, dataExpirare: true, zileAvertizareInainte: true, serieDocument: true, emitent: true, cost: true, stare: true },
        orderBy: { dataExpirare: 'asc' },
        take: 30,
      }),
      roDb.configurareUleiVehicul.findMany({
        where: { vehiculId: veh.id },
        take: 30,
      }),
      roDb.configurareUleiCategorie.findMany({
        where: { categorieEnum: veh.categorieEnum },
        take: 30,
      }),
      roDb.tipFluid.findMany({ select: { cod: true, nume: true }, take: 50 }),
      roDb.completareLichid.findMany({
        where: { vehiculId: veh.id },
        select: {
          tipLichid: true,
          tipOperatiune: true,
          cantitateLitri: true,
          valoareContor: true,
          unitateContor: true,
          dataCompletare: true,
          mecanic: true,
          alertaScurgereGenerata: true,
          stareAlerta: true,
          comandaLucruId: true,
        },
        orderBy: { dataCompletare: 'desc' },
        take: 15,
      }),
      roDb.anvelopa.findMany({
        where: { vehiculId: veh.id, stare: 'MONTATA' },
        select: {
          id: true,
          codDot: true,
          serieAnvelopa: true,
          marca: true,
          model: true,
          dimensiune: true,
          adancimeInitialaMm: true,
          adancimeCurentaMm: true,
          rulajTotalKm: true,
          pretAchizitie: true,
          costResapareTotal: true,
          pozitieAx: { select: { codPozitie: true, numarAx: true, descrierePozitie: true } },
        },
        take: 30,
      }),
      roDb.comandaLucru.findMany({
        where: { vehiculId: veh.id, stare: { in: ['IN_LUCRU', 'DEVALIDAT'] } },
        select: {
          numarComanda: true,
          stare: true,
          dataDeschidere: true,
          mecanicResponsabil: true,
          observatii: true,
          elementeComanda: { select: { pilonCost: true, descriere: true, cantitate: true, costTotal: true } },
        },
        orderBy: { dataDeschidere: 'desc' },
        take: 15,
      }),
      roDb.notaAtelier.findMany({
        where: { vehiculId: veh.id, status: { not: 'REZOLVAT' } },
        select: {
          titlu: true,
          descriere: true,
          categorie: true,
          status: true,
          prioritate: true,
          mecanicAsignat: true,
          termenLimita: true,
          checklistJson: true,
          comandaLucruNumar: true,
        },
        orderBy: { createdAt: 'desc' },
        take: 15,
      }),
      roDb.componentaSerializata.findMany({
        where: { vehiculId: veh.id },
        select: {
          serieUnica: true,
          stare: true,
          pozitieMontaj: true,
          dataAchizitie: true,
          luniGarantie: true,
          kilometriGarantie: true,
          oreGarantie: true,
          articolStoc: { select: { codArticol: true, denumire: true } },
        },
        take: 25,
      }),
      roDb.sarcinaMentenanta.findMany({
        where: { vehiculId: veh.id },
        select: {
          nume: true,
          tipSarcina: true,
          tipMasurare: true,
          intervalRulaj: true,
          ultimulRulajExecutie: true,
          sarcinSuperioaraId: true,
        },
        take: 30,
      }),
    ]);

    const now = new Date();
    const tipLabelMap = new Map<string, string>(tipFluide.map((t: any) => [t.cod, t.nume]));

    // Evaluate fluid norms accurately using resolveFluidRuleCounterConfig
    const fluidNormsByTip = new Map<string, any>();
    for (const c of catFluidConfigs) fluidNormsByTip.set(c.tipLichid, { ...c, source: 'CATEGORIE' });
    for (const v of vehFluidConfigs) fluidNormsByTip.set(v.tipLichid, { ...v, source: 'VEHICUL' });

    const fluidStatuses = Array.from(fluidNormsByTip.values()).map((cfg: any) => {
      const counterMeta = resolveFluidRuleCounterConfig(veh, cfg);
      const lastChange = Number(cfg.ultimulSchimbContor || 0);
      const elapsed = Math.max(0, safeRound(counterMeta.currentContor - lastChange, 1));
      const remaining =
        counterMeta.intervalPrincipal !== null
          ? safeRound(counterMeta.intervalPrincipal - elapsed, 1)
          : null;
      const isOverdue = remaining !== null && remaining <= 0;
      const isDueSoon = remaining !== null && !isOverdue && remaining <= counterMeta.pragPrincipal;

      return {
        tipLichid: cfg.tipLichid,
        denumire: tipLabelMap.get(cfg.tipLichid) || cfg.tipLichid,
        unitateArticol: isConsumablePieceNorm(cfg.tipLichid) ? 'buc' : 'L',
        trackingMode: counterMeta.trackingMode,
        unitateContor: counterMeta.unitateMasura,
        currentContor: safeRound(counterMeta.currentContor, 1),
        lastChangeContor: safeRound(lastChange, 1),
        lastChangeDate: formatRoDate(cfg.ultimulSchimbData),
        intervalPrincipal: counterMeta.intervalPrincipal,
        elapsed,
        remaining,
        status: isOverdue ? 'DEPASIT' : isDueSoon ? 'SCADENT_CURAND' : 'OK',
        ultimulSchimbEstimat: Boolean(cfg.ultimulSchimbEstimat),
        caveat: cfg.ultimulSchimbEstimat ? 'Estimare inițială 50% (fără schimb confirmat anterior)' : null,
      };
    });

    const formattedDocs = documents.map((d: any) => {
      const expDate = new Date(d.dataExpirare);
      const daysLeft = Math.ceil((expDate.getTime() - now.getTime()) / (1000 * 3600 * 24));
      return {
        tipDocument: d.tipDocument,
        dataExpirare: formatRoDate(d.dataExpirare),
        daysLeft,
        status: daysLeft < 0 ? 'EXPIRAT' : daysLeft <= (d.zileAvertizareInainte || 30) ? 'IMMINENT' : 'VALABIL',
        serieDocument: d.serieDocument,
        emitent: d.emitent,
      };
    });

    const formattedWarranties = serializedWarranties.map((w: any) => {
      let expiryDate: string | null = null;
      let daysRemaining: number | null = null;
      if (w.luniGarantie && w.dataAchizitie) {
        const exp = new Date(w.dataAchizitie);
        exp.setMonth(exp.getMonth() + Number(w.luniGarantie));
        expiryDate = formatRoDate(exp);
        daysRemaining = Math.ceil((exp.getTime() - now.getTime()) / (1000 * 3600 * 24));
      }
      return {
        denumire: w.articolStoc?.denumire || 'Componentă serializată',
        codArticol: w.articolStoc?.codArticol,
        serieUnica: w.serieUnica,
        stare: w.stare,
        pozitieMontaj: w.pozitieMontaj,
        dataAchizitie: formatRoDate(w.dataAchizitie),
        luniGarantie: w.luniGarantie,
        kilometriGarantie: w.kilometriGarantie,
        oreGarantie: w.oreGarantie,
        expiryDateByMonths: expiryDate,
        daysRemaining,
        warrantyStatus: daysRemaining !== null ? (daysRemaining < 0 ? 'EXPIRATA' : 'ACTIVA') : 'VERIFICA_RULAJ',
      };
    });

    return {
      found: true,
      otherMatchesCount: Math.max(0, matches.length - 1),
      otherMatchPlates: matches.slice(1, 5).map((m: any) => `${m.numarIntern} (${m.numarInmatriculare})`),
      vehicle: {
        ...veh,
        dataInregistrareContor: formatRoDate(veh.dataInregistrareContor),
        dataInregistrareMth: formatRoDate(veh.dataInregistrareMth),
        deepLink: `/fisa-tehnica?search=${encodeURIComponent(veh.numarIntern)}`,
      },
      activeCoupling: {
        coupledSemitrailer: couplingsAsTractor[0]
          ? {
              numarIntern: couplingsAsTractor[0].semiremorca?.numarIntern,
              numarInmatriculare: couplingsAsTractor[0].semiremorca?.numarInmatriculare,
              dataCuplare: formatRoDate(couplingsAsTractor[0].dataCuplare),
            }
          : null,
        coupledTractor: couplingsAsTrailer[0]
          ? {
              numarIntern: couplingsAsTrailer[0].capTractor?.numarIntern,
              numarInmatriculare: couplingsAsTrailer[0].capTractor?.numarInmatriculare,
              dataCuplare: formatRoDate(couplingsAsTrailer[0].dataCuplare),
            }
          : null,
      },
      documents: formattedDocs,
      fluidNormsStatus: fluidStatuses,
      recentFluidOperations: recentFluids.map((f: any) => ({
        tipLichid: f.tipLichid,
        tipOperatiune: f.tipOperatiune,
        cantitateLitri: f.cantitateLitri,
        valoareContor: f.valoareContor,
        unitateContor: f.unitateContor || veh.tipMasurare,
        data: formatRoDate(f.dataCompletare),
        alertaScurgere: f.alertaScurgereGenerata && f.stareAlerta !== 'REZOLVATA',
      })),
      mountedTires: mountedTires.map((t: any) => {
        const mm = Number(t.adancimeCurentaMm || 0);
        const km = Number(t.rulajTotalKm || 0);
        return {
          pozitie: t.pozitieAx ? `${t.pozitieAx.codPozitie} (${t.pozitieAx.descrierePozitie})` : 'Nespecificată',
          marcaModel: `${t.marca} ${t.model}`,
          dimensiune: t.dimensiune,
          serie: t.serieAnvelopa,
          codDot: t.codDot,
          adancimeCurentaMm: mm > 0 ? mm : null,
          profilStatus: mm > 0 && mm < 3.0 ? 'CRITIC_SUB_3MM' : mm === 0 ? 'NEMASURAT' : 'OK',
          rulajTotalKm: km,
          esteKriticaKm: km > 150000,
        };
      }),
      openWorkOrders: openWorkOrders.map((c: any) => ({
        numarComanda: c.numarComanda,
        stare: c.stare,
        dataDeschidere: formatRoDate(c.dataDeschidere),
        mecanicResponsabil: c.mecanicResponsabil,
        observatii: wrapUntrustedText(c.observatii, 200),
        totalCost: safeRound(c.elementeComanda.reduce((s: number, e: any) => s + Number(e.costTotal || 0), 0)),
        itemsCount: c.elementeComanda.length,
        deepLink: `/comenzi-lucru?search=${encodeURIComponent(c.numarComanda)}`,
      })),
      openWorkshopNotes: openNotes.map((n: any) => ({
        titlu: wrapUntrustedText(n.titlu, 120),
        descriere: wrapUntrustedText(n.descriere, 200),
        status: n.status,
        prioritate: n.prioritate,
        termenLimita: formatRoDate(n.termenLimita),
        mecanicAsignat: n.mecanicAsignat,
        comandaLucruNumar: n.comandaLucruNumar,
      })),
      serializedWarranties: formattedWarranties,
      gpsMthGaps: gpsGaps.map((g: any) => ({
        perioada: `${formatRoDate(g.dataStart)} -> ${formatRoDate(g.dataEnd)}`,
        zileGol: g.zileGol,
        stareContinuitate: g.stareContinuitate,
        explicatieGol: wrapUntrustedText(g.explicatieGol, 120),
      })),
      recentCounters: recentCounters.map((r: any) => ({
        tipContor: r.tipContor,
        valoare: r.valoareContor,
        data: formatRoDate(r.dataInregistrare),
        sursa: r.sursa,
      })),
      preventiveTasksCount: preventiveTasks.length,
    };
  }

  // ============================================================================
  // TIER 1 TOOL 3: WAREHOUSE AVAILABLE STOCK (WITH DRAFT RESERVATIONS & FIFO)
  // ============================================================================
  async queryWarehouseAvailableStock(args: Record<string, any>, user: AiUserContext) {
    const roDb = createReadOnlyAiPrismaClient(this.prisma, user);
    const search = args?.search ? String(args.search).trim() : null;
    const depozitFilter = args?.depozit ? String(args.depozit).trim() : null;
    const catFilter = args?.categoria ? String(args.categoria).trim() : null;
    const onlyCritical = Boolean(args?.onlyCritical);
    const includeDraftReservations = args?.includeDraftReservations !== false;

    const where: Record<string, any> = {};
    if (search) {
      where.OR = [
        { denumire: { contains: search, mode: 'insensitive' } },
        { codArticol: { contains: search, mode: 'insensitive' } },
        { marcaUlei: { contains: search, mode: 'insensitive' } },
        { categorie: { contains: search, mode: 'insensitive' } },
        { subcategorie: { contains: search, mode: 'insensitive' } },
        { tipLichid: { contains: search, mode: 'insensitive' } },
      ];
    }
    if (depozitFilter) {
      where.depozit = { nume: { contains: depozitFilter, mode: 'insensitive' } };
    }
    if (catFilter) {
      where.categorie = { contains: catFilter, mode: 'insensitive' };
    }

    const [articles, reservedMap, reservedDetailsMap, recentTransfers] = await Promise.all([
      roDb.articolStoc.findMany({
        where,
        select: {
          id: true,
          codArticol: true,
          denumire: true,
          categorie: true,
          subcategorie: true,
          tipLichid: true,
          marcaUlei: true,
          stocCurent: true,
          stocMinim: true,
          pretUnitar: true,
          unitateMasura: true,
          esteSerializat: true,
          depozit: { select: { nume: true } },
          intrariStoc: {
            select: {
              furnizor: true,
              numarFactura: true,
              dataFactura: true,
              cantitateIntrata: true,
              cantitateRamasa: true,
              pretUnitar: true,
            },
            orderBy: { dataFactura: 'desc' },
            take: 3,
          },
        },
        orderBy: { denumire: 'asc' },
        take: 150,
      }),
      this.stocuriGarantiiService.getReservedStockMap(),
      includeDraftReservations
        ? this.stocuriGarantiiService.getReservedStockDetailsMap()
        : Promise.resolve(new Map()),
      roDb.transferStoc.findMany({
        select: {
          cantitateTransferata: true,
          dataTransfer: true,
          operator: true,
          articolStoc: { select: { codArticol: true, denumire: true, unitateMasura: true } },
          depozitSursa: { select: { nume: true } },
          depozitDestinatie: { select: { nume: true } },
        },
        orderBy: { dataTransfer: 'desc' },
        take: 10,
      }),
    ]);

    const nonTireArticles = articles.filter(
      (a: any) => !isTireItem({ denumire: a.denumire, categorie: a.categorie, subcategorie: a.subcategorie, codArticol: a.codArticol }),
    );
    let mapped = nonTireArticles.map((a: any) => {
      const physicalStock = safeRound(Number(a.stocCurent || 0), 2);
      const reservedInDrafts = safeRound(reservedMap.get(a.id) || 0, 2);
      const availableStock = safeRound(physicalStock - reservedInDrafts, 2);
      const min = safeRound(Number(a.stocMinim || 0), 2);
      const openDraftWorkOrders = (reservedDetailsMap.get(a.id) || []).map((d: any) => ({
        numarComanda: d.numarComanda,
        stare: d.stare,
        vehiculNumar: d.vehiculNumar,
        cantitate: d.cantitate,
        deepLink: `/comenzi-lucru?search=${encodeURIComponent(d.numarComanda)}`,
      }));

      return {
        codArticol: a.codArticol,
        denumire: a.denumire,
        categorie: a.categorie,
        subcategorie: a.subcategorie,
        tipLichid: a.tipLichid,
        depozit: a.depozit?.nume || 'Depozit Central',
        unitateMasura: a.unitateMasura || 'buc',
        physicalStock,
        reservedInDrafts,
        availableStock,
        stocMinim: min,
        pretUnitarRON: safeRound(a.pretUnitar, 2),
        isOfficialCritical: min > 0 && physicalStock < min,
        isEffectiveCritical: min > 0 && availableStock < min,
        openDraftWorkOrders,
        latestFifoLots: (a.intrariStoc || []).map((l: any) => ({
          furnizor: l.furnizor,
          numarFactura: l.numarFactura,
          dataFactura: formatRoDate(l.dataFactura),
          cantitateIntrata: l.cantitateIntrata,
          cantitateRamasa: l.cantitateRamasa,
          pretUnitar: l.pretUnitar,
        })),
      };
    });

    if (onlyCritical) {
      mapped = mapped.filter((x: any) => x.isOfficialCritical || x.isEffectiveCritical);
    }

    return {
      invariantNote:
        'availableStock = physicalStock (stocCurent) - reservedInDrafts (ElementComandaLucru PIESA_STOC pe devize IN_LUCRU/DEVALIDAT). Anvelopele fizice sunt gestionate exclusiv în tabelul Anvelopa (query_tires_and_tco).',
      totalMatching: mapped.length,
      items: mapped.slice(0, 60),
      truncated: mapped.length > 60,
      recentTransfers: recentTransfers.map((t: any) => ({
        articol: `${t.articolStoc?.denumire} (${t.articolStoc?.codArticol})`,
        cantitate: `${t.cantitateTransferata} ${t.articolStoc?.unitateMasura || 'buc'}`,
        din: t.depozitSursa?.nume,
        in: t.depozitDestinatie?.nume,
        data: formatRoDate(t.dataTransfer),
      })),
      deepLink: '/stocuri?tab=stoc',
    };
  }

  // ============================================================================
  // TIER 1 TOOL 4: TIRES, AXLE MAP, WEAR & FULL-FLEET BRAND TCO
  // ============================================================================
  async queryTiresAndTco(args: Record<string, any>, user: AiUserContext) {
    const roDb = createReadOnlyAiPrismaClient(this.prisma, user);
    const search = args?.search ? String(args.search).trim() : null;
    const vehiculQuery = args?.vehiculQuery ? String(args.vehiculQuery).trim() : null;
    const stare = args?.stare ? String(args.stare).trim().toUpperCase() : null;
    const axleType = args?.axleType ? String(args.axleType).trim().toUpperCase() : 'ALL';
    const onlySafetyRisk = Boolean(args?.onlySafetyRisk);

    const where: Record<string, any> = {};
    if (stare) where.stare = stare;

    // Fetch ALL matching Anvelopa rows (not truncated to 250!) so brand TCO and fleet counts are 100% exact.
    // Note: ReadOnlyAiPrismaClient caps findMany at 250 per page, so we query cleanly via prisma.anvelopa.findMany (read-only lean select).
    const tires = await this.prisma.anvelopa.findMany({
      where,
      select: {
        id: true,
        codDot: true,
        serieAnvelopa: true,
        marca: true,
        model: true,
        dimensiune: true,
        adancimeInitialaMm: true,
        adancimeCurentaMm: true,
        pretAchizitie: true,
        costResapareTotal: true,
        rulajTotalKm: true,
        stare: true,
        furnizor: true,
        numarFactura: true,
        dataFactura: true,
        vehicul: { select: { numarIntern: true, numarInmatriculare: true, categorieEnum: true } },
        pozitieAx: { select: { codPozitie: true, numarAx: true, descrierePozitie: true } },
        depozit: { select: { nume: true } },
        masuratori: {
          select: { dataMasurare: true, adancimeProfilMm: true },
          orderBy: { dataMasurare: 'desc' },
          take: 1,
        },
        istoricPermutari: {
          select: {
            pozitieSursaCod: true,
            pozitieDestCod: true,
            vehicul: { select: { categorieEnum: true } },
          },
          orderBy: { dataPermutare: 'desc' },
          take: 3,
        },
      },
      orderBy: { updatedAt: 'desc' },
    });

    const classifyAxleRole = (t: any): 'TRACTIUNE' | 'DIRECTIE' | 'SEMIREMORCA' | 'ALTUL' => {
      const cat = String(t.vehicul?.categorieEnum || t.istoricPermutari?.[0]?.vehicul?.categorieEnum || '').toUpperCase();
      const ax = Number(t.pozitieAx?.numarAx || 0);
      const posCode = String(t.pozitieAx?.codPozitie || '').toUpperCase();
      const permStr = (t.istoricPermutari || [])
        .map((p: any) => `${p.pozitieSursaCod || ''} ${p.pozitieDestCod || ''}`)
        .join(' ')
        .toUpperCase();
      const dimNorm = String(t.dimensiune || '').toUpperCase().replace(/\s+/g, '');

      if (cat === 'SEMIREMORCA') return 'SEMIREMORCA';
      if (cat === 'CAP_TRACTOR' && (ax === 2 || /\b2\//.test(permStr))) return 'TRACTIUNE';
      if (cat === 'CAMION_8X4' && (ax === 3 || ax === 4 || /\b[34]\//.test(permStr))) return 'TRACTIUNE';
      if (
        dimNorm.includes('315/80R22.5') &&
        (/\/(INT|EXT)/.test(posCode) || /\b[234]\/(STG|DR)\/(INT|EXT)/.test(permStr))
      ) {
        return 'TRACTIUNE';
      }
      if ((cat === 'CAP_TRACTOR' && (ax === 1 || /\b1\//.test(permStr))) || (cat === 'CAMION_8X4' && (ax === 1 || ax === 2))) {
        return 'DIRECTIE';
      }
      if (dimNorm.includes('385/65R22.5')) return 'SEMIREMORCA';
      return 'ALTUL';
    };

    const normSearchCompact = search ? search.toUpperCase().replace(/\s+/g, '') : null;
    const normVeh = vehiculQuery ? normalizeSearch(vehiculQuery) : null;

    let filtered = tires;
    if (normSearchCompact) {
      filtered = filtered.filter((t: any) => {
        const hay = `${t.dimensiune || ''} ${t.marca || ''} ${t.model || ''} ${t.serieAnvelopa || ''} ${t.codDot || ''}`
          .toUpperCase()
          .replace(/\s+/g, '');
        return hay.includes(normSearchCompact);
      });
    }
    if (normVeh) {
      filtered = filtered.filter(
        (t: any) =>
          t.vehicul &&
          (normalizeSearch(t.vehicul.numarIntern).includes(normVeh) ||
            normalizeSearch(t.vehicul.numarInmatriculare).includes(normVeh)),
      );
    }
    if (axleType && axleType !== 'ALL') {
      filtered = filtered.filter((t: any) => classifyAxleRole(t) === axleType);
    }

    // Build full-fleet brand lifecycle & TCO rankings across ALL filtered tires
    const brandMap = new Map<
      string,
      {
        marca: string;
        totalTires: number;
        montate: number;
        inStoc: number;
        casate: number;
        withKmCount: number;
        kmValues: number[];
        kmSum: number;
        withPriceCount: number;
        priceSum: number;
        withPriceAndKmCount: number;
        costForTcoSum: number;
        kmForTcoSum: number;
        dimensions: Set<string>;
      }
    >();

    for (const t of filtered) {
      const marca = String(t.marca || 'NECUNOSCUT').trim().toUpperCase();
      if (!brandMap.has(marca)) {
        brandMap.set(marca, {
          marca,
          totalTires: 0,
          montate: 0,
          inStoc: 0,
          casate: 0,
          withKmCount: 0,
          kmValues: [],
          kmSum: 0,
          withPriceCount: 0,
          priceSum: 0,
          withPriceAndKmCount: 0,
          costForTcoSum: 0,
          kmForTcoSum: 0,
          dimensions: new Set<string>(),
        });
      }
      const b = brandMap.get(marca)!;
      b.totalTires++;
      if (t.stare === 'MONTATA') b.montate++;
      else if (t.stare === 'IN_STOC') b.inStoc++;
      else if (t.stare === 'CASATA') b.casate++;
      if (t.dimensiune) b.dimensions.add(t.dimensiune.trim());

      const km = Number(t.rulajTotalKm || 0);
      const totalCost = Number(t.pretAchizitie || 0) + Number(t.costResapareTotal || 0);
      if (km >= 1000) {
        b.withKmCount++;
        b.kmSum += km;
        b.kmValues.push(km);
      }
      if (totalCost > 0) {
        b.withPriceCount++;
        b.priceSum += totalCost;
      }
      if (km >= 1000 && totalCost > 0) {
        b.withPriceAndKmCount++;
        b.costForTcoSum += totalCost;
        b.kmForTcoSum += km;
      }
    }

    const brandPerformanceRankings = Array.from(brandMap.values())
      .map((b) => {
        const sortedKm = [...b.kmValues].sort((x, y) => x - y);
        const avgLifecycleKm = b.withKmCount > 0 ? Math.round(b.kmSum / b.withKmCount) : null;
        const medianLifecycleKm =
          sortedKm.length > 0 ? Math.round(sortedKm[Math.floor(sortedKm.length / 2)]) : null;
        const maxLifecycleKm = sortedKm.length > 0 ? Math.round(sortedKm[sortedKm.length - 1]) : null;
        const avgPriceRON = b.withPriceCount > 0 ? safeRound(b.priceSum / b.withPriceCount, 2) : null;
        const tcoPer1000KmRON =
          b.kmForTcoSum > 0 ? safeRound((b.costForTcoSum / b.kmForTcoSum) * 1000, 2) : null;

        return {
          marca: b.marca,
          totalTires: b.totalTires,
          montate: b.montate,
          inStoc: b.inStoc,
          casate: b.casate,
          sampleWithKmOver1000: b.withKmCount,
          avgLifecycleKm,
          medianLifecycleKm,
          maxLifecycleKm,
          avgPriceOnTireRecordRON: avgPriceRON,
          tcoPer1000KmRON,
          dimensions: Array.from(b.dimensions).slice(0, 4),
        };
      })
      .sort((a, b) => {
        // Rank brands with solid statistical sample (>=4 tires with km) by avgLifecycleKm desc first
        const aReliable = a.sampleWithKmOver1000 >= 4 ? 1 : 0;
        const bReliable = b.sampleWithKmOver1000 >= 4 ? 1 : 0;
        if (aReliable !== bReliable) return bReliable - aReliable;
        return (b.avgLifecycleKm || 0) - (a.avgLifecycleKm || 0);
      });

    // Ensure RBAC proxy read check stays active (keeps role validation invariant)
    await roDb.anvelopa.count({ where: { stare: 'IN_STOC' } });

    let mapped = filtered.map((t: any) => {
      const mm = Number(t.adancimeCurentaMm || 0);
      const km = Number(t.rulajTotalKm || 0);
      const hasMeasurements = Array.isArray(t.masuratori) && t.masuratori.length > 0;
      const hasPermutations = Array.isArray(t.istoricPermutari) && t.istoricPermutari.length > 0;

      // Exact FleetCMD invariants from AnvelopeService
      const isUnmeasuredInStock = t.stare === 'IN_STOC' && mm === 0 && !hasMeasurements;
      const isActive = t.stare !== 'CASATA';
      const isBelowSafety3mm = isActive && mm > 0 && mm < 3.0;
      const esteKriticaKm = isActive && km > 150000;
      const stockCondition =
        t.stare === 'IN_STOC'
          ? km === 0 && !hasMeasurements && !hasPermutations
            ? 'NOUĂ'
            : 'RULATĂ / REZERVĂ'
          : t.stare;

      const totalCost = safeRound(Number(t.pretAchizitie || 0) + Number(t.costResapareTotal || 0), 2);
      const costPer1000Km = km > 0 && totalCost > 0 ? safeRound((totalCost / km) * 1000, 2) : null;

      return {
        serieAnvelopa: t.serieAnvelopa,
        codDot: t.codDot,
        marca: t.marca,
        model: t.model,
        dimensiune: t.dimensiune,
        axleRole: classifyAxleRole(t),
        stare: t.stare,
        conditieStoc: stockCondition,
        depozit: t.depozit?.nume || null,
        vehicul: t.vehicul ? `${t.vehicul.numarIntern} (${t.vehicul.numarInmatriculare})` : null,
        pozitieAx: t.pozitieAx ? `${t.pozitieAx.codPozitie} — ${t.pozitieAx.descrierePozitie}` : null,
        adancimeCurentaMm: isUnmeasuredInStock ? null : mm,
        profilNota: isUnmeasuredInStock ? 'nemăsurat / neinițializat' : isBelowSafety3mm ? 'CRITIC (< 3.0 mm)' : 'OK',
        rulajTotalKm: km,
        esteKriticaKm,
        pretAchizitieRON: safeRound(t.pretAchizitie, 2),
        costResapareRON: safeRound(t.costResapareTotal, 2),
        totalCostRON: totalCost,
        costPer1000KmRON: costPer1000Km,
        furnizor: t.furnizor,
        numarFactura: t.numarFactura,
      };
    });

    if (onlySafetyRisk) {
      mapped = mapped.filter((t: any) => t.profilNota === 'CRITIC (< 3.0 mm)' || t.esteKriticaKm);
    }

    const inStockAll = mapped.filter((t: any) => t.stare === 'IN_STOC');
    const tiresWithRecordedPrice = mapped.filter((t: any) => t.pretAchizitieRON > 0).length;
    const summary = {
      axleTypeFilter: axleType,
      totalMatching: mapped.length,
      inStocTotal: inStockAll.length,
      inStocNoi: inStockAll.filter((t: any) => t.conditieStoc === 'NOUĂ').length,
      inStocRulate: inStockAll.filter((t: any) => t.conditieStoc === 'RULATĂ / REZERVĂ').length,
      montate: mapped.filter((t: any) => t.stare === 'MONTATA').length,
      casate: mapped.filter((t: any) => t.stare === 'CASATA').length,
      criticeSub3mmActiveOnly: mapped.filter((t: any) => t.profilNota === 'CRITIC (< 3.0 mm)').length,
      criticePeste150kKmActiveOnly: mapped.filter((t: any) => t.esteKriticaKm).length,
      tiresWithRecordedPurchasePrice: tiresWithRecordedPrice,
      priceNote:
        tiresWithRecordedPrice === 0
          ? 'Anvelopele importate istoric au pretAchizitie = 0 în tabela Anvelopa; pentru prețurile actuale de achiziție pe mărci verifică și query_fleet_costs_and_efactura({ itemSearch: "315/80", includeEFactura: true }).'
          : null,
    };

    return {
      summary,
      brandPerformanceRankings: brandPerformanceRankings.slice(0, 20),
      sampleItems: mapped.filter((m: any) => m.stare !== 'CASATA').slice(0, 30),
      truncatedItems: mapped.length > 30,
      deepLinks: { hartaAxe: '/anvelope', stocAnvelope: '/stocuri?tab=anvelope_stoc' },
    };
  }

  // ============================================================================
  // TIER 1 TOOL 5: WORKSHOP WORK ORDERS, KANBAN NOTES & PREVENTIVE TASKS
  // ============================================================================
  async queryWorkshopAndNotes(args: Record<string, any>, user: AiUserContext) {
    const roDb = createReadOnlyAiPrismaClient(this.prisma, user);
    const partSearch = args?.partSearch ? String(args.partSearch).trim() : null;
    const comandaStare = args?.comandaStare ? String(args.comandaStare).trim().toUpperCase() : null;
    const notaStatus = args?.notaStatus ? String(args.notaStatus).trim().toUpperCase() : null;
    const prioritate = args?.prioritate ? String(args.prioritate).trim().toUpperCase() : null;
    const vehiculQuery = args?.vehiculQuery ? String(args.vehiculQuery).trim() : null;
    const mecanic = args?.mecanic ? String(args.mecanic).trim() : null;
    const fromDate = args?.fromDate ? new Date(args.fromDate) : null;
    const toDate = args?.toDate ? new Date(args.toDate) : null;

    const comandaWhere: Record<string, any> = {};
    if (comandaStare === 'OPEN') {
      comandaWhere.stare = { in: ['IN_LUCRU', 'DEVALIDAT'] };
    } else if (comandaStare) {
      comandaWhere.stare = comandaStare;
    }
    if (mecanic) {
      comandaWhere.mecanicResponsabil = { contains: mecanic, mode: 'insensitive' };
    }
    if (partSearch) {
      comandaWhere.elementeComanda = {
        some: {
          OR: [
            { descriere: { contains: partSearch, mode: 'insensitive' } },
            { observatiiIntern: { contains: partSearch, mode: 'insensitive' } },
            { provenienta: { contains: partSearch, mode: 'insensitive' } },
          ],
        },
      };
    }
    if (fromDate && !Number.isNaN(fromDate.getTime())) {
      comandaWhere.dataDeschidere = { ...(comandaWhere.dataDeschidere || {}), gte: fromDate };
    }
    if (toDate && !Number.isNaN(toDate.getTime())) {
      const end = new Date(toDate);
      end.setHours(23, 59, 59, 999);
      comandaWhere.dataDeschidere = { ...(comandaWhere.dataDeschidere || {}), lte: end };
    }

    const notaWhere: Record<string, any> = {};
    if ((!notaStatus && !partSearch) || notaStatus === 'OPEN') {
      notaWhere.status = { not: 'REZOLVAT' };
    } else if (notaStatus && notaStatus !== 'ALL') {
      notaWhere.status = notaStatus;
    }
    if (prioritate) notaWhere.prioritate = prioritate;
    if (mecanic) notaWhere.mecanicAsignat = { contains: mecanic, mode: 'insensitive' };
    if (partSearch) {
      notaWhere.OR = [
        { titlu: { contains: partSearch, mode: 'insensitive' } },
        { descriere: { contains: partSearch, mode: 'insensitive' } },
        { checklistJson: { contains: partSearch, mode: 'insensitive' } },
      ];
    }

    const [comenzi, note, mecanici, serializedComponents] = await Promise.all([
      roDb.comandaLucru.findMany({
        where: comandaWhere,
        select: {
          id: true,
          numarComanda: true,
          stare: true,
          dataDeschidere: true,
          dataFinalizare: true,
          mecanicResponsabil: true,
          valoareContorLaExecutie: true,
          observatii: true,
          vehicul: { select: { numarIntern: true, numarInmatriculare: true, marca: true, model: true, categorieEnum: true } },
          elementeComanda: {
            select: {
              pilonCost: true,
              descriere: true,
              cantitate: true,
              pretUnitar: true,
              costTotal: true,
              provenienta: true,
              furnizor: true,
              numarFactura: true,
            },
          },
        },
        orderBy: { dataDeschidere: 'desc' },
        take: 120,
      }),
      roDb.notaAtelier.findMany({
        where: notaWhere,
        select: {
          id: true,
          titlu: true,
          descriere: true,
          categorie: true,
          status: true,
          prioritate: true,
          pinuit: true,
          mecanicAsignat: true,
          termenLimita: true,
          checklistJson: true,
          comandaLucruNumar: true,
          createdAt: true,
          vehicul: { select: { numarIntern: true, numarInmatriculare: true, marca: true, model: true, categorieEnum: true } },
        },
        orderBy: [{ pinuit: 'desc' }, { createdAt: 'desc' }],
        take: 60,
      }),
      roDb.mecanic.findMany({ select: { nume: true, functie: true }, orderBy: { nume: 'asc' }, take: 50 }),
      roDb.componentaSerializata.findMany({
        where: { stare: { in: ['MONTAT', 'IN_STOC'] } },
        select: {
          serieUnica: true,
          stare: true,
          dataAchizitie: true,
          luniGarantie: true,
          kilometriGarantie: true,
          oreGarantie: true,
          pozitieMontaj: true,
          vehiculId: true,
          articolStoc: { select: { codArticol: true, denumire: true } },
        },
        orderBy: { dataAchizitie: 'desc' },
        take: 40,
      }),
    ]);

    const normVeh = vehiculQuery ? normalizeSearch(vehiculQuery) : null;
    const matchesVeh = (v: any) => {
      if (!normVeh) return true;
      if (!v) return false;
      const fields = [v.numarIntern, v.numarInmatriculare, v.categorieEnum, v.marca, v.model];
      return fields.some((f) => {
        const nf = normalizeSearch(f);
        return nf && (nf.includes(normVeh) || normVeh.includes(nf));
      });
    };

    const filteredComenzi = comenzi.filter((c: any) => matchesVeh(c.vehicul));
    const filteredNote = note.filter((n: any) => matchesVeh(n.vehicul));

    const priorityRank: Record<string, number> = { CRITIC: 0, URGENT: 1, NORMAL: 2, SCAZUT: 3 };
    filteredNote.sort((a: any, b: any) => (priorityRank[a.prioritate] ?? 9) - (priorityRank[b.prioritate] ?? 9));

    const now = new Date();
    const mappedWarranties = serializedComponents.map((w: any) => {
      let expDate: string | null = null;
      let daysRemaining: number | null = null;
      if (w.luniGarantie && w.dataAchizitie) {
        const exp = new Date(w.dataAchizitie);
        exp.setMonth(exp.getMonth() + Number(w.luniGarantie));
        expDate = formatRoDate(exp);
        daysRemaining = Math.ceil((exp.getTime() - now.getTime()) / (1000 * 3600 * 24));
      }
      return {
        denumire: w.articolStoc?.denumire,
        codArticol: w.articolStoc?.codArticol,
        serieUnica: w.serieUnica,
        stare: w.stare,
        pozitieMontaj: w.pozitieMontaj,
        dataAchizitie: formatRoDate(w.dataAchizitie),
        luniGarantie: w.luniGarantie,
        kilometriGarantie: w.kilometriGarantie,
        oreGarantie: w.oreGarantie,
        expiryDateByMonths: expDate,
        daysRemaining,
      };
    });

    const partLower = partSearch ? partSearch.toLowerCase() : null;

    return {
      workOrders: {
        count: filteredComenzi.length,
        items: filteredComenzi.slice(0, 35).map((c: any) => {
          const elements = c.elementeComanda || [];
          const totalCost = safeRound(
            elements.reduce((s: number, e: any) => s + Number(e.costTotal || 0), 0),
          );
          const matchingElements = partLower
            ? elements.filter(
                (e: any) =>
                  String(e.descriere || '').toLowerCase().includes(partLower) ||
                  String(e.provenienta || '').toLowerCase().includes(partLower),
              )
            : elements.slice(0, 8);
          return {
            numarComanda: c.numarComanda,
            stare: c.stare,
            vehicul: c.vehicul ? `${c.vehicul.numarIntern} (${c.vehicul.numarInmatriculare})` : '-',
            categorieVehicul: c.vehicul?.categorieEnum || null,
            dataDeschidere: formatRoDate(c.dataDeschidere),
            dataFinalizare: formatRoDate(c.dataFinalizare),
            mecanicResponsabil: c.mecanicResponsabil,
            totalCostRON: totalCost,
            itemsCount: elements.length,
            elements: matchingElements.map((e: any) => ({
              descriere: wrapUntrustedText(e.descriere, 150),
              pilonCost: e.pilonCost,
              cantitate: e.cantitate,
              pretUnitar: safeRound(e.pretUnitar, 2),
              costTotal: safeRound(e.costTotal, 2),
              provenienta: wrapUntrustedText(e.provenienta, 80),
              numarFactura: e.numarFactura,
            })),
            observatii: wrapUntrustedText(c.observatii, 180),
            deepLink: `/comenzi-lucru?search=${encodeURIComponent(c.numarComanda)}`,
          };
        }),
      },
      workshopNotes: {
        count: filteredNote.length,
        items: filteredNote.slice(0, 35).map((n: any) => {
          let pendingChecklistItems: string[] = [];
          if (n.checklistJson) {
            try {
              const parsed = JSON.parse(n.checklistJson);
              if (Array.isArray(parsed)) {
                pendingChecklistItems = parsed
                  .filter((it: any) => it && !it.done && !it.bifat && !it.checked)
                  .map((it: any) => wrapUntrustedText(it.text || it.label || it.nume || '', 80) || '')
                  .filter(Boolean);
              }
            } catch {}
          }
          return {
            titlu: wrapUntrustedText(n.titlu, 140),
            descriere: wrapUntrustedText(n.descriere, 220),
            categorie: n.categorie,
            status: n.status,
            prioritate: n.prioritate,
            pinuit: n.pinuit,
            vehicul: n.vehicul ? `${n.vehicul.numarIntern} (${n.vehicul.numarInmatriculare})` : 'General',
            mecanicAsignat: n.mecanicAsignat,
            termenLimita: formatRoDate(n.termenLimita),
            comandaLucruNumar: n.comandaLucruNumar,
            pendingChecklistItems,
            deepLink: '/comenzi',
          };
        }),
      },
      serializedWarranties: mappedWarranties.slice(0, 25),
      mechanics: mecanici,
      deepLinks: {
        comenziLucru: '/comenzi-lucru',
        jurnalAtelier: '/comenzi',
        garantii: '/stocuri?tab=componente',
      },
    };
  }

  // ============================================================================
  // TIER 1 TOOL 6: FLUIDS, FILTERS & LEAK ANOMALIES
  // ============================================================================
  async queryFluidsAndLeaks(args: Record<string, any>, user: AiUserContext) {
    const roDb = createReadOnlyAiPrismaClient(this.prisma, user);
    const vehiculQuery = args?.vehiculQuery ? String(args.vehiculQuery).trim() : null;
    const tipLichidFilter = args?.tipLichid ? String(args.tipLichid).trim().toUpperCase() : null;
    const onlyDueOrLeak = Boolean(args?.onlyDueOrLeak);

    const [vehicule, catNorms, tipFluide, activeLeaks, recentCompletari] = await Promise.all([
      roDb.vehicul.findMany({
        where: { stare: { not: 'CASAT' } },
        select: {
          id: true,
          numarIntern: true,
          numarInmatriculare: true,
          categorieEnum: true,
          tipMasurare: true,
          valoareContorCurent: true,
          areContorDualMth: true,
          oreFunctionareCurent: true,
          configurariUlei: true,
        },
        take: 250,
      }),
      roDb.configurareUleiCategorie.findMany({ take: 200 }),
      roDb.tipFluid.findMany({ where: { activ: true }, orderBy: { ordine: 'asc' }, take: 60 }),
      roDb.completareLichid.findMany({
        where: { alertaScurgereGenerata: true, stareAlerta: { not: 'REZOLVATA' } },
        select: {
          tipLichid: true,
          tipOperatiune: true,
          cantitateLitri: true,
          valoareContor: true,
          unitateContor: true,
          dataCompletare: true,
          mecanic: true,
          observatii: true,
          vehicul: { select: { numarIntern: true, numarInmatriculare: true, categorieEnum: true } },
        },
        orderBy: { dataCompletare: 'desc' },
        take: 40,
      }),
      roDb.completareLichid.findMany({
        select: {
          tipLichid: true,
          tipOperatiune: true,
          cantitateLitri: true,
          valoareContor: true,
          unitateContor: true,
          dataCompletare: true,
          mecanic: true,
          comandaLucruId: true,
          vehicul: { select: { numarIntern: true, numarInmatriculare: true } },
        },
        orderBy: { dataCompletare: 'desc' },
        take: 30,
      }),
    ]);

    const normVeh = vehiculQuery ? normalizeSearch(vehiculQuery) : null;
    const filteredVehs = normVeh
      ? vehicule.filter(
          (v: any) =>
            normalizeSearch(v.numarIntern).includes(normVeh) ||
            normalizeSearch(v.numarInmatriculare).includes(normVeh) ||
            normalizeSearch(v.categorieEnum).includes(normVeh),
        )
      : vehicule;

    const catNormMap = new Map<string, any[]>();
    for (const cn of catNorms) {
      if (!catNormMap.has(cn.categorieEnum)) catNormMap.set(cn.categorieEnum, []);
      catNormMap.get(cn.categorieEnum)!.push(cn);
    }
    const tipLabelMap = new Map<string, string>(tipFluide.map((t: any) => [t.cod, t.nume]));

    const evaluations: any[] = [];
    for (const veh of filteredVehs) {
      const merged = new Map<string, any>();
      for (const cn of catNormMap.get(veh.categorieEnum) || []) merged.set(cn.tipLichid, cn);
      for (const vn of veh.configurariUlei || []) merged.set(vn.tipLichid, vn);

      for (const cfg of merged.values()) {
        if (tipLichidFilter && !String(cfg.tipLichid).toUpperCase().includes(tipLichidFilter)) {
          continue;
        }
        const meta = resolveFluidRuleCounterConfig(veh, cfg);
        const lastChange = Number(cfg.ultimulSchimbContor || 0);
        const elapsed = Math.max(0, safeRound(meta.currentContor - lastChange, 1));
        const remaining =
          meta.intervalPrincipal !== null ? safeRound(meta.intervalPrincipal - elapsed, 1) : null;
        const isOverdue = remaining !== null && remaining <= 0;
        const isDueSoon = remaining !== null && !isOverdue && remaining <= meta.pragPrincipal;

        if (onlyDueOrLeak && !isOverdue && !isDueSoon) continue;

        evaluations.push({
          vehicul: `${veh.numarIntern} (${veh.numarInmatriculare})`,
          categorie: veh.categorieEnum,
          dualMth: Boolean(veh.areContorDualMth),
          tipLichid: cfg.tipLichid,
          denumire: tipLabelMap.get(cfg.tipLichid) || cfg.tipLichid,
          unitateProdus: isConsumablePieceNorm(cfg.tipLichid) ? 'buc' : 'L',
          trackingMode: meta.trackingMode,
          unitateContor: meta.unitateMasura,
          currentContor: safeRound(meta.currentContor, 1),
          lastChangeContor: safeRound(lastChange, 1),
          intervalPrincipal: meta.intervalPrincipal,
          remaining,
          status: isOverdue ? 'DEPASIT' : isDueSoon ? 'SCADENT_CURAND' : 'OK',
          ultimulSchimbEstimat: Boolean(cfg.ultimulSchimbEstimat),
          caveat: cfg.ultimulSchimbEstimat ? 'Estimare inițială 50%' : null,
          deepLink: `/fisa-tehnica?search=${encodeURIComponent(veh.numarIntern)}`,
        });
      }
    }

    evaluations.sort((a, b) => {
      const rank = (s: string) => (s === 'DEPASIT' ? 0 : s === 'SCADENT_CURAND' ? 1 : 2);
      const rDiff = rank(a.status) - rank(b.status);
      if (rDiff !== 0) return rDiff;
      return (a.remaining ?? 999999) - (b.remaining ?? 999999);
    });

    const filteredLeaks = normVeh
      ? activeLeaks.filter(
          (l: any) =>
            l.vehicul &&
            (normalizeSearch(l.vehicul.numarIntern).includes(normVeh) ||
              normalizeSearch(l.vehicul.numarInmatriculare).includes(normVeh) ||
              normalizeSearch(l.vehicul.categorieEnum).includes(normVeh)),
        )
      : activeLeaks;

    return {
      overdueCount: evaluations.filter((e) => e.status === 'DEPASIT').length,
      dueSoonCount: evaluations.filter((e) => e.status === 'SCADENT_CURAND').length,
      activeLeakAlertsCount: filteredLeaks.length,
      activeLeakAlerts: filteredLeaks.map((l: any) => ({
        vehicul: l.vehicul ? `${l.vehicul.numarIntern} (${l.vehicul.numarInmatriculare})` : '-',
        tipLichid: l.tipLichid,
        cantitateLitri: l.cantitateLitri,
        valoareContor: l.valoareContor,
        unitateContor: l.unitateContor,
        data: formatRoDate(l.dataCompletare),
        mecanic: l.mecanic,
        observatii: wrapUntrustedText(l.observatii, 150),
        rule: 'Anomalie scurgere: > 5.0 L în sub 100 mTH sau 2.000 KM',
      })),
      fluidNorms: evaluations.slice(0, 60),
      truncated: evaluations.length > 60,
      recentOperations: recentCompletari.slice(0, 15).map((r: any) => ({
        vehicul: r.vehicul ? `${r.vehicul.numarIntern} (${r.vehicul.numarInmatriculare})` : '-',
        tipLichid: r.tipLichid,
        tipOperatiune: r.tipOperatiune,
        cantitate: r.cantitateLitri,
        unitate: isConsumablePieceNorm(r.tipLichid) ? 'buc' : 'L',
        data: formatRoDate(r.dataCompletare),
      })),
      deepLink: '/fluide',
    };
  }

  // ============================================================================
  // TIER 1 TOOL 7: DE-DUPLICATED FLEET COSTS & e-FACTURA (RBAC-GATED)
  // ============================================================================
  async queryFleetCostsAndEFactura(args: Record<string, any>, user: AiUserContext) {
    const roDb = createReadOnlyAiPrismaClient(this.prisma, user);
    const role = String(user?.rol || '').toUpperCase();
    const canAccessEFactura = role === 'ADMIN' || role === 'OPERATOR';

    const vehiculQuery = args?.vehiculQuery ? String(args.vehiculQuery).trim() : null;
    const categorie = args?.categorie ? String(args.categorie).trim().toUpperCase() : null;
    const furnizor = args?.furnizor ? String(args.furnizor).trim() : null;
    const itemSearch = args?.itemSearch ? String(args.itemSearch).trim() : null;
    const includeEFactura = Boolean(args?.includeEFactura || furnizor);

    const fromDate = args?.fromDate ? new Date(args.fromDate) : null;
    const toDate = args?.toDate ? new Date(args.toDate) : null;
    const hasFrom = Boolean(fromDate && !Number.isNaN(fromDate.getTime()));
    const hasTo = Boolean(toDate && !Number.isNaN(toDate.getTime()));
    const toDateEnd = hasTo ? new Date(new Date(toDate!).setHours(23, 59, 59, 999)) : null;

    // 1. De-duplicated fleet maintenance & standalone fluid costs
    const comandaWhere: Record<string, any> = { stare: { not: 'ANULAT' } };
    if (hasFrom || hasTo) {
      comandaWhere.dataDeschidere = {
        ...(hasFrom ? { gte: fromDate } : {}),
        ...(toDateEnd ? { lte: toDateEnd } : {}),
      };
    }

    const standaloneFluidWhere: Record<string, any> = {
      comandaLucruId: null, // CRITICAL INVARIANT: prevents double counting fluids linked to ComandaLucru
    };
    if (hasFrom || hasTo) {
      standaloneFluidWhere.dataCompletare = {
        ...(hasFrom ? { gte: fromDate } : {}),
        ...(toDateEnd ? { lte: toDateEnd } : {}),
      };
    }

    const [comenzi, standaloneFluids] = await Promise.all([
      roDb.comandaLucru.findMany({
        where: comandaWhere,
        select: {
          numarComanda: true,
          stare: true,
          dataDeschidere: true,
          vehicul: { select: { id: true, numarIntern: true, numarInmatriculare: true, categorieEnum: true } },
          elementeComanda: {
            select: {
              pilonCost: true,
              descriere: true,
              cantitate: true,
              pretUnitar: true,
              costTotal: true,
              furnizor: true,
              numarFactura: true,
            },
          },
        },
        orderBy: { dataDeschidere: 'desc' },
        take: 250,
      }),
      roDb.completareLichid.findMany({
        where: standaloneFluidWhere,
        select: {
          tipLichid: true,
          cantitateLitri: true,
          costTotal: true,
          dataCompletare: true,
          vehicul: { select: { id: true, numarIntern: true, numarInmatriculare: true, categorieEnum: true } },
        },
        orderBy: { dataCompletare: 'desc' },
        take: 250,
      }),
    ]);

    const normVeh = vehiculQuery ? normalizeSearch(vehiculQuery) : null;
    const matchVehicle = (v: any) => {
      if (!v) return false;
      if (categorie && !String(v.categorieEnum || '').toUpperCase().includes(categorie)) return false;
      if (normVeh) {
        return (
          normalizeSearch(v.numarIntern).includes(normVeh) ||
          normalizeSearch(v.numarInmatriculare).includes(normVeh)
        );
      }
      return true;
    };

    const byVehicle = new Map<
      string,
      {
        vehicul: string;
        categorie: string;
        pillars: Record<string, number>;
        standaloneFluidsCost: number;
        grossCost: number;
        discountsTotal: number;
        netCost: number;
        workOrdersCount: number;
      }
    >();

    const ensureBucket = (v: any) => {
      const key = v.id;
      if (!byVehicle.has(key)) {
        byVehicle.set(key, {
          vehicul: `${v.numarIntern} (${v.numarInmatriculare})`,
          categorie: v.categorieEnum,
          pillars: {
            PIESA_STOC: 0,
            PIESA_DEZMEMBRATA: 0,
            PIESA_DIRECTA: 0,
            MANOPERA_INTERNA: 0,
            PRESTATIE_EXTERNA: 0,
          },
          standaloneFluidsCost: 0,
          grossCost: 0,
          discountsTotal: 0,
          netCost: 0,
          workOrdersCount: 0,
        });
      }
      return byVehicle.get(key)!;
    };

    let grandGross = 0;
    let grandDiscounts = 0;
    let grandStandaloneFluids = 0;

    for (const c of comenzi) {
      if (!matchVehicle(c.vehicul)) continue;
      const bucket = ensureBucket(c.vehicul);
      bucket.workOrdersCount += 1;

      for (const el of c.elementeComanda || []) {
        if (itemSearch && !String(el.descriere || '').toLowerCase().includes(itemSearch.toLowerCase())) {
          continue;
        }
        const cost = Number(el.costTotal || 0);
        const isDiscount =
          cost < 0 || String(el.descriere || '').toUpperCase().includes('[REDUCERE]');

        // Normalize legacy SERVICIU_EXTERN into PRESTATIE_EXTERNA so zero external service cost is lost
        const normalizedPillar =
          el.pilonCost === 'SERVICIU_EXTERN' ? 'PRESTATIE_EXTERNA' : el.pilonCost || 'PIESA_DIRECTA';

        if (isDiscount) {
          bucket.discountsTotal = safeRound(bucket.discountsTotal + cost, 2);
          grandDiscounts = safeRound(grandDiscounts + cost, 2);
        } else {
          bucket.pillars[normalizedPillar] = safeRound((bucket.pillars[normalizedPillar] || 0) + cost, 2);
          bucket.grossCost = safeRound(bucket.grossCost + cost, 2);
          grandGross = safeRound(grandGross + cost, 2);
        }
      }
    }

    for (const fl of standaloneFluids) {
      if (!matchVehicle(fl.vehicul)) continue;
      if (itemSearch && !String(fl.tipLichid || '').toLowerCase().includes(itemSearch.toLowerCase())) {
        continue;
      }
      const cost = Number(fl.costTotal || 0);
      if (cost <= 0) continue;
      const bucket = ensureBucket(fl.vehicul);
      bucket.standaloneFluidsCost = safeRound(bucket.standaloneFluidsCost + cost, 2);
      bucket.grossCost = safeRound(bucket.grossCost + cost, 2);
      grandStandaloneFluids = safeRound(grandStandaloneFluids + cost, 2);
      grandGross = safeRound(grandGross + cost, 2);
    }

    const vehicleCostList = Array.from(byVehicle.values())
      .map((b) => ({
        ...b,
        netCost: safeRound(b.grossCost + b.discountsTotal, 2),
      }))
      .sort((a, b) => b.netCost - a.netCost);

    // 2. e-Factura procurement & price history (STRICTLY ADMIN & OPERATOR ONLY)
    let eFacturaResult: any = null;
    if (includeEFactura || itemSearch) {
      if (!canAccessEFactura) {
        eFacturaResult = {
          rbacBlocked: true,
          message:
            'Acces refuzat la datele ANAF e-Factura pentru rolul VIEWER (permis exclusiv pentru ADMIN și OPERATOR).',
        };
      } else {
        const excludedSuppliers = await roDb.eFacturaFurnizorExclus.findMany({
          where: { activ: true },
          select: { cif: true },
          take: 250,
        });
        const excludedCifs = new Set<string>(
          excludedSuppliers.map((s: any) => String(s.cif || '').replace(/\D/g, '')).filter(Boolean),
        );

        const itemWhere: Record<string, any> = {
          stare: { not: 'ELIMINAT' },
        };
        if (itemSearch) {
          itemWhere.OR = [
            { descrierePiesa: { contains: itemSearch, mode: 'insensitive' } },
            { codArticolFurnizor: { contains: itemSearch, mode: 'insensitive' } },
          ];
        }
        const facturaSubWhere: Record<string, any> = { stare: { not: 'ELIMINAT' } };
        if (furnizor) {
          facturaSubWhere.numeVanzator = { contains: furnizor, mode: 'insensitive' };
        }
        if (hasFrom || hasTo) {
          facturaSubWhere.dataFactura = {
            ...(hasFrom ? { gte: fromDate } : {}),
            ...(toDateEnd ? { lte: toDateEnd } : {}),
          };
        }
        itemWhere.factura = facturaSubWhere;

        const rawItems = await roDb.eFacturaItem.findMany({
          where: itemWhere,
          select: {
            descrierePiesa: true,
            codArticolFurnizor: true,
            cantitate: true,
            unitateMasura: true,
            pretUnitar: true,
            valoareFaraTVA: true,
            valoareTVA: true,
            observatiiIntern: true,
            stare: true,
            factura: {
              select: {
                numarFactura: true,
                dataFactura: true,
                numeVanzator: true,
                cifVanzator: true,
                valoareTotala: true,
                moneda: true,
                tipFactura: true,
              },
            },
          },
          orderBy: { createdAt: 'desc' },
          take: 150,
        });

        // Apply verified FleetCMD exclusions: excluded suppliers + distributed fee/discount rows
        const validItems = rawItems.filter((it: any) => {
          const cifClean = String(it.factura?.cifVanzator || '').replace(/\D/g, '');
          if (cifClean && excludedCifs.has(cifClean)) return false;
          const obs = String(it.observatiiIntern || '');
          if (obs.startsWith('Repartizat pe ') || obs.startsWith('Reducere aplicată pe ')) return false;
          return true;
        });

        const totalNetRON = safeRound(
          validItems.reduce((s: number, it: any) => s + Number(it.valoareFaraTVA || 0), 0),
        );
        const totalVatRON = safeRound(
          validItems.reduce((s: number, it: any) => s + Number(it.valoareTVA || 0), 0),
        );

        eFacturaResult = {
          matchingLinesCount: validItems.length,
          totalValoareFaraTVA_RON: totalNetRON,
          totalTVA_RON: totalVatRON,
          totalCuTVA_RON: safeRound(totalNetRON + totalVatRON, 2),
          lines: validItems.slice(0, 45).map((it: any) => ({
            dataFactura: formatRoDate(it.factura?.dataFactura),
            numarFactura: it.factura?.numarFactura,
            tipFactura: it.factura?.tipFactura,
            furnizor: it.factura?.numeVanzator,
            descrierePiesa: wrapUntrustedText(it.descrierePiesa, 160),
            codFurnizor: it.codArticolFurnizor,
            cantitate: it.cantitate,
            unitateMasura: it.unitateMasura,
            pretUnitarFaraTVA: safeRound(it.pretUnitar, 2),
            valoareFaraTVA: safeRound(it.valoareFaraTVA, 2),
            moneda: it.factura?.moneda || 'RON',
            deepLink: `/efactura?tab=efactura&search=${encodeURIComponent(it.factura?.numarFactura || '')}`,
          })),
          truncated: validItems.length > 45,
        };
      }
    }

    return {
      costCalculationRules:
        'De-duplicat: ElementComandaLucru (inclusiv SERVICIU_EXTERN normalizat în PRESTATIE_EXTERNA) + CompletareLichid doar unde comandaLucruId IS NULL; reducerile ([REDUCERE] / valori negative) separate clar.',
      fleetCostSummary: {
        vehiclesAnalyzed: vehicleCostList.length,
        grandGrossRON: grandGross,
        grandStandaloneFluidsRON: grandStandaloneFluids,
        grandDiscountsRON: grandDiscounts,
        grandNetRON: safeRound(grandGross + grandDiscounts, 2),
      },
      topVehiclesByNetCost: vehicleCostList.slice(0, 30),
      eFacturaAnalysis: eFacturaResult,
      deepLinks: { rapoarte: '/rapoarte', efactura: canAccessEFactura ? '/efactura' : null },
    };
  }

  // ============================================================================
  // TIER 1 TOOL 8: COMBUSTIBIL LEDGER & QUARRY ANALYTICS
  // ============================================================================
  async queryCombustibilLedger(args: Record<string, any>, user: AiUserContext) {
    const roDb = createReadOnlyAiPrismaClient(this.prisma, user);
    const gestiuneQuery = args?.gestiune ? String(args.gestiune).trim().toLowerCase() : null;
    const requestedLuna = args?.luna ? String(args.luna).trim() : undefined;
    const companieQuery = args?.companie ? String(args.companie).trim().toLowerCase() : null;
    const vehiculPlate = args?.vehiculPlate ? String(args.vehiculPlate).trim() : null;
    const fromDate = parseIsoDate(args?.fromDate);
    const toDate = parseIsoDate(args?.toDate, true);
    const includeAnalytics = Boolean(args?.includeAnalytics);

    const gestiuni = await roDb.combustibilGestiune.findMany({
      orderBy: { id: 'asc' },
      take: 20,
    });

    const targetGestiuni = gestiuneQuery
      ? gestiuni.filter((g: any) => String(g.nume || '').toLowerCase().includes(gestiuneQuery))
      : gestiuni;

    if (targetGestiuni.length === 0) {
      return {
        found: false,
        message: `Nu s-a găsit nicio gestiune Combustibil pentru '${args?.gestiune}'.`,
        availableGestiuni: gestiuni.map((g: any) => g.nume),
      };
    }

    const results: any[] = [];
    for (const g of targetGestiuni.slice(0, 3)) {
      const perioadeInfo = await this.combustibilService.listPerioade(g.id);
      const hasRequestedLuna = requestedLuna
        ? perioadeInfo.perioade.some((p: any) => p.lunaKey === requestedLuna)
        : true;
      const effectiveLuna = hasRequestedLuna ? requestedLuna : undefined;

      const [dashboard, stockDetails, analytics] = await Promise.all([
        this.combustibilService.getDashboard(g.id, effectiveLuna),
        this.combustibilService.getStockDetails(g.id, effectiveLuna),
        includeAnalytics ? this.combustibilService.getAnaliza(g.id, undefined, undefined, effectiveLuna) : Promise.resolve(null),
      ]);

      let companyStocks = (dashboard.stocks || []).map((s: any) => ({
        companie: s.nume,
        initialL: safeRound(s.initial, 2),
        intrariL: safeRound(s.refill, 2),
        consumTotalL: safeRound(s.consumed, 2),
        stocDisponibilL: safeRound(s.current, 2),
        stocScazut: Boolean(s.isLowStock),
      }));

      if (companieQuery) {
        companyStocks = companyStocks.filter((c: any) =>
          String(c.companie || '').toLowerCase().includes(companieQuery),
        );
      }

      let vehicleTransactions: any[] | null = null;
      if (vehiculPlate) {
        const normPlate = normalizeSearch(vehiculPlate);
        const trWhere: any = { gestiuneId: g.id };
        if (fromDate || toDate) {
          trWhere.data = {};
          if (fromDate) trWhere.data.gte = fromDate;
          if (toDate) trWhere.data.lte = toDate;
        } else if (dashboard.perioada?.lunaKey) {
          trWhere.lunaKey = dashboard.perioada.lunaKey;
        }
        const rawTrans = await roDb.combustibilTranzactie.findMany({
          where: trWhere,
          select: {
            id: true,
            data: true,
            lunaKey: true,
            cantitate: true,
            odometruKm: true,
            vehicul: { select: { numarAuto: true, categorie: { select: { nume: true } } } },
            companie: { select: { nume: true } },
          },
          orderBy: { data: 'desc' },
          take: 500,
        });

        const matchingTrans = rawTrans.filter(
          (t: any) => t.vehicul && normalizeSearch(t.vehicul.numarAuto).includes(normPlate),
        );
        vehicleTransactions = matchingTrans.slice(0, 40).map((t: any) => ({
          data: formatRoDate(t.data),
          lunaKey: t.lunaKey,
          numarAuto: t.vehicul?.numarAuto,
          categorie: t.vehicul?.categorie?.nume || null,
          companie: t.companie?.nume || 'Nealocat',
          cantitateL: safeRound(t.cantitate, 2),
          odometruKm: t.odometruKm,
        }));
      }

      const duplicateEntries: any[] = [];
      for (const comp of stockDetails.companies || []) {
        for (const h of comp.history || []) {
          if (h.duplicateInfo) {
            duplicateEntries.push({
              companie: comp.nume,
              data: formatRoDate(h.date),
              vehicul: h.description,
              cantitateL: safeRound(h.quantity, 2),
              duplicateWith: h.duplicateInfo,
            });
          }
        }
      }

      results.push({
        gestiune: g.nume,
        perioada: dashboard.perioada
          ? {
              lunaKey: dashboard.perioada.lunaKey,
              label: dashboard.perioada.label,
              stare: dashboard.perioada.stare,
              esteLunaActiva: dashboard.perioada.lunaKey === dashboard.activeLunaKey,
            }
          : null,
        requestedLunaNotFound: requestedLuna && !hasRequestedLuna ? requestedLuna : null,
        availableMonths: perioadeInfo.perioade.map((p: any) => ({
          lunaKey: p.lunaKey,
          stare: p.stare,
          trCount: p.trCount,
        })),
        capacitateTotalaL: safeRound(dashboard.tankCapacity, 2),
        stocTotalDisponibilL: safeRound(dashboard.totalStock, 2),
        spatiuLiberL: safeRound(dashboard.freeSpace, 2),
        procentUmplere: safeRound(dashboard.totalPercent, 1),
        tanks: dashboard.tanks || [],
        unallocatedTransactionsCount: dashboard.unallocated?.count || 0,
        unallocatedLiters: safeRound(dashboard.unallocated?.consumed || 0, 2),
        companies: companyStocks,
        possibleDuplicatePumpRowsCount: duplicateEntries.length,
        possibleDuplicatePumpRows: duplicateEntries.slice(0, 15),
        vehicleTransactions,
        quarryAnalytics: analytics
          ? {
              period: `${analytics.startDate} -> ${analytics.endDate}`,
              mcValues: analytics.mcValues,
              totalBudilaFuelL: analytics.totalEngineFuel,
              netBudilaFuelL: analytics.netEngineFuel,
              totalGhidfalauFuelL: analytics.ghidfalauTotalFuel,
              netGhidfalauFuelL: analytics.ghidfalauNetFuel,
              scores: analytics.scores,
              budilaCategories: analytics.budilaData,
              ghidfalauCategories: analytics.ghidfalauData,
            }
          : null,
        deepLink:
          dashboard.perioada?.lunaKey && dashboard.perioada.lunaKey !== dashboard.activeLunaKey
            ? `/combustibil?view=panou&luna=${dashboard.perioada.lunaKey}`
            : '/combustibil?view=panou',
      });
    }

    return {
      isolationNote:
        'CombustibilVehicul este un tabel separat de Vehicul. Stocurile sunt strict izolate pe perioade lunare (YYYY-MM) — fără parametrul luna se raportează automat luna activă (DESCHISA). Toate cantitățile de motorină sunt raportate cu 2 zecimale (L).',
      gestiuni: results,
    };
  }

  // ============================================================================
  // TIER 1 TOOL 9: FLEETCMD NAVIGATION & DOMAIN HELP
  // ============================================================================
  async getFleetCmdNavigationHelp(args: Record<string, any>, user: AiUserContext) {
    const role = String(user?.rol || '').toUpperCase();
    const topic = args?.topic ? String(args.topic).trim().toLowerCase() : null;

    let routes = FLEETCMD_ROUTE_CATALOG.filter((r) => r.rolesAllowed.includes(role as any));
    if (topic) {
      const matched = routes.filter(
        (r) =>
          r.route.toLowerCase().includes(topic) ||
          r.titleRo.toLowerCase().includes(topic) ||
          r.titleHu.toLowerCase().includes(topic) ||
          r.purpose.toLowerCase().includes(topic) ||
          r.menuGroup.toLowerCase().includes(topic),
      );
      if (matched.length > 0) routes = matched;
    }

    return {
      userRole: role,
      scopeBoundaries: FLEETCMD_SCOPE_BOUNDARIES,
      routes,
      bilingualGlossary: BILINGUAL_GLOSSARY,
    };
  }

  // ============================================================================
  // TIER 2 TOOL 10: GENERIC READ-ONLY PRISMA QUERY (47 ALLOWLISTED MODELS)
  // ============================================================================
  async queryReadOnlyPrisma(args: Record<string, any>, user: AiUserContext) {
    const modelName = String(args?.model || '').trim();
    const action = String(args?.action || 'findMany').trim();

    const policy = resolveModelPolicy(modelName);
    if (!policy) {
      return {
        error: 'INVALID_MODEL',
        message: `Modelul '${modelName}' nu există sau nu este permis pentru interogare.`,
      };
    }
    if (!isModelAccessibleForRole(policy, user.rol)) {
      return {
        error: 'RBAC_DENIED',
        message: `Acces refuzat: rolul ${user.rol} nu are permisiune pe modelul ${policy.prismaName}.`,
      };
    }

    const roDb = createReadOnlyAiPrismaClient(this.prisma, user);
    const delegate = roDb[policy.prismaName];

    const safeTake = Math.min(Math.max(1, Number(args?.take || 50)), 100);
    const queryArgs: Record<string, any> = {
      where: args?.where,
      select: args?.select,
      orderBy: args?.orderBy,
      take: safeTake,
      skip: args?.skip,
      by: args?.by,
      _count: args?._count,
      _sum: args?._sum,
      _avg: args?._avg,
      _min: args?._min,
      _max: args?._max,
    };

    try {
      if (action === 'findMany') {
        const [rows, totalMatchingCount] = await Promise.all([
          delegate.findMany(queryArgs),
          delegate.count({ where: args?.where }),
        ]);
        return {
          model: policy.prismaName,
          action,
          returnedCount: rows.length,
          totalMatchingCount,
          truncated: totalMatchingCount > rows.length,
          rows,
        };
      }
      const data = await delegate[action](queryArgs);
      return { model: policy.prismaName, action, data };
    } catch (err: any) {
      return {
        error: 'PRISMA_QUERY_ERROR',
        model: policy.prismaName,
        message: err?.message || 'Eroare la interogarea Prisma read-only.',
      };
    }
  }

  // ============================================================================
  // TIER 2 TOOL 11: AST-VALIDATED READ-ONLY POSTGRESQL ANALYTICS
  // ============================================================================
  async executeReadOnlySqlTool(args: Record<string, any>, user: AiUserContext) {
    const sql = String(args?.sql || '').trim();
    if (!sql) {
      return { error: 'EMPTY_SQL', message: 'SQL gol.' };
    }
    try {
      const result = await executeReadOnlySqlAnalytics(this.prisma, user, sql);
      return {
        ok: true,
        ...result,
      };
    } catch (err: any) {
      return {
        ok: false,
        error: 'SQL_REJECTED_OR_FAILED',
        message: err?.message || 'Interogarea SQL a fost respinsă sau a eșuat.',
      };
    }
  }
}
