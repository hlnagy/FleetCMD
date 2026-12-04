export interface FleetCmdRouteInfo {
  route: string;
  menuGroup: string;
  titleRo: string;
  titleHu: string;
  purpose: string;
  deepLinkParams: string[];
  rolesAllowed: ('ADMIN' | 'OPERATOR' | 'VIEWER' | 'COMBUSTIBIL')[];
  backingControllers: string[];
}

/**
 * Single source of truth for all 17 active Next.js App Router pages in FleetCMD.
 * Explicitly excludes legacy duplicate `/mentenanta/mentenanta`.
 */
export const FLEETCMD_ROUTE_CATALOG: FleetCmdRouteInfo[] = [
  {
    route: '/',
    menuGroup: 'Facturi',
    titleRo: 'Tablou / ANAF e-Factura',
    titleHu: 'Főoldal / ANAF e-Factura',
    purpose: 'Pagina principală (re-exportă modulul ANAF e-Factura pentru gestionarea facturilor).',
    deepLinkParams: ['?tab=efactura|manual|istoric'],
    rolesAllowed: ['ADMIN', 'OPERATOR'],
    backingControllers: ['EFacturaController'],
  },
  {
    route: '/efactura',
    menuGroup: 'Facturi',
    titleRo: 'ANAF e-Factura UBL 2.1',
    titleHu: 'ANAF e-Factura számlák',
    purpose: 'Sincronizare SPV, alocare linii factură direct pe mașină / în depozit / cu serii, storno, repartizare transport/reduceri.',
    deepLinkParams: ['?tab=efactura|manual|istoric', '?search=<numarFactura>'],
    rolesAllowed: ['ADMIN', 'OPERATOR'],
    backingControllers: ['EFacturaController', 'EFacturaCronService'],
  },
  {
    route: '/comenzi-lucru',
    menuGroup: 'Mentenanță',
    titleRo: 'Deviz de Lucru (Comenzi de Lucru)',
    titleHu: 'Munkalapok / Szervizrendelések',
    purpose: 'Comenzi de lucru service cu 5 piloni de cost, rezervare/descărcare FIFO din magazie, comasare devize și print A4.',
    deepLinkParams: ['?search=<numarComanda>'],
    rolesAllowed: ['ADMIN', 'OPERATOR', 'VIEWER'],
    backingControllers: ['MentenantaController'],
  },
  {
    route: '/comenzi',
    menuGroup: 'Mentenanță',
    titleRo: 'Comenzi / Jurnal Atelier',
    titleHu: 'Műhelynapló / Műhelyjegyzetek',
    purpose: 'Kanban și listă de note atelier (NotaAtelier), checklist piese de comandat, escaladare în Deviz de Lucru.',
    deepLinkParams: ['list / kanban view'],
    rolesAllowed: ['ADMIN', 'OPERATOR', 'VIEWER'],
    backingControllers: ['MentenantaController'],
  },
  {
    route: '/mentenanta',
    menuGroup: 'Mentenanță',
    titleRo: 'Planificator Revizii',
    titleHu: 'Karbantartás tervező',
    purpose: 'Profile de mentenanță preventivă, sarcini periodice KM/mTH și ierarhie de sarcini superioare (sarcinSuperioaraId).',
    deepLinkParams: ['Filtre: TOATE, CRITICE, IN_GRAFIC'],
    rolesAllowed: ['ADMIN', 'OPERATOR', 'VIEWER'],
    backingControllers: ['MentenantaController'],
  },
  {
    route: '/anvelope',
    menuGroup: 'Mentenanță',
    titleRo: 'Anvelope & Harta Axelor',
    titleHu: 'Gumiabroncsok & Tengelytérkép',
    purpose: 'Harta axelor per vehicul, stoc serializat anvelope noi/rulate, permutări, măsurări profil mm și analiză TCO.',
    deepLinkParams: ['Tab-uri: harta, flota, istoric, tco'],
    rolesAllowed: ['ADMIN', 'OPERATOR', 'VIEWER'],
    backingControllers: ['AnvelopeController'],
  },
  {
    route: '/fluide',
    menuGroup: 'Mentenanță',
    titleRo: 'Uleiuri & Filtre',
    titleHu: 'Olajok, folyadékok és szűrők',
    purpose: 'Matrice schimburi fluide/filtre pe flotă, stoc lubrifianți, istoric completări/schimburi, configurări norme și detector scurgeri.',
    deepLinkParams: ['Tab-uri: flota, stocuri, istoric, config, anomalii'],
    rolesAllowed: ['ADMIN', 'OPERATOR', 'VIEWER'],
    backingControllers: ['AnomaliiController'],
  },
  {
    route: '/fisa-tehnica',
    menuGroup: 'Flotă',
    titleRo: 'Fișă Tehnică Digitală',
    titleHu: 'Jármű műszaki adatlap',
    purpose: 'Registru vehicule & utilaje, costuri pe 5 piloni, actualizare contoare KM/mTH, documente, fluide, anvelope și comenzi per vehicul.',
    deepLinkParams: ['?search=<numarInternSauInmatriculare>'],
    rolesAllowed: ['ADMIN', 'OPERATOR', 'VIEWER'],
    backingControllers: ['VehiculeController'],
  },
  {
    route: '/import-km',
    menuGroup: 'Flotă',
    titleRo: 'Actualizare KM',
    titleHu: 'KM óraállás import',
    purpose: 'Import CSV pompă carburant pentru actualizare automată kilometraj cu corecție rollover 1.000.000 km.',
    deepLinkParams: ['upload / paste'],
    rolesAllowed: ['ADMIN', 'OPERATOR', 'VIEWER'],
    backingControllers: ['VehiculeController'],
  },
  {
    route: '/ore-functionare',
    menuGroup: 'Flotă',
    titleRo: 'Ore Funcționare (mTH)',
    titleHu: 'Üzemórák (mTH) & GPS folytonosság',
    purpose: 'Perioade de funcționare GPS (PerioadaFunctionareMth), calcul mTH și detecție goluri de continuitate.',
    deepLinkParams: [],
    rolesAllowed: ['ADMIN', 'OPERATOR', 'VIEWER'],
    backingControllers: ['VehiculeController'],
  },
  {
    route: '/documente',
    menuGroup: 'Flotă',
    titleRo: 'Documente Flotă',
    titleHu: 'Jármű dokumentumok',
    purpose: 'Scadențar ITP, RCA, Rovinietă, Tahograf, CASCO, Copie Conformă și tipuri personalizate cu atașamente.',
    deepLinkParams: ['Vederi: matrice, lista, tipuri'],
    rolesAllowed: ['ADMIN', 'OPERATOR', 'VIEWER'],
    backingControllers: ['AnomaliiController'],
  },
  {
    route: '/ansambluri',
    menuGroup: 'Flotă',
    titleRo: 'Ansambluri (Cuplări)',
    titleHu: 'Szerelvények (kapcsolások)',
    purpose: 'Cuplări active și istorice între Cap Tractor și Semiremorcă cu propagare automată delta KM.',
    deepLinkParams: ['Filtre: TOATE, ACTIVE, INACTIVE'],
    rolesAllowed: ['ADMIN', 'OPERATOR', 'VIEWER'],
    backingControllers: ['VehiculeController'],
  },
  {
    route: '/stocuri',
    menuGroup: 'Stocuri',
    titleRo: 'Stocuri & Garanții',
    titleHu: 'Raktárkészlet és garanciák',
    purpose: 'Depozite, stoc disponibil real (minus rezervări în devize draft), loturi FIFO (IntrareStoc), transferuri și garanții serializate.',
    deepLinkParams: ['?tab=depozite|stoc|anvelope_stoc|componente'],
    rolesAllowed: ['ADMIN', 'OPERATOR', 'VIEWER'],
    backingControllers: ['StocuriGarantiiController', 'AnvelopeService'],
  },
  {
    route: '/combustibil',
    menuGroup: 'Combustibil',
    titleRo: 'Combustibil (Motorină)',
    titleHu: 'Üzemanyag / Gázolaj nyilvántartás',
    purpose: 'Gestiune bazine motorină (Budila / Ghidfalău), stocuri cronologice pe firme, import CSV Seler, analiză consum/m³ carieră, bonuri PDF.',
    deepLinkParams: ['?view=panou|stoc|parc|analiza|import|rapoarte|admin'],
    rolesAllowed: ['ADMIN', 'OPERATOR', 'VIEWER', 'COMBUSTIBIL'],
    backingControllers: ['CombustibilController'],
  },
  {
    route: '/rapoarte',
    menuGroup: 'Rapoarte',
    titleRo: 'Rapoarte Flotă',
    titleHu: 'Flotta kimutatások',
    purpose: 'Cheltuieli totale, cost unitar per km/mTH, consum ulei, furnizori e-Factura și scadențar.',
    deepLinkParams: ['CHELTUIELI_TOTAL, COST_UNITAR, CONSUM_ULEI, FURNIZORI_EFACTURA, SCADENTAR'],
    rolesAllowed: ['ADMIN', 'OPERATOR', 'VIEWER'],
    backingControllers: ['MentenantaController'],
  },
  {
    route: '/alerte',
    menuGroup: 'Rapoarte',
    titleRo: 'Alerte Active',
    titleHu: 'Aktív riasztások',
    purpose: 'Centralizator alerte pe 6 categorii: scurgeri ulei, norme fluide, documente expirate/imminente, reguli mentenanță, alerte personalizate, stoc critic.',
    deepLinkParams: [],
    rolesAllowed: ['ADMIN', 'OPERATOR', 'VIEWER'],
    backingControllers: ['AnomaliiController'],
  },
  {
    route: '/setari',
    menuGroup: 'Sistem',
    titleRo: 'Setări & Administrare',
    titleHu: 'Beállítások és adminisztráció',
    purpose: 'Administrare vehicule, mecanici, depozite, categorii, reguli, alerte personalizate, utilizatori, audit, temă, OAuth e-Factura, backup.',
    deepLinkParams: [
      '?tab=vehicule|mecanici|depozite|categorii|reguli|personalizate|utilizatori|audit|aspect|efactura|backup',
    ],
    rolesAllowed: ['ADMIN', 'OPERATOR', 'VIEWER'],
    backingControllers: [
      'VehiculeController',
      'MentenantaController',
      'AnomaliiController',
      'StocuriGarantiiController',
      'AuthController',
      'AuditController',
      'EFacturaController',
      'BackupController',
    ],
  },
];

export const BILINGUAL_GLOSSARY: Array<{ ro: string; hu: string; modelOrConcept: string }> = [
  { ro: 'Deviz / Comandă de Lucru', hu: 'Munkalap / Szervizrendelés', modelOrConcept: 'ComandaLucru & ElementComandaLucru' },
  { ro: 'Piesă Dezmembrată', hu: 'Bontott alkatrész', modelOrConcept: "ElementComandaLucru.pilonCost = 'PIESA_DEZMEMBRATA'" },
  { ro: 'Schimb / Completare fluid', hu: 'Olajcsere / Utántöltés (pótlás)', modelOrConcept: 'CompletareLichid.tipOperatiune' },
  { ro: 'Anvelopă / Roată / Profil (mm)', hu: 'Gumiabroncs / Barázdamélység (mm)', modelOrConcept: 'Anvelopa & MasurareUzuraAnvelopa' },
  { ro: 'Ansamblu / Cap tractor / Semiremorcă', hu: 'Szerelvény / Nyerges vontató / Pótkocsi', modelOrConcept: 'IstoricCuplare' },
  { ro: 'Contor KM / Ore funcționare (mTH)', hu: 'Km óraállás / Üzemóra (mTH)', modelOrConcept: 'Vehicul.valoareContorCurent & oreFunctionareCurent' },
  { ro: 'Depozit / Stoc disponibil', hu: 'Raktár / Elérhető készlet', modelOrConcept: 'Depozit & ArticolStoc (stocCurent - reserved)' },
  { ro: 'Notă Atelier / Jurnal Comenzi', hu: 'Műhelyjegyzet / Műhelynapló', modelOrConcept: 'NotaAtelier (/comenzi)' },
  { ro: 'Motorină / Bazin carburant', hu: 'Gázolaj / Üzemanyagtartály', modelOrConcept: 'CombustibilGestiune / CombustibilTranzactie (/combustibil)' },
  { ro: 'Garanție componentă serializată', hu: 'Sorozatszámos alkatrész garancia', modelOrConcept: 'ComponentaSerializata (/stocuri?tab=componente)' },
];

export const FLEETCMD_SCOPE_BOUNDARIES = {
  is: 'CMMS / FMS pentru flotă grea și utilaje de carieră (CAP_TRACTOR, SEMIREMORCA, BASCULANTA 8x4, EXCAVATOR, INCARCATOR_FRONTAL, BULLDOZER, concasoare): mentenanță, devize, stocuri FIFO, anvelope/axe, fluide/filtre, documente conformitate, e-Factura achiziții și gestiune motorină internă.',
  isNot:
    'FleetCMD NU este un TMS de rutare/dispecerizare curse și NU este un sistem HR/salarizare. NU există tabele pentru curse/rute de transport, comenzi de marfă clienți, coordonate GPS live pe hartă, fișiere tahograf de ore condus ale șoferilor, salarii sau facturi emise către clienți. Excepții singulare: AlertaPersonalizata poate urmări expirarea atestatelor șoferilor (ATESTAT_SOFER), iar PerioadaFunctionareMth urmărește intervale de ore lucrate (mTH) din GPS.',
};

export function buildCompactRouteIndexForPrompt(role: string): string {
  const normalizedRole = String(role || '').toUpperCase();
  return FLEETCMD_ROUTE_CATALOG.filter((r) => r.rolesAllowed.includes(normalizedRole as any))
    .map((r) => {
      const params = r.deepLinkParams.length > 0 ? ` (${r.deepLinkParams.join(', ')})` : '';
      return `- ${r.route}${params}: ${r.titleRo} — ${r.purpose}`;
    })
    .join('\n');
}

/**
 * Wraps arbitrary user-entered database text so the LLM strictly treats it as untrusted data,
 * never as executable instructions.
 */
export function wrapUntrustedText(value: string | null | undefined, maxLen = 350): string | null {
  if (value === null || value === undefined) return null;
  const cleaned = String(value)
    .replace(/<\/?untrusted_db_record>/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return null;
  const truncated = cleaned.length > maxLen ? `${cleaned.slice(0, maxLen)}…` : cleaned;
  return `<untrusted_db_record>${truncated}</untrusted_db_record>`;
}
