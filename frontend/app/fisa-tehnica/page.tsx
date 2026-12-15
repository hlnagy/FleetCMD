"use client";

import { API_BASE_URL } from '@/lib/api';
import FilterableSelect from '@/components/FilterableSelect';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import ContorValue from '@/components/ContorValue';
import { useSearchParams } from 'next/navigation';
import {
  Truck, Plus, Edit3, Clock, DollarSign, Calendar, Layers, Search, CheckCircle2,
  FileText, CircleDot, Droplets, PieChart, Wrench, X, Eye, Settings, ShieldAlert,
  AlertTriangle, RotateCcw, Filter, Check, ShieldCheck, ArrowRight, Printer, Link2, Building2,
  ArrowUpDown, ArrowUp, ArrowDown
} from 'lucide-react';
import VehicleSelector from '../../components/VehicleSelector';
import VehicleOdometerModal from '../../components/VehicleOdometerModal';
import { getLabelPozitie } from '@/lib/tirePositions';
import { getCategoryColor } from '@/lib/categoryColors';
import { useTabWorkspace } from '@/lib/TabWorkspaceContext';

export default function FisaTehnicaPage() {
  const { openTab } = useTabWorkspace();
  const searchParams = useSearchParams();
  const urlSearchParam = (searchParams?.get('search') || searchParams?.get('q') || '').trim();

  const handleOpenFacturaInEfactura = (numarFactura?: string) => {
    if (!numarFactura || numarFactura === 'Fără Număr' || numarFactura === '-') return;
    openTab({
      id: '/efactura?tab=efactura',
      title: `Factură: ${numarFactura}`,
      href: `/efactura?tab=efactura&search=${encodeURIComponent(numarFactura)}`,
      iconName: 'FileText',
    });
  };

  const [vehicule, setVehicule] = useState<any[]>([]);
  const [selectedId, setSelectedId] = useState<string>('');
  const [fisaData, setFisaData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'piloni' | 'comenzi' | 'anvelope' | 'lichide' | 'mentenanta'>('piloni');
  const [pieseSearchQuery, setPieseSearchQuery] = useState('');

  // MODAL PREVIZUALIZARE FIȘĂ A4 (DEVIZ / COMANDĂ DE LUCRU)
  const [showViewModal, setShowViewModal] = useState<any>(null);

  // MODAL AUDIT REGISTRU CONTOR
  const [odometerModalVehicul, setOdometerModalVehicul] = useState<any>(null);


  // MOD VIZUALIZARE: LISTĂ TABEL PE CATEGORII VS FIȘĂ DEDICATĂ
  const [viewMode, setViewMode] = useState<'lista_tabel' | 'fisa_dedicata'>('lista_tabel');

  // FILTRE & SORTARE TABEL FLOTĂ
  const [selectedCatFilter, setSelectedCatFilter] = useState('');
  const [searchQueryFleet, setSearchQueryFleet] = useState(() => urlSearchParam);

  // Deep-link ?search=<numarIntern|numarInmatriculare> wiring (from Robi AI or external tabs)
  useEffect(() => {
    if (!urlSearchParam) return;
    setSearchQueryFleet(urlSearchParam);
    setSelectedCatFilter('');
    if (vehicule.length > 0) {
      const norm = (s?: string) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      const targetNorm = norm(urlSearchParam);
      const exactMatch = vehicule.find(
        (v: any) =>
          norm(v.numarIntern) === targetNorm ||
          norm(v.numarInmatriculare) === targetNorm ||
          norm(v.serieSasiu) === targetNorm,
      );
      if (exactMatch) {
        setSelectedId(exactMatch.id);
        setViewMode('fisa_dedicata');
      } else {
        setViewMode('lista_tabel');
      }
    }
  }, [urlSearchParam, vehicule]);
  type FleetSortKey = 'numarIntern' | 'inmatriculare' | 'categorie' | 'contor' | 'stare' | 'alerte';
  const [sortKey, setSortKey] = useState<FleetSortKey>('numarIntern');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  const handleSortColumn = (key: FleetSortKey) => {
    if (sortKey === key) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      // Numeric metrics surface highest values/alerts first on initial click
      setSortDir(key === 'contor' || key === 'alerte' ? 'desc' : 'asc');
    }
  };

  // MODAL VEHICUL NOU
  const [showAddModal, setShowAddModal] = useState(false);
  const [numarIntern, setNumarIntern] = useState('');
  const [numarInmatriculare, setNumarInmatriculare] = useState('');
  const [categorieEnum, setCategorieEnum] = useState('CAP_TRACTOR');
  const [marca, setMarca] = useState('');
  const [model, setModel] = useState('');
  const [anFabricatie, setAnFabricatie] = useState(new Date().getFullYear());
  const [serieSasiu, setSerieSasiu] = useState('');
  const [tipMasurare, setTipMasurare] = useState('KM');
  const [valoareContorInitial, setValoareContorInitial] = useState(0);
  const [valoareContorCurent, setValoareContorCurent] = useState(0);
  const [tarifOrar, setTarifOrar] = useState(0);

  // CONFIGURARE AXE & ROȚI LA CREARE
  const [modConfigurareAxe, setModConfigurareAxe] = useState<'AUTOMAT' | 'MANUAL'>('AUTOMAT');
  const [rotiPerAxList, setRotiPerAxList] = useState<number[]>([2, 4]);

  // MODAL EDITARE VEHICUL
  const [showEditModal, setShowEditModal] = useState(false);
  const [editModConfigurareAxe, setEditModConfigurareAxe] = useState<'AUTOMAT' | 'MANUAL'>('AUTOMAT');
  const [editRotiPerAxList, setEditRotiPerAxList] = useState<number[]>([2, 4]);

  // MODAL ÎNREGISTRARE RAPIDĂ CONTOARE (BATCH & GPS)
  const [showContorModal, setShowContorModal] = useState(false);
  const [batchTipContor, setBatchTipContor] = useState<'KM' | 'MTH'>('MTH');
  const [dataOperareContor, setDataOperareContor] = useState(new Date().toISOString().split('T')[0]);
  const [operatorContor, setOperatorContor] = useState('Șofer / Mecanic Atelier');
  const [observatiiContor, setObservatiiContor] = useState('');
  const [searchContorModal, setSearchContorModal] = useState('');
  const [contoareEditMap, setContoareEditMap] = useState<{ [vehiculId: string]: number }>({});
  const [contoareMthEditMap, setContoareMthEditMap] = useState<{ [vehiculId: string]: number }>({});
  const [istoricContoare, setIstoricContoare] = useState<any[]>([]);
  const [tabContorModal, setTabContorModal] = useState<'batch' | 'gps' | 'istoric'>('batch');
  const [gpsRawText, setGpsRawText] = useState('');

  // BASELINES / VALORI DE BAZĂ ALERTE PER VEHICUL
  const [baselinesList, setBaselinesList] = useState<any[]>([]);
  const [statusSchimburiFluide, setStatusSchimburiFluide] = useState<any[]>([]);
  const [showBaselineModal, setShowBaselineModal] = useState<any>(null);
  const [baselineContor, setBaselineContor] = useState<number>(0);
  const [baselineData, setBaselineData] = useState<string>(new Date().toISOString().split('T')[0]);
  const [baselineObs, setBaselineObs] = useState<string>('');
  const [baselineMecanic, setBaselineMecanic] = useState<string>('');

  // REZOLVARE RAPIDĂ (pentru operațiuni simple: Suflare filtru aer etc.)
  const [showRezolvatRapidModal, setShowRezolvatRapidModal] = useState<any>(null);
  const [rzData, setRzData] = useState<string>(new Date().toISOString().split('T')[0]);
  const [rzContor, setRzContor] = useState<number>(0);
  const [rzMecanic, setRzMecanic] = useState<string>('');
  const [rzObs, setRzObs] = useState<string>('');

  // DESCHIDERE COMANDĂ DE LUCRU (pentru operațiuni complexe: Schimb ulei motor etc.)
  const [showComandaRapidaModal, setShowComandaRapidaModal] = useState<any>(null);
  const [cmdContor, setCmdContor] = useState<number>(0);
  const [cmdMecanic, setCmdMecanic] = useState<string>('');
  const [cmdObs, setCmdObs] = useState<string>('');

  // ALERTE CENTRALIZATE (FOR FLEET OVERVIEW COUNTERS)
  const [alerteMap, setAlerteMap] = useState<{ [vehId: string]: number }>({});

  const getProvenientaSuffix = (el: any) => {
    if (!el) return null;
    const isStock =
      el.pilonCost === 'PIESA_STOC' ||
      (!el.pilonCost && (!el.provenienta || el.provenienta === 'Stoc Intern' || el.provenienta === 'Magazie'));
    if (isStock) return null;

    let prov = '';
    if (el.provenienta && el.provenienta !== 'Stoc Intern' && el.provenienta !== 'Magazie') {
      prov = el.provenienta;
    } else if (el.pilonCost === 'PIESA_DEZMEMBRATA') {
      prov = 'Dezmembrări';
    } else if (el.pilonCost === 'PIESA_DIRECTA') {
      prov = 'Achiziție Directă';
    } else if (el.pilonCost === 'MANOPERA_INTERNA') {
      prov = 'Manoperă Atelier';
    } else if (el.pilonCost === 'PRESTATIE_EXTERNA') {
      prov = 'Prestație Externă';
    }

    if (prov && el.descriere && el.descriere.toLowerCase().includes(prov.toLowerCase())) {
      return null;
    }

    return prov || null;
  };

  const fetchVehicule = async () => {
    try {
      setLoading(true);
      const res = await fetch(`${API_BASE_URL}/vehicule`);
      if (res.ok) {
        const data = await res.json();
        setVehicule(data);
        if (data.length > 0 && !selectedId) {
          setSelectedId(data[0].id);
        }

        // Pre-fill contor maps for batch modal (KM + mTH for dual vehicles)
        const initialMap: { [id: string]: number } = {};
        const initialMthMap: { [id: string]: number } = {};
        data.forEach((v: any) => {
          initialMap[v.id] = Number(v.valoareContorCurent || 0);
          const isMthVeh = (v.tipMasurare || '').toUpperCase().includes('MTH');
          initialMthMap[v.id] = isMthVeh
            ? Number(v.valoareContorCurent || 0)
            : Number(v.oreFunctionareCurent || 0);
        });
        setContoareEditMap(initialMap);
        setContoareMthEditMap(initialMthMap);
      }

      // Fetch active alerts count per vehicle
      const resAlerte = await fetch(`${API_BASE_URL}/anomalii/alerte-centralizate`);
      if (resAlerte.ok) {
        const listAlerte = await resAlerte.json();
        const map: { [vehId: string]: number } = {};
        listAlerte.forEach((a: any) => {
          if (a.vehiculId) {
            map[a.vehiculId] = (map[a.vehiculId] || 0) + 1;
          }
        });
        setAlerteMap(map);
      }
    } catch (e) {
      console.log('Error fetching vehicule', e);
    } finally {
      setLoading(false);
    }
  };

  const fetchFisa = async (id: string) => {
    if (!id) return;
    try {
      const res = await fetch(`${API_BASE_URL}/vehicule/${id}/fisa-tehnica`);
      if (res.ok) {
        const data = await res.json();
        setFisaData(data);

        // Pre-fill edit modal form
        if (data.vehicul) {
          const v = data.vehicul;
          setNumarIntern(v.numarIntern || '');
          setNumarInmatriculare(v.numarInmatriculare || '');
          setCategorieEnum(v.categorieEnum || 'CAP_TRACTOR');
          setMarca(v.marca || '');
          setModel(v.model || '');
          setAnFabricatie(v.anFabricatie || new Date().getFullYear());
          setSerieSasiu(v.serieSasiu || v.vin || '');
          setTipMasurare(v.tipMasurare || 'KM');
          setValoareContorInitial(v.valoareContorInitial || 0);
          setValoareContorCurent(v.valoareContorCurent || 0);
          setTarifOrar(v.tarifOrarManoperaAtelier || 0);

          if (v.pozitiiAxe && v.pozitiiAxe.length > 0) {
            setEditModConfigurareAxe('MANUAL');
            const axMap: { [ax: number]: number } = {};
            v.pozitiiAxe.forEach((p: any) => {
              axMap[p.numarAx] = (axMap[p.numarAx] || 0) + 1;
            });
            const list = Object.keys(axMap).sort((a, b) => Number(a) - Number(b)).map(k => axMap[Number(k)]);
            setEditRotiPerAxList(list.length > 0 ? list : [2, 4]);
          } else {
            setEditModConfigurareAxe('AUTOMAT');
          }
        }
      }
    } catch (e) {
      console.log('Error fetching fisa', e);
    }
  };

  const fetchBaselines = async (vehId: string) => {
    if (!vehId) return;
    try {
      const [resBase, resFluide] = await Promise.all([
        fetch(`${API_BASE_URL}/anomalii/baselines-vehicul/${vehId}`),
        fetch(`${API_BASE_URL}/anomalii/status-schimburi/${vehId}`),
      ]);
      if (resBase.ok) {
        setBaselinesList(await resBase.json());
      }
      if (resFluide.ok) {
        setStatusSchimburiFluide(await resFluide.json());
      }
    } catch (e) {
      console.log('Error fetching baselines', e);
    }
  };

  const fetchIstoricContoare = async () => {
    try {
      const res = await fetch(`${API_BASE_URL}/vehicule/istoric-contoare`);
      if (res.ok) setIstoricContoare(await res.json());
    } catch (e) {
      console.log('Error fetching istoric contoare', e);
    }
  };

  useEffect(() => {
    fetchVehicule();
    fetchIstoricContoare();
  }, []);

  useEffect(() => {
    if (selectedId) {
      fetchFisa(selectedId);
      fetchBaselines(selectedId);
    }
  }, [selectedId]);

  const handleOpenContorModal = () => {
    const map: { [id: string]: number } = {};
    vehicule.forEach((v) => {
      map[v.id] = v.valoareContorCurent;
    });
    setContoareEditMap(map);
    setShowContorModal(true);
  };

  const handlePrintDocument = () => {
    const printContent = document.getElementById('printable-a4-area');
    if (!printContent) return;

    const winPrint = window.open('', '', 'left=0,top=0,width=900,height=900');
    if (!winPrint) return;

    winPrint.document.open();
    winPrint.document.write('<!DOCTYPE html><html><head><title>Print</title></head><body></body></html>');
    winPrint.document.close();
    winPrint.document.body.appendChild(printContent.cloneNode(true));
    winPrint.focus();
    winPrint.print();
    winPrint.close();
  };

  // SAVE BASELINE PER VEHICLE & ALERT RULE
  const handleSaveBaseline = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!showBaselineModal || !selectedId) return;

    try {
      const res = await fetch(`${API_BASE_URL}/anomalii/setare-baseline-vehicul`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          vehiculId: selectedId,
          regulaAlertaId: showBaselineModal.regulaId,
          ultimulSchimbContor: Number(baselineContor),
          ultimulSchimbData: baselineData,
          observatii: `${baselineMecanic ? baselineMecanic + ' — ' : ''}${baselineObs}`.trim(),
        }),
      });

      if (res.ok) {
        alert('Valoarea de bază a fost salvată cu succes!');
        setShowBaselineModal(null);
        fetchBaselines(selectedId);
        fetchVehicule();
      }
    } catch (e) {
      alert('Eroare la salvarea valorii de bază.');
    }
  };

  // REZOLVARE RAPIDĂ (pentru ZILE-trigger: Suflare filtru aer, etc.)
  const handleRezolvatRapid = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!showRezolvatRapidModal || !selectedId) return;

    try {
      const res = await fetch(`${API_BASE_URL}/anomalii/setare-baseline-vehicul`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          vehiculId: selectedId,
          regulaAlertaId: showRezolvatRapidModal.regulaId,
          ultimulSchimbContor: Number(rzContor),
          ultimulSchimbData: rzData,
          observatii: `Rezolvat de: ${rzMecanic || 'Mecanic Atelier'}. ${rzObs}`.trim(),
        }),
      });

      if (res.ok) {
        alert(` ${showRezolvatRapidModal.denumireOperatiune} marcat ca REZOLVAT! Contorul a fost resetat.`);
        setShowRezolvatRapidModal(null);
        setRzData(new Date().toISOString().split('T')[0]);
        setRzContor(0);
        setRzMecanic('');
        setRzObs('');
        fetchBaselines(selectedId);
        fetchVehicule();
      }
    } catch (e) {
      alert('Eroare la marcarea ca rezolvat.');
    }
  };

  // DESCHIDE COMANDĂ DE LUCRU RAPIDĂ (pentru KM/MTH-trigger: Schimb ulei motor etc.)
  const handleCreazaComandaRapida = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!showComandaRapidaModal || !selectedId) return;

    const vehiculActiv = vehicule.find(v => v.id === selectedId);
    if (!vehiculActiv) return;

    try {
      const res = await fetch(`${API_BASE_URL}/mentenanta/comenzi-lucru`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          vehiculId: selectedId,
          mecanicResponsabil: cmdMecanic || 'Mecanic Atelier',
          descriereProblema: showComandaRapidaModal.denumireOperatiune,
          valoareContorLaExecutie: Number(cmdContor) || vehiculActiv.valoareContorCurent,
          observatii: cmdObs || '',
          tipLucrare: 'MENTENANTA_PLANIFICATA',
        }),
      });

      if (res.ok) {
        const comanda = await res.json();
        alert(` Comandă de Lucru ${comanda.numarComanda} creată! Mergeți la secțiunea Comenzi de Lucru pentru a adăuga piesele.`);
        setShowComandaRapidaModal(null);
        setCmdContor(0);
        setCmdMecanic('');
        setCmdObs('');
        fetchFisa(selectedId);
        setActiveTab('comenzi');
      }
    } catch (e) {
      alert('Eroare la crearea comenzii de lucru.');
    }
  };

  const handleSaveContorSingle = async (vehiculId: string) => {
    const veh = vehicule.find((v) => v.id === vehiculId);
    if (!veh) return;

    const isMthMode = batchTipContor === 'MTH';
    const isVehMth = (veh.tipMasurare || '').toUpperCase().includes('MTH');
    const nouaValoare = isMthMode ? contoareMthEditMap[vehiculId] : contoareEditMap[vehiculId];
    const currVal = isMthMode
      ? (isVehMth ? Number(veh.valoareContorCurent || 0) : Number(veh.oreFunctionareCurent || 0))
      : Number(veh.valoareContorCurent || 0);
    if (nouaValoare === undefined) return;

    if (nouaValoare < currVal) {
      alert(`Valoarea contorului nu poate fi mai mică decât contorul curent (${currVal} ${isMthMode ? 'mTH' : 'KM'})!`);
      return;
    }

    try {
      const res = await fetch(`${API_BASE_URL}/vehicule/inregistrare-contor`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          vehiculId,
          valoareContor: Number(nouaValoare),
          tipContor: isMthMode ? 'MTH' : 'KM',
          dataInregistrare: dataOperareContor,
          operator: operatorContor,
          observatii: observatiiContor || `Actualizare manuală rapidă contor (${isMthMode ? 'mTH' : 'KM'})`,
        }),
      });

      if (res.ok) {
        alert(` Contor actualizat cu succes pentru ${veh.numarIntern}!`);
        fetchVehicule();
        if (selectedId) fetchFisa(selectedId);
        fetchIstoricContoare();
      }
    } catch (e) {
      alert('Eroare la salvarea contorului.');
    }
  };

  const handleSaveContoareBatch = async () => {
    const entries: any[] = [];
    const isMthMode = batchTipContor === 'MTH';

    vehicule.forEach((v) => {
      const isVehMth = (v.tipMasurare || '').toUpperCase().includes('MTH');
      const isDual = Boolean(v.areContorDualMth) || v.categorieEnum === 'CAP_TRACTOR';
      if (isMthMode && !isVehMth && !isDual) return;
      if (!isMthMode && isVehMth) return;

      const editVal = isMthMode ? contoareMthEditMap[v.id] : contoareEditMap[v.id];
      const currVal = isMthMode
        ? (isVehMth ? Number(v.valoareContorCurent || 0) : Number(v.oreFunctionareCurent || 0))
        : Number(v.valoareContorCurent || 0);

      if (editVal !== undefined && editVal > currVal) {
        entries.push({
          vehiculId: v.id,
          valoareContor: Number(editVal),
          tipContor: isMthMode ? 'MTH' : 'KM',
          dataInregistrare: dataOperareContor,
          operator: operatorContor,
          observatii: observatiiContor || `Actualizare în lot (${isMthMode ? 'mTH Manual' : 'KM'})`,
        });
      }
    });

    if (entries.length === 0) {
      alert('Nu există contoare modificate cu valori mai mari decât cele curente!');
      return;
    }

    try {
      const res = await fetch(`${API_BASE_URL}/vehicule/inregistrare-contoare-batch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entries }),
      });

      if (res.ok) {
        alert(` Cele ${entries.length} contoare au fost actualizate cu succes!`);
        fetchVehicule();
        if (selectedId) fetchFisa(selectedId);
        fetchIstoricContoare();
      }
    } catch (e) {
      alert('Eroare la salvarea contoarelor în lot.');
    }
  };

  const handleImportGpsText = async () => {
    if (!gpsRawText.trim()) {
      alert('Vă rugăm introduceți datele GPS / CSV!');
      return;
    }

    const lines = gpsRawText.trim().split('\n');
    const records: any[] = [];

    for (const line of lines) {
      if (!line.trim() || line.startsWith('#') || line.toLowerCase().includes('numar')) continue;
      const parts = line.split(/[,;\t]/).map(p => p.trim());
      if (parts.length >= 2) {
        const numInt = parts[0];
        const val = parseFloat(parts[1]);
        const dataStr = parts[2] || dataOperareContor;
        if (numInt && !isNaN(val)) {
          records.push({
            numarIntern: numInt,
            valoareContor: val,
            dataInregistrare: dataStr,
            sursaGps: 'IMPORT_GPS_CSV',
            observatii: 'Sincronizare automatizată telematică GPS din fișier'
          });
        }
      }
    }

    if (records.length === 0) {
      alert('Nu s-au putut procesa linii valide! Format așteptat: NUMAR_INTERN;VALOARE_CONTOR;DATA');
      return;
    }

    try {
      const res = await fetch(`${API_BASE_URL}/vehicule/import-gps`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ records }),
      });

      if (res.ok) {
        const data = await res.json();
        alert(` ${data.mesaj}`);
        setGpsRawText('');
        fetchVehicule();
        if (selectedId) fetchFisa(selectedId);
        fetchIstoricContoare();
      }
    } catch (e) {
      alert('Eroare la importul datelor GPS.');
    }
  };

  // Add new vehicle
  const handleAddVehicul = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await fetch(`${API_BASE_URL}/vehicule`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          numarIntern,
          numarInmatriculare,
          categorieEnum,
          marca,
          model,
          anFabricatie: Number(anFabricatie),
          serieSasiu,
          tipMasurare,
          valoareContorInitial: Number(valoareContorInitial),
          valoareContorCurent: Number(valoareContorCurent),
          tarifOrarManoperaAtelier: Number(tarifOrar),
          modConfigurareAxe,
          rotiPerAxList: modConfigurareAxe === 'MANUAL' ? rotiPerAxList : undefined,
        }),
      });

      if (res.ok) {
        const vNou = await res.json();
        setShowAddModal(false);
        fetchVehicule();
        setSelectedId(vNou.id);
        setViewMode('fisa_dedicata');
        alert(`Vehicul ${vNou.numarIntern} adăugat cu succes!`);
      }
    } catch (e) {
      alert('Eroare la crearea vehiculului.');
    }
  };

  // Update existing vehicle
  const handleUpdateVehicul = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedId) return;

    try {
      const res = await fetch(`${API_BASE_URL}/vehicule/${selectedId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          numarIntern,
          numarInmatriculare,
          categorieEnum,
          marca,
          model,
          anFabricatie: Number(anFabricatie),
          serieSasiu,
          tipMasurare,
          valoareContorInitial: Number(valoareContorInitial),
          valoareContorCurent: Number(valoareContorCurent),
          tarifOrarManoperaAtelier: Number(tarifOrar),
          modConfigurareAxe: editModConfigurareAxe,
          rotiPerAxList: editModConfigurareAxe === 'MANUAL' ? editRotiPerAxList : undefined,
        }),
      });

      if (res.ok) {
        setShowEditModal(false);
        fetchVehicule();
        fetchFisa(selectedId);
        alert('Datele vehiculului au fost actualizate!');
      }
    } catch (e) {
      alert('Eroare la actualizarea vehiculului.');
    }
  };

  const piloni = fisaData?.costuri || fisaData?.piloniCost || {
    costPieseStoc: 0,
    costPieseDirecte: 0,
    costServiciiExterne: 0,
    costManoperaInterna: 0,
    costTotalGneral: 0,
  };

  const vehicul = fisaData?.vehicul;
  const costTotal = piloni.costTotalGrajd || piloni.costTotalGneral || 0;
  const kpiCostPer1000Km = Number(((costTotal / Math.max(1, vehicul?.valoareContorCurent || 1)) * 1000).toFixed(2));
  const kpiCostPer10Ore = Number(((costTotal / Math.max(1, vehicul?.valoareContorCurent || 1)) * 10).toFixed(2));

  const cleanVehicleName = (marcaVal?: string, modelVal?: string) =>
    [marcaVal, modelVal]
      .filter((part) => part && !/^[-–—\s]+$/.test(String(part).trim()) && String(part).trim().toUpperCase() !== 'N/A')
      .join(' ');

  const naturalCompare = (a: string, b: string) =>
    a.localeCompare(b, 'ro-RO', { numeric: true, sensitivity: 'base' });

  const vehiculeFiltrate = vehicule.filter((v: any) => {
    const matchCat = selectedCatFilter ? v.categorieEnum === selectedCatFilter : true;
    if (searchQueryFleet.trim()) {
      const q = searchQueryFleet.toLowerCase().trim();
      const matchSearch =
        v.numarIntern?.toLowerCase().includes(q) ||
        v.numarInmatriculare?.toLowerCase().includes(q) ||
        v.marca?.toLowerCase().includes(q) ||
        v.model?.toLowerCase().includes(q) ||
        v.categorieEnum?.toLowerCase().includes(q);
      return matchCat && matchSearch;
    }
    return matchCat;
  });

  const vehiculeSortate = [...vehiculeFiltrate].sort((a: any, b: any) => {
    const dir = sortDir === 'asc' ? 1 : -1;
    let cmp = 0;

    if (sortKey === 'numarIntern') {
      cmp = naturalCompare(a.numarIntern || '', b.numarIntern || '');
    } else if (sortKey === 'inmatriculare') {
      cmp = naturalCompare(a.numarInmatriculare || '', b.numarInmatriculare || '');
    } else if (sortKey === 'categorie') {
      cmp = naturalCompare(a.categorieEnum || '', b.categorieEnum || '');
      if (cmp === 0) {
        cmp = naturalCompare(cleanVehicleName(a.marca, a.model), cleanVehicleName(b.marca, b.model));
      }
    } else if (sortKey === 'contor') {
      cmp = Number(a.valoareContorCurent || 0) - Number(b.valoareContorCurent || 0);
    } else if (sortKey === 'stare') {
      cmp = naturalCompare(a.stare || 'ACTIV', b.stare || 'ACTIV');
    } else if (sortKey === 'alerte') {
      cmp = (alerteMap[a.id] || 0) - (alerteMap[b.id] || 0);
    }

    if (cmp !== 0) return cmp * dir;
    return naturalCompare(a.numarIntern || '', b.numarIntern || '');
  });

  const FLEET_TABLE_COLUMNS: Array<{
    key: FleetSortKey;
    label: string;
    align?: 'left' | 'center';
    isMono?: boolean;
  }> = [
    { key: 'numarIntern', label: 'Cod Intern Utilaj' },
    { key: 'inmatriculare', label: 'Înmatriculare' },
    { key: 'categorie', label: 'Categorie & Marcă / Model' },
    { key: 'contor', label: 'Contor Curent', isMono: true },
    { key: 'stare', label: 'Stare Operativă' },
    { key: 'alerte', label: 'Status Alerte Active', align: 'center' },
  ];

  const categoriiDisponibile = Array.from(new Set(vehicule.map((v: any) => v.categorieEnum)));

  return (
    <div className="space-y-6 max-w-7xl">
      {/* ANTET TITLU & BUTOANE GENERAL FLOTĂ */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-sapphire-900 tracking-tight flex items-center space-x-2">
            <Truck className="w-7 h-7 text-sapphire-500" />
            <span>Vehicule & Flotă (Fișă Tehnică Digitală & Alerte)</span>
          </h1>
          <p className="text-xs text-sage-700 font-medium mt-1">
            Registrul centralizat al parcului auto, evidență pe categorii, valori de bază alerte și istoric tehnic
          </p>
        </div>

      </div>

      {/* BARĂ COMUTARE MOD VIZUALIZARE: TABEL PE CATEGORII VS FIȘĂ DEDICATĂ */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-morning-100 p-2 rounded-2xl border border-morning-200">
        <div className="flex items-center space-x-2 flex-wrap gap-y-2">
          <button
            onClick={() => setViewMode('lista_tabel')}
            className={`flex items-center space-x-2 px-4 py-2 rounded-xl text-xs font-extrabold transition ${
              viewMode === 'lista_tabel' ? 'bg-sapphire-500 text-white shadow-md' : 'bg-white text-slate-700 hover:bg-morning-50 border border-morning-200'
            }`}
          >
            <Layers className="w-4 h-4" />
            <span>Tabel Întreaga Flotă pe Categorii ({vehiculeFiltrate.length})</span>
          </button>

          <button
            onClick={() => setViewMode('fisa_dedicata')}
            className={`flex items-center space-x-2 px-4 py-2 rounded-xl text-xs font-extrabold transition ${
              viewMode === 'fisa_dedicata' ? 'bg-sapphire-500 text-white shadow-md' : 'bg-white text-slate-700 hover:bg-morning-50 border border-morning-200'
            }`}
          >
            <Truck className="w-4 h-4" />
            <span>Fișă Tehnică Dedicată ({vehicul ? vehicul.numarIntern : 'Selectează'})</span>
          </button>

          <Link
            href="/ansambluri"
            className="flex items-center space-x-2 px-4 py-2 rounded-xl text-xs font-extrabold transition bg-white text-slate-700 hover:bg-sapphire-50 hover:text-sapphire-900 border border-morning-200 shadow-2xs"
          >
            <Link2 className="w-4 h-4 text-sapphire-500" />
            <span>Cuplare Ansambluri (Tractor  Remorcă)</span>
          </Link>
        </div>

        {viewMode === 'fisa_dedicata' && (
          <div className="w-full sm:w-auto">
            <VehicleSelector
              selectedId={selectedId}
              onSelect={(v) => setSelectedId(v.id)}
              vehicule={vehicule}
            />
          </div>
        )}
      </div>

      {/* ─── VIZUALIZARE 1: TABEL ÎNTREAGA FLOTĂ PE CATEGORII ─── */}
      {viewMode === 'lista_tabel' && (
        <div className="pleasant-card rounded-2xl p-6 bg-white border border-morning-200 space-y-4 shadow-sm">
          {/* BARĂ FILTRARE PE CATEGORII & CĂUTARE */}
          <div className="space-y-3 border-b border-morning-200 pb-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="relative w-full sm:w-80">
                <Search className="w-4 h-4 text-sage-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQueryFleet}
                  onChange={(e) => setSearchQueryFleet(e.target.value)}
                  placeholder="Căutare cod, număr, marcă, model..."
                  className="w-full bg-morning-100 border border-morning-200 rounded-xl pl-9 pr-8 py-2 text-xs text-sapphire-900 font-bold focus:bg-white transition"
                />
                {searchQueryFleet && (
                  <button
                    type="button"
                    onClick={() => setSearchQueryFleet('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-sage-400 hover:text-sapphire-900"
                    title="Șterge căutarea"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="flex items-center space-x-2 text-[11px] text-sage-600 font-semibold flex-wrap gap-y-1">
                <span>
                  Afișate: <strong className="text-sapphire-900 font-mono">{vehiculeSortate.length}</strong> / {vehicule.length} vehicule
                </span>
                {(sortKey !== 'numarIntern' || sortDir !== 'asc') && (
                  <button
                    type="button"
                    onClick={() => {
                      setSortKey('numarIntern');
                      setSortDir('asc');
                    }}
                    className="px-2 py-0.5 rounded-lg bg-sapphire-50 hover:bg-sapphire-100 text-sapphire-700 border border-sapphire-200 font-bold inline-flex items-center space-x-1 transition"
                    title="Resetează ordinea implicită (Cod Intern crescător)"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>
                      Ordonat: {FLEET_TABLE_COLUMNS.find((c) => c.key === sortKey)?.label} ({sortDir === 'asc' ? 'cresc.' : 'descr.'})
                    </span>
                  </button>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-extrabold text-sapphire-900 flex items-center space-x-1">
                <Filter className="w-4 h-4 text-sapphire-500" />
                <span>Categorii:</span>
              </span>

              <button
                onClick={() => setSelectedCatFilter('')}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition ${
                  selectedCatFilter === '' ? 'bg-sapphire-500 text-white shadow-xs' : 'bg-morning-100 text-slate-700 hover:bg-morning-200'
                }`}
              >
                Toate Categoriile ({vehicule.length})
              </button>

              {categoriiDisponibile.map((cat) => {
                const count = vehicule.filter(v => v.categorieEnum === cat).length;
                const catColor = getCategoryColor(cat);
                const isSelected = selectedCatFilter === cat;
                return (
                  <button
                    key={cat}
                    onClick={() => setSelectedCatFilter(cat)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold transition whitespace-nowrap flex items-center space-x-1.5 border ${
                      isSelected
                        ? catColor.chipActive
                        : catColor.chipInactive
                    }`}
                  >
                    <span className={`w-1.5 h-1.5 rounded-full ${isSelected ? 'bg-white' : catColor.dot}`} />
                    <span>{cat}</span>
                    <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono ${
                      isSelected ? catColor.countActive : catColor.countInactive
                    }`}>
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* TABEL CENTRALIZAT FLOTĂ */}
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-slate-700 min-w-[950px]">
              <thead className="bg-morning-100 text-sage-700 uppercase text-[10px] tracking-wider font-bold border-b border-morning-200">
                <tr>
                  {FLEET_TABLE_COLUMNS.map((col) => {
                    const isActive = sortKey === col.key;
                    const justifyClass = col.align === 'center' ? 'justify-center' : 'justify-start';
                    return (
                      <th
                        key={col.key}
                        aria-sort={isActive ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}
                        className={`p-0 select-none ${col.isMono ? 'font-mono' : ''}`}
                      >
                        <button
                          type="button"
                          onClick={() => handleSortColumn(col.key)}
                          className={`w-full p-3 flex items-center ${justifyClass} gap-1.5 text-[10px] uppercase tracking-wider font-extrabold transition cursor-pointer ${
                            isActive
                              ? 'text-sapphire-700 bg-sapphire-50/70'
                              : 'text-sage-700 hover:text-sapphire-900 hover:bg-morning-200/70'
                          }`}
                          title={`Ordonează după ${col.label}`}
                        >
                          <span>{col.label}</span>
                          {isActive ? (
                            sortDir === 'asc' ? (
                              <ArrowUp className="w-3.5 h-3.5 text-sapphire-600 shrink-0" />
                            ) : (
                              <ArrowDown className="w-3.5 h-3.5 text-sapphire-600 shrink-0" />
                            )
                          ) : (
                            <ArrowUpDown className="w-3 h-3 opacity-45 shrink-0" />
                          )}
                        </button>
                      </th>
                    );
                  })}
                  <th className="p-3 text-right whitespace-nowrap min-w-[180px]">Acțiuni</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-morning-200 font-medium">
                {vehiculeSortate.map((v) => {
                  const numAlerte = alerteMap[v.id] || 0;
                  const vehicleLabel = cleanVehicleName(v.marca, v.model);
                  return (
                    <tr key={v.id} className="hover:bg-morning-50 transition">
                      <td className="p-3 font-black text-sapphire-900 text-sm">{v.numarIntern}</td>
                      <td className="p-3 font-bold font-mono text-slate-800">{v.numarInmatriculare}</td>
                      <td className="p-3">
                        {vehicleLabel && (
                          <span className="font-extrabold text-sapphire-900 block mb-0.5">{vehicleLabel}</span>
                        )}
                        <div>
                          <span className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-extrabold border ${getCategoryColor(v.categorieEnum).badge}`}>
                            {v.categorieEnum}
                          </span>
                        </div>
                      </td>
                      <td className="p-3 font-mono font-extrabold text-sapphire-700">
                        <div className="flex items-center space-x-1.5">
                          <div>
                            <span>{Number(v.valoareContorCurent || 0).toLocaleString('ro-RO')} {v.tipMasurare}</span>
                            {(v.areContorDualMth || v.categorieEnum === 'CAP_TRACTOR') && (
                              <span className="block text-[10px] font-bold text-amber-700 dark:text-amber-300">
                                {Number(v.oreFunctionareCurent || 0).toLocaleString('ro-RO')} mTH
                              </span>
                            )}
                          </div>
                          <button
                            onClick={() => setOdometerModalVehicul(v)}
                            title="Vezi & editează registrul istoric contor (KM/mTH)"
                            className="p-1 rounded-lg bg-morning-200 hover:bg-sapphire-500 hover:text-white text-sapphire-700 transition"
                          >
                            <Clock className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                      <td className="p-3">
                        <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-sage-100 text-sage-700">
                          {v.stare || 'ACTIV'}
                        </span>
                      </td>
                      <td className="p-3 text-center">
                        {numAlerte > 0 ? (
                          <span className="px-2.5 py-1 rounded-full text-[10px] font-black bg-roseash-200 text-terracotta-700 border border-terracotta-400 animate-pulse">
                            {numAlerte} {numAlerte === 1 ? 'Alertă Activă' : 'Alerte Active'}
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-sage-100 text-sage-700">
                            Flotă Optimă
                          </span>
                        )}
                      </td>
                      <td className="p-3 text-right whitespace-nowrap min-w-[180px]">
                        <button
                          onClick={() => {
                            setSelectedId(v.id);
                            setViewMode('fisa_dedicata');
                          }}
                          className="px-3 py-1.5 bg-sapphire-500 hover:bg-sapphire-600 text-white font-bold text-xs rounded-xl shadow-xs transition flex items-center space-x-1 ml-auto"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>Deschide Fișă Tehnică</span>
                        </button>
                      </td>
                    </tr>
                  );
                })}
                {vehiculeSortate.length === 0 && (
                  <tr>
                    <td colSpan={7} className="p-8 text-center text-sage-600 font-semibold">
                      Nu s-au găsit vehicule pentru filtrele selectate.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ─── VIZUALIZARE 2: FIȘĂ TEHNICĂ DEDICATĂ PE VEHICUL ─── */}
      {viewMode === 'fisa_dedicata' && vehicul && (
        <div className="pleasant-card p-6 rounded-2xl bg-white border border-morning-200 space-y-4 shadow-sm">
          {/* ANTET VEHICUL DEDICAT */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-morning-200 pb-4">
            <div>
              <div className="flex items-center space-x-3">
                <h2 className="text-2xl font-extrabold text-sapphire-900 tracking-tight">{vehicul.numarIntern}</h2>
                <span className={`px-3 py-1 rounded-xl text-xs font-extrabold uppercase border ${getCategoryColor(vehicul.categorieEnum).badge}`}>
                  {vehicul.categorieEnum}
                </span>
                <span className="px-3 py-1 rounded-xl bg-sage-100 text-sage-700 text-xs font-bold flex items-center space-x-1">
                  <CheckCircle2 className="w-3.5 h-3.5 text-sage-600" />
                  <span>Stare: ACTIV</span>
                </span>
              </div>
              <p className="text-xs text-sage-700 font-medium mt-1">
                {vehicul.marca} {vehicul.model} (An Fabricatie: {vehicul.anFabricatie}) | Serie Șasiu / VIN: <span className="font-mono text-sapphire-900 font-bold">{vehicul.serieSasiu || vehicul.vin || 'N/A'}</span>
              </p>
            </div>

            <div className="flex items-center space-x-6 text-right">
              <div>
                <p className="text-[10px] text-sage-700 font-bold uppercase tracking-wider">Înmatriculare</p>
                <p className="text-sm font-bold text-sapphire-900 font-mono">{vehicul.numarInmatriculare}</p>
              </div>

              <div className="h-8 w-px bg-morning-200"></div>

              <div>
                <p className="text-[10px] text-sage-700 font-bold uppercase tracking-wider">Contor Inițial</p>
                <p className="text-xs font-bold text-slate-800 font-mono">
                  {vehicul.valoareContorInitial || 0} {vehicul.tipMasurare}
                </p>
              </div>

              <div className="h-8 w-px bg-morning-200"></div>

              <div>
                <p className="text-[10px] text-sage-700 font-bold uppercase tracking-wider">Contor Curent</p>
                <div className="flex items-center space-x-1.5">
                  <div>
                    <p className="text-base font-extrabold text-sapphire-700 font-mono">
                      {Number(vehicul.valoareContorCurent || 0).toLocaleString('ro-RO')} {vehicul.tipMasurare}
                    </p>
                    {(vehicul.areContorDualMth || vehicul.categorieEnum === 'CAP_TRACTOR') && (
                      <p className="text-[11px] font-bold text-amber-700 dark:text-amber-300 font-mono">
                        {Number(vehicul.oreFunctionareCurent || 0).toLocaleString('ro-RO')} mTH (Manual)
                      </p>
                    )}
                  </div>
                  <button
                    onClick={() => setOdometerModalVehicul(vehicul)}
                    title="Vezi & editează registrul istoric contor (KM/mTH)"
                    className="p-1 rounded-lg bg-morning-200 hover:bg-sapphire-500 hover:text-white text-sapphire-700 transition"
                  >
                    <Clock className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="h-8 w-px bg-morning-200"></div>

              <button
                onClick={() => {
                  if (vehicul) {
                    setNumarIntern(vehicul.numarIntern || '');
                    setNumarInmatriculare(vehicul.numarInmatriculare || '');
                    setCategorieEnum(vehicul.categorieEnum || 'CAP_TRACTOR');
                    setMarca(vehicul.marca || '');
                    setModel(vehicul.model || '');
                    setAnFabricatie(vehicul.anFabricatie || new Date().getFullYear());
                    setSerieSasiu(vehicul.serieSasiu || vehicul.vin || '');
                    setTipMasurare(vehicul.tipMasurare || 'KM');
                    setValoareContorInitial(vehicul.valoareContorInitial || 0);
                    setValoareContorCurent(vehicul.valoareContorCurent || 0);
                    setTarifOrar(vehicul.tarifOrarManoperaAtelier || 0);
                  }
                  setShowEditModal(true);
                }}
                className="px-3.5 py-2 rounded-xl bg-white hover:bg-morning-100 border border-morning-200 text-xs font-bold text-sapphire-900 shadow-xs transition flex items-center space-x-1"
              >
                <Edit3 className="w-4 h-4 text-sapphire-500" />
                <span>Editează Date</span>
              </button>
            </div>
          </div>

          {/* MENIU TABS FIȘĂ DEDICATĂ */}
          <div className="flex items-center space-x-2 pt-2 border-b border-morning-200 overflow-x-auto">
            <button
              onClick={() => setActiveTab('piloni')}
              className={`flex items-center space-x-2 px-4 py-2.5 rounded-xl text-xs font-bold transition-all ${
                activeTab === 'piloni' ? 'bg-sapphire-500 text-white shadow-md' : 'text-sage-700 hover:bg-morning-100 hover:text-sapphire-900'
              }`}
            >
              <PieChart className="w-4 h-4" />
              <span>Sumar Costuri & KPI</span>
            </button>

            <button
              onClick={() => setActiveTab('mentenanta')}
              className={`flex items-center space-x-2 px-4 py-2.5 rounded-xl text-xs font-bold transition-all ${
                activeTab === 'mentenanta' ? 'bg-sapphire-500 text-white shadow-md' : 'text-sage-700 hover:bg-morning-100 hover:text-sapphire-900'
              }`}
            >
              <ShieldAlert className="w-4 h-4 text-amber-300" />
              <span>Mentenanță Preventivă & Alerte Bază ({baselinesList.length})</span>
            </button>

            <button
              onClick={() => setActiveTab('comenzi')}
              className={`flex items-center space-x-2 px-4 py-2.5 rounded-xl text-xs font-bold transition-all ${
                activeTab === 'comenzi' ? 'bg-sapphire-500 text-white shadow-md' : 'text-sage-700 hover:bg-morning-100 hover:text-sapphire-900'
              }`}
            >
              <Wrench className="w-4 h-4" />
              <span>Comenzi de Lucru & Facturi ({vehicul.comenziLucru?.length || 0})</span>
            </button>

            <button
              onClick={() => setActiveTab('anvelope')}
              className={`flex items-center space-x-2 px-4 py-2.5 rounded-xl text-xs font-bold transition-all ${
                activeTab === 'anvelope' ? 'bg-sapphire-500 text-white shadow-md' : 'text-sage-700 hover:bg-morning-100 hover:text-sapphire-900'
              }`}
            >
              <CircleDot className="w-4 h-4" />
              <span>Anvelope ({vehicul.anvelope?.length || 0})</span>
            </button>

            <button
              onClick={() => setActiveTab('lichide')}
              className={`flex items-center space-x-2 px-4 py-2.5 rounded-xl text-xs font-bold transition-all ${
                activeTab === 'lichide' ? 'bg-sapphire-500 text-white shadow-md' : 'text-sage-700 hover:bg-morning-100 hover:text-sapphire-900'
              }`}
            >
              <Droplets className="w-4 h-4" />
              <span>Uleiuri ({vehicul.completariLichid?.length || 0})</span>
            </button>
          </div>

          {/* TAB 1: PILONI DE COST & KPI */}
          {activeTab === 'piloni' && (
            <div className="space-y-4 pt-2">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="p-4 rounded-xl bg-morning-50 border border-morning-200 flex items-center justify-between">
                  <div>
                    <p className="text-[10px] font-bold text-sage-600 uppercase tracking-wider">Cost Total Istoric</p>
                    <p className="text-xl font-black text-sapphire-900 font-mono mt-1">{Number(costTotal || 0).toLocaleString('ro-RO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} RON</p>
                  </div>
                  <DollarSign className="w-7 h-7 text-sapphire-500" />
                </div>

                <div className="p-4 rounded-xl bg-morning-50 border border-morning-200 flex items-center justify-between">
                  <div>
                    <p className="text-[10px] font-bold text-sage-600 uppercase tracking-wider">
                      {vehicul.tipMasurare === 'mTH' || vehicul.tipMasurare === 'ORE' ? 'KPI Cost / 100 mTH (Ore)' : 'KPI Cost / 1.000 KM'}
                    </p>
                    <p className="text-xl font-black text-slate-800 font-mono mt-1">
                      {vehicul.tipMasurare === 'mTH' || vehicul.tipMasurare === 'ORE'
                        ? Number(((costTotal / Math.max(1, vehicul?.valoareContorCurent || 1)) * 100).toFixed(2))
                        : kpiCostPer1000Km} RON
                    </p>
                  </div>
                  <Clock className="w-7 h-7 text-sage-500" />
                </div>

                <div className="p-4 rounded-xl bg-morning-50 border border-morning-200 flex items-center justify-between">
                  <div>
                    <p className="text-[10px] font-bold text-sage-600 uppercase tracking-wider">
                      {vehicul.tipMasurare === 'mTH' || vehicul.tipMasurare === 'ORE' ? 'Contor Total Ore Funcționare' : 'Contor Total Kilometri'}
                    </p>
                    <p className="text-xl font-black text-slate-800 font-mono mt-1">
                      {vehicul.valoareContorCurent} {vehicul.tipMasurare}
                    </p>
                  </div>
                  <Wrench className="w-7 h-7 text-sage-500" />
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: MENTENANȚĂ PREVENTIVĂ & BASELINE DATA PER VEHICLE */}
          {activeTab === 'mentenanta' && (
            <div className="pleasant-card rounded-2xl p-6 space-y-4 bg-white border border-morning-200">
              <div className="flex items-center justify-between border-b border-morning-200 pb-3">
                <div>
                  <h3 className="text-sm font-extrabold text-sapphire-900">
                     Valori de Bază (Ultimul Schimb) & Monitorizare Alerte Mentenanță
                  </h3>
                  <p className="text-xs text-sage-600 font-medium">
                    Setați contorul sau data ultimului schimb pentru fiecare operațiune. Din aceste date de bază sistemul calculează automat alertarea!
                  </p>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs text-slate-700 min-w-[850px]">
                  <thead className="bg-morning-100 text-sage-700 uppercase text-[10px] tracking-wider font-bold">
                    <tr>
                      <th className="p-3">Operațiune Mentenanță</th>
                      <th className="p-3 font-mono">Limită Maximă</th>
                      <th className="p-3 font-mono bg-sapphire-50 text-sapphire-900">Valoare de Bază (Ultimul Schimb)</th>
                      <th className="p-3 font-mono">Contor Curent Utilaj</th>
                      <th className="p-3 font-mono">Rulaj Parcurs de la Schimb</th>
                      <th className="p-3 font-mono">Rămas până la Alertă</th>
                      <th className="p-3 text-center">Status</th>
                      <th className="p-3 text-right">Actiune</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-morning-200 font-medium">
                    {baselinesList.map((b) => (
                      <tr key={b.regulaId} className={`hover:bg-morning-50 transition ${b.esteDepasit ? 'bg-roseash-100/40' : b.esteInPrag ? 'bg-amber-50/40' : ''}`}>
                        <td className="p-3 font-extrabold text-sapphire-900 whitespace-nowrap">{b.denumireOperatiune}</td>
                        <td className="p-3 font-mono font-bold text-slate-800 whitespace-nowrap">
                          {b.valoareMaxima} {b.tipTrigger}
                        </td>
                        {/* CLICKABLE baseline cell */}
                        <td
                          className="p-3 font-mono font-extrabold text-sapphire-900 bg-sapphire-50 cursor-pointer hover:bg-sapphire-100 transition group"
                          title="Setare valoare de referință"
                          onClick={() => {
                            setShowBaselineModal(b);
                            setBaselineContor(b.ultimulSchimbContor || 0);
                            setBaselineData(b.ultimulSchimbData ? new Date(b.ultimulSchimbData).toISOString().split('T')[0] : new Date().toISOString().split('T')[0]);
                            setBaselineObs('');
                            setBaselineMecanic('');
                          }}
                        >
                          <span className="flex items-center space-x-1">
                            <span>{b.ultimulSchimbContor} {b.tipTrigger}</span>
                            <Edit3 className="w-3 h-3 text-sapphire-400 opacity-0 group-hover:opacity-100 transition" />
                          </span>
                          <span className="block text-[10px] text-sage-600 font-normal">
                            {new Date(b.ultimulSchimbData).toLocaleDateString('ro-RO')}
                          </span>
                        </td>
                        <td className="p-3 font-mono font-bold text-slate-800 whitespace-nowrap">
                          {b.valoareContorCurent} {b.tipMasurareVehicul}
                        </td>
                        <td className="p-3 font-mono font-black text-sapphire-700 whitespace-nowrap">
                          {b.rulajEfectiv} {b.tipTrigger}
                        </td>
                        <td className="p-3 font-mono font-extrabold text-slate-700 whitespace-nowrap">
                          {b.ramase} {b.tipTrigger}
                        </td>
                        <td className="p-3 text-center whitespace-nowrap">
                          <span className={`inline-block px-2.5 py-1 rounded-full text-[10px] font-black whitespace-nowrap ${
                            b.statusBadge === 'CRITIC' ? 'bg-terracotta-600 text-white animate-pulse' :
                            b.statusBadge === 'AVERTIZARE' ? 'bg-amber-500 text-white' :
                            'bg-sage-100 text-sage-800'
                          }`}>
                            {b.statusBadge === 'CRITIC' ? 'DEPAŞIT' : b.statusBadge === 'AVERTIZARE' ? 'AVERTIZARE' : 'OK'}
                          </span>
                        </td>
                        <td className="p-3 text-right">
                          <div className="flex flex-col items-end gap-1">
                            {b.tipTrigger === 'ZILE' ? (
                              <button
                                onClick={() => {
                                  setShowRezolvatRapidModal(b);
                                  setRzData(new Date().toISOString().split('T')[0]);
                                  setRzContor(b.valoareContorCurent || 0);
                                  setRzMecanic('');
                                  setRzObs('');
                                }}
                                className="px-3 py-1.5 bg-sage-600 hover:bg-sage-700 text-white font-bold text-[11px] rounded-xl shadow-xs transition whitespace-nowrap flex items-center space-x-1"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>Marcat Rezolvat</span>
                              </button>
                            ) : (
                              <button
                                onClick={() => {
                                  setShowComandaRapidaModal(b);
                                  setCmdContor(b.valoareContorCurent || 0);
                                  setCmdMecanic('');
                                  setCmdObs('');
                                }}
                                className="px-3 py-1.5 bg-sapphire-500 hover:bg-sapphire-600 text-white font-bold text-[11px] rounded-xl shadow-xs transition whitespace-nowrap flex items-center space-x-1"
                              >
                                <Wrench className="w-3.5 h-3.5" />
                                <span>Creeaza Comanda Lucru</span>
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}


          {/* TAB 3: COMENZI DE LUCRU */}
          {activeTab === 'comenzi' && (
            <div className="pleasant-card rounded-2xl p-6 space-y-4">
              <h3 className="text-base font-bold text-sapphire-900">Istoric Comenzi de Lucru & Facturi Intervenții</h3>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs text-slate-700 min-w-[850px]">
                  <thead className="bg-morning-100 text-sage-700 uppercase text-[10px] tracking-wider font-bold">
                    <tr>
                      <th className="p-3">Număr Comandă</th>
                      <th className="p-3">Dată Deschidere / Închidere</th>
                      <th className="p-3">Contor Execuție</th>
                      <th className="p-3">Stare</th>
                      <th className="p-3">Mecanic Responsabil</th>
                      <th className="p-3 text-right">Cost Total Intervenție</th>
                      <th className="p-3 text-right">Acțiuni</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-morning-200">
                    {vehicul?.comenziLucru?.map((cl: any) => {
                      const sumEl = cl.elementeComanda?.reduce((s: number, el: any) => s + (el.costTotal || 0), 0) || 0;
                      return (
                        <tr key={cl.id} className="hover:bg-morning-50 transition">
                          <td className="p-3 font-extrabold text-sapphire-900 font-mono">{cl.numarComanda}</td>
                          <td className="p-3 text-sage-700 font-medium">
                            {new Date(cl.dataDeschidere).toLocaleDateString('ro-RO')}
                            {cl.dataFinalizare && ` - ${new Date(cl.dataFinalizare).toLocaleDateString('ro-RO')}`}
                          </td>
                          <td className="p-3 whitespace-nowrap">
                            <ContorValue
                              value={cl.valoareContorLaExecutie}
                              unit={vehicul?.tipMasurare || 'KM'}
                              sursa={cl.sursaContor}
                              detalii={cl.sursaContorDetalii}
                            />
                          </td>
                          <td className="p-3">
                            <span className={`px-2.5 py-1 rounded-full text-[10px] font-bold ${
                              cl.stare === 'FINALIZAT' ? 'bg-sapphire-50 text-sapphire-600 border border-sapphire-100' : 'bg-periwinkle-100 text-periwinkle-700'
                            }`}>
                              {cl.stare}
                            </span>
                          </td>
                          <td className="p-3 font-bold text-slate-800">{cl.mecanicResponsabil || 'Atelier'}</td>
                          <td className="p-3 text-right font-mono font-extrabold text-sapphire-900">{sumEl} RON</td>
                          <td className="p-3 text-right">
                            <button
                              onClick={() => setShowViewModal({
                                ...cl,
                                vehiculNumarIntern: vehicul.numarIntern,
                                vehiculInmatriculare: vehicul.numarInmatriculare,
                                vehiculMarca: vehicul.marca,
                                vehiculModel: vehicul.model,
                                vehiculSerieSasiu: vehicul.serieSasiu || vehicul.vin,
                                vehiculTipMasurare: vehicul.tipMasurare || 'KM/mTH',
                              })}
                              className="px-3 py-1.5 bg-sapphire-50 hover:bg-sapphire-100 text-sapphire-700 font-bold text-[11px] rounded-xl border border-sapphire-200 transition flex items-center space-x-1.5 ml-auto"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>Vizualizare</span>
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>

                </table>
              </div>

              {/* SECTIUNE DEDICATA: REGISTRU PIESE MONTATE & TRASABILITATE ACHIZITII (FURNIZOR & FACTURA) */}
              <div className="mt-8 pt-6 border-t border-morning-300 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h4 className="text-sm font-extrabold text-sapphire-900 flex items-center space-x-2">
                      <span className="p-1.5 bg-emerald-100 text-emerald-800 rounded-lg">
                        <Layers className="w-4 h-4 text-emerald-700" />
                      </span>
                      <span>Registru Piese Montate & Istoric Achiziții (Trasabilitate Furnizori & Facturi)</span>
                    </h4>
                    <p className="text-xs text-sage-600 mt-0.5">
                      Vedeți exact de la ce companie, cu ce factură fiscală, la ce preț și când a fost achiziționată și montată fiecare piesă pe acest utilaj.
                    </p>
                  </div>
                  <div className="relative w-full sm:w-64">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                    <input
                      type="text"
                      placeholder="Căutare piesă, furnizor, factură..."
                      value={pieseSearchQuery}
                      onChange={(e) => setPieseSearchQuery(e.target.value)}
                      className="w-full pl-9 pr-3 py-1.5 bg-white border border-morning-300 rounded-xl text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
                    />
                  </div>
                </div>

                {(() => {
                  const allPieseMontate = (vehicul?.comenziLucru || []).flatMap((cl: any) =>
                    (cl.elementeComanda || []).map((el: any) => {
                      const furnizor = el.furnizor || el.articolStoc?.intrariStoc?.[0]?.furnizor || null;
                      const factura = el.numarFactura || el.articolStoc?.intrariStoc?.[0]?.numarFactura || null;
                      const dataFactura = el.articolStoc?.intrariStoc?.[0]?.dataFactura || null;
                      const pretUnit = Number(el.pretUnitar || el.articolStoc?.intrariStoc?.[0]?.pretUnitar || 0);
                      const costTotal = Number(el.costTotal != null ? el.costTotal : (Number(el.cantitate || 1) * pretUnit));
                      const prov = getProvenientaSuffix(el);
                      return {
                        ...el,
                        comandaId: cl.id,
                        comandaNumar: cl.numarComanda,
                        comandaStare: cl.stare,
                        comandaData: cl.dataDeschidere,
                        comandaMecanic: cl.mecanicResponsabil,
                        furnizorFinal: furnizor,
                        facturaFinal: factura,
                        dataFacturaFinal: dataFactura,
                        pretUnitFinal: pretUnit,
                        costTotalFinal: costTotal,
                        provFinal: prov,
                      };
                    })
                  );

                  const filteredPiese = allPieseMontate.filter((p: any) => {
                    if (!pieseSearchQuery) return true;
                    const q = pieseSearchQuery.toLowerCase().trim();
                    return (
                      p.descriere?.toLowerCase().includes(q) ||
                      p.furnizorFinal?.toLowerCase().includes(q) ||
                      p.facturaFinal?.toLowerCase().includes(q) ||
                      p.comandaNumar?.toLowerCase().includes(q) ||
                      p.comandaMecanic?.toLowerCase().includes(q)
                    );
                  });

                  if (filteredPiese.length === 0) {
                    return (
                      <div className="p-8 text-center bg-morning-50 rounded-xl border border-morning-200 text-xs text-sage-600">
                        {pieseSearchQuery ? (
                          <span>Nicio piesă nu corespunde căutării &ldquo;{pieseSearchQuery}&rdquo;.</span>
                        ) : (
                          <span>Nu există încă piese montate înregistrate în comenzile de lucru ale acestui vehicul.</span>
                        )}
                      </div>
                    );
                  }

                  return (
                    <div className="overflow-x-auto rounded-xl border border-morning-200">
                      <table className="w-full text-left text-xs text-slate-700 min-w-[900px]">
                        <thead className="bg-morning-100 text-sage-700 uppercase text-[10px] tracking-wider font-bold border-b border-morning-200">
                          <tr>
                            <th className="p-3">Dată Montaj & Comandă</th>
                            <th className="p-3">Descriere Piesă / Consumabil</th>
                            <th className="p-3">Companie Furnizoare</th>
                            <th className="p-3">Factură Achiziție</th>
                            <th className="p-3 font-mono text-center">Cant.</th>
                            <th className="p-3 font-mono text-right">Preț Achiziție</th>
                            <th className="p-3 font-mono text-right">Cost Total</th>
                            <th className="p-3 text-right">Acțiuni</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-morning-200 bg-white">
                          {filteredPiese.map((p: any, pIdx: number) => (
                            <tr key={`${p.id}-${pIdx}`} className="hover:bg-morning-50 transition">
                              <td className="p-3">
                                <span className="font-mono font-bold text-sapphire-900 block">{p.comandaNumar}</span>
                                <span className="text-[10px] text-sage-500">
                                  {new Date(p.comandaData).toLocaleDateString('ro-RO')} • {p.comandaMecanic || 'Atelier'}
                                </span>
                              </td>
                              <td className="p-3 font-semibold text-slate-900">
                                {p.descriere}
                                {p.provFinal && (
                                  <span className="text-slate-500 text-[10px] font-normal block">({p.provFinal})</span>
                                )}
                              </td>
                              <td className="p-3">
                                {p.furnizorFinal ? (
                                  <span className="inline-flex items-center space-x-1 px-2 py-0.5 rounded-lg bg-sapphire-50 border border-sapphire-200 text-sapphire-900 font-bold text-[11px]">
                                    <Building2 className="w-3 h-3 text-sapphire-600" />
                                    <span>{p.furnizorFinal}</span>
                                  </span>
                                ) : (
                                  <span className="text-slate-400 italic text-[11px]">Magazie Internă</span>
                                )}
                              </td>
                              <td className="p-3">
                                {p.facturaFinal ? (
                                  <button
                                    type="button"
                                    onClick={() => handleOpenFacturaInEfactura(p.facturaFinal)}
                                    className="inline-flex items-center space-x-1 px-2 py-0.5 rounded-lg bg-morning-100 hover:bg-sapphire-100 text-slate-800 hover:text-sapphire-900 border border-morning-300 transition text-[11px] font-medium"
                                    title="Deschide factura în ANAF e-Factura"
                                  >
                                    <FileText className="w-3 h-3 text-slate-500" />
                                    <span>Factura: <strong className="underline decoration-dotted">{p.facturaFinal}</strong></span>
                                    {p.dataFacturaFinal && (
                                      <span className="text-[10px] text-slate-500 ml-1">({new Date(p.dataFacturaFinal).toLocaleDateString('ro-RO')})</span>
                                    )}
                                  </button>
                                ) : (
                                  <span className="text-slate-400 italic text-[11px]">-</span>
                                )}
                              </td>
                              <td className="p-3 font-mono font-bold text-center text-slate-800">
                                {p.cantitate} buc
                              </td>
                              <td className="p-3 font-mono font-bold text-right text-slate-700">
                                {p.pretUnitFinal > 0
                                  ? `${p.pretUnitFinal.toLocaleString('ro-RO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} RON`
                                  : '-'}
                              </td>
                              <td className="p-3 font-mono font-extrabold text-right text-sapphire-900">
                                {p.costTotalFinal.toLocaleString('ro-RO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} RON
                              </td>
                              <td className="p-3 text-right">
                                {p.facturaFinal && (
                                  <button
                                    type="button"
                                    onClick={() => handleOpenFacturaInEfactura(p.facturaFinal)}
                                    className="px-2.5 py-1 rounded-lg bg-sapphire-50 hover:bg-sapphire-100 text-sapphire-700 font-bold text-[10px] border border-sapphire-200 transition inline-flex items-center space-x-1"
                                    title="Vezi Factura în e-Factura"
                                  >
                                    <FileText className="w-3 h-3" />
                                    <span>Vezi Factură</span>
                                  </button>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  );
                })()}
              </div>
            </div>
          )}

          {/* TAB 4: ANVELOPE */}
          {activeTab === 'anvelope' && (
            <div className="pleasant-card rounded-2xl p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-bold text-sapphire-900">Anvelope Montate pe Șasiu Utilaj</h3>
                <Link
                  href="/anvelope"
                  className="text-xs font-bold text-sapphire-600 hover:text-sapphire-800 flex items-center space-x-1"
                >
                  <span>Deschide Harta Axelor</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </Link>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {vehicul?.anvelope?.map((anv: any) => {
                  const isVehMth = /MTH|ORE|HOUR/i.test(String(vehicul?.tipMasurare || ''));
                  const baseMount = isVehMth ? Number(anv.oreMontare || 0) : Number(anv.kilometrajMontare || 0);
                  const kmCurenti =
                    baseMount > 0 && Number(vehicul.valoareContorCurent || 0) > baseMount
                      ? Number(vehicul.valoareContorCurent) - baseMount
                      : 0;
                  const rulajTotal = (anv.rulajTotalKm || 0) + kmCurenti;

                  return (
                    <div key={anv.id} className="p-4 rounded-xl border border-morning-200 bg-white flex justify-between items-center hover:border-sapphire-300 transition">
                      <div>
                        <p className="font-extrabold text-sapphire-900 text-xs">{anv.marca} {anv.model} ({anv.dimensiune})</p>
                        <p className="text-[10px] text-sage-600 font-mono mt-0.5">
                          Serie: {anv.serieAnvelopa} | Poziție: <strong className="text-sapphire-900">{getLabelPozitie(anv.pozitieAx).titlu || 'Șasiu'} ({getLabelPozitie(anv.pozitieAx).descriere})</strong>
                          {baseMount > 0 && (
                            <>
                              {' '}| Montat la:{' '}
                              <ContorValue
                                value={baseMount}
                                unit={vehicul?.tipMasurare || 'KM'}
                                sursa={anv.sursaContorMontare}
                                detalii={anv.sursaContorMontareDetalii}
                              />
                            </>
                          )}
                        </p>
                      </div>
                      <div className="text-right font-mono">
                        <p className="text-xs font-extrabold text-sapphire-700 bg-sapphire-50 px-2.5 py-1 rounded-lg border border-sapphire-100">
                          {Math.round(rulajTotal).toLocaleString('ro-RO')} KM
                        </p>
                        <p className="text-[10px] text-sage-500 font-semibold mt-0.5">Rulaj acumulat</p>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* TAB 5: LICHIDE & SCURGERI */}
          {activeTab === 'lichide' && (
            <div className="space-y-6">
              {/* STARE NORME SCHIMB FLUIDE */}
              <div className="pleasant-card rounded-2xl p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-base font-bold text-sapphire-900">Stare Intervale &amp; Norme Fluide</h3>
                    <p className="text-xs text-sage-600">Monitorizare km / mTH și luni de la ultimul schimb configurat pe categorie sau vehicul</p>
                  </div>
                  <Link
                    href="/fluide?tab=flota"
                    className="px-3.5 py-2 rounded-xl bg-sapphire-500 hover:bg-sapphire-600 text-white text-xs font-bold flex items-center space-x-1.5 transition"
                  >
                    <Droplets className="w-3.5 h-3.5" />
                    <span>Gestionează în Uleiuri &amp; Fluide</span>
                  </Link>
                </div>

                {statusSchimburiFluide.length === 0 ? (
                  <div className="p-4 rounded-xl bg-morning-100 border border-morning-200 text-xs text-sage-700">
                    Nu există norme de fluide configurate pentru categoria acestui vehicul.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                    {statusSchimburiFluide.map((st: any) => {
                      const pct = Math.min(100, Math.max(4, Number(st.procentConsum || 0)));
                      const unit = st.unitateMasura || 'KM';
                      return (
                        <div
                          key={st.id || st.tipLichid}
                          className={`p-4 rounded-xl border space-y-2 text-xs ${
                            st.esteDepasit
                              ? 'bg-roseash-50 border-roseash-300'
                              : st.esteInPragAvertizare
                              ? 'bg-amber-50 border-amber-200'
                              : 'bg-morning-50 border-morning-200'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-extrabold text-sapphire-900">
                              {st.tipLichid?.replace(/_/g, ' ')}
                            </span>
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                              st.esteDepasit
                                ? 'bg-terracotta-600 text-white'
                                : st.esteInPragAvertizare
                                ? 'bg-amber-100 text-amber-800 border border-amber-300'
                                : 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                            }`}>
                              {st.esteDepasit ? 'DEPĂȘIT' : st.esteInPragAvertizare ? 'AVERTIZARE' : 'OPTIM'}
                            </span>
                          </div>
                          <div className="font-mono text-[11px] text-sapphire-900 font-bold">
                            {Number(st.rulajEfectiv || 0).toLocaleString('ro-RO')}
                            {st.intervalPrincipal ? ` / ${Number(st.intervalPrincipal).toLocaleString('ro-RO')} ${unit}` : ` ${unit}`}
                          </div>
                          <div className="w-full h-1.5 rounded-full bg-morning-200 overflow-hidden">
                            <div
                              className={`h-full rounded-full ${
                                st.esteDepasit ? 'bg-terracotta-600' : st.esteInPragAvertizare ? 'bg-amber-500' : 'bg-emerald-500'
                              }`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <div className="text-[10px] text-sage-600 font-mono flex items-center flex-wrap gap-1">
                            <span>Ultimul schimb:</span>
                            <ContorValue
                              value={st.ultimulSchimbContor}
                              unit={unit}
                              sursa={st.ultimulSchimbSursaContor}
                              detalii={st.ultimulSchimbSursaDetalii}
                            />
                            <span>· {new Date(st.ultimulSchimbData).toLocaleDateString('ro-RO')}</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="pleasant-card rounded-2xl p-6 space-y-4">
                <h3 className="text-base font-bold text-sapphire-900">Jurnal Completări &amp; Schimburi Fluide</h3>
                {(!vehicul?.completariLichid || vehicul.completariLichid.length === 0) ? (
                  <div className="p-6 text-center rounded-xl bg-morning-100 border border-morning-200 text-xs text-sage-600">
                    Nu există încă schimburi sau completări de fluide înregistrate pe acest vehicul.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {vehicul.completariLichid.map((lic: any) => {
                      const isSchimb = String(lic.tipOperatiune || '').toUpperCase().includes('SCHIMB');
                      return (
                        <div key={lic.id} className="p-3 rounded-xl bg-morning-50 border border-morning-200 text-xs flex flex-wrap justify-between items-center gap-2">
                          <div className="space-y-0.5">
                            <div className="flex items-center space-x-2">
                              <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                                isSchimb ? 'bg-emerald-100 text-emerald-800 border-emerald-200' : 'bg-amber-100 text-amber-800 border-amber-200'
                              }`}>
                                {isSchimb ? 'SCHIMB' : 'COMPLETARE'}
                              </span>
                              <p className="font-bold text-sapphire-900">{lic.tipLichid?.replace(/_/g, ' ')} — {lic.marcaUlei || 'Standard'}</p>
                            </div>
                            <p className="text-[10px] text-sage-600 font-mono flex items-center flex-wrap gap-1">
                              <span>Dată: {new Date(lic.dataCompletare).toLocaleDateString('ro-RO')} · Contor:</span>
                              <ContorValue
                                value={lic.valoareContor}
                                unit={lic.unitateContor || vehicul?.tipMasurare || 'KM'}
                                sursa={lic.sursaContor}
                                detalii={lic.sursaContorDetalii}
                              />
                              <span>· Mecanic: {lic.mecanic}</span>
                            </p>
                          </div>
                          <div className="font-mono text-right">
                            <p className="font-black text-sapphire-900">{lic.cantitateLitri} L</p>
                            <p className="text-[10px] text-sage-600">{Number(lic.costTotal || 0).toLocaleString('ro-RO', { minimumFractionDigits: 2 })} RON</p>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* MODAL SETARE VALOARE DE BAZA (EDITARE MANUALA) */}
      {showBaselineModal && (
        <div className="fixed inset-0 bg-sapphire-900/40 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-2xl border border-morning-200 p-6 max-w-md w-full space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-morning-200 pb-3">
              <h3 className="font-extrabold text-sapphire-900 text-base flex items-center space-x-2">
                <Clock className="w-5 h-5 text-sapphire-500" />
                <span>Setare Valoare de Baza (Ultimul Schimb)</span>
              </h3>
              <button onClick={() => setShowBaselineModal(null)} className="text-sage-400 hover:text-sapphire-900 font-bold">X</button>
            </div>
            <form onSubmit={handleSaveBaseline} className="space-y-4 text-xs">
              <div className="p-3 bg-sapphire-50 border border-sapphire-200 rounded-xl space-y-1">
                <p className="font-extrabold text-sapphire-900">{showBaselineModal.denumireOperatiune}</p>
                <p className="text-[11px] text-sage-700 font-medium">
                  Setarea contorului sau datei ultimului schimb efectuat. Din aceasta valoare sistemul masoara exact parcursul!
                </p>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-extrabold text-sapphire-900 block mb-1">
                    Contor Ultimul Schimb ({showBaselineModal.tipTrigger}): *
                  </label>
                  <input
                    type="number"
                    required
                    value={baselineContor}
                    onChange={(e) => setBaselineContor(Number(e.target.value))}
                    className="w-full bg-morning-100 border border-morning-200 rounded-xl p-2.5 font-mono font-bold text-sapphire-900"
                  />
                </div>
                <div>
                  <label className="font-extrabold text-sapphire-900 block mb-1">Data Ultimului Schimb: *</label>
                  <input
                    type="date"
                    required
                    value={baselineData}
                    onChange={(e) => setBaselineData(e.target.value)}
                    className="w-full bg-morning-100 border border-morning-200 rounded-xl p-2.5 font-bold text-sapphire-900"
                  />
                </div>
              </div>
              <div>
                <label className="font-extrabold text-sapphire-900 block mb-1">Mecanic / Efectuat de:</label>
                <input
                  type="text"
                  placeholder="ex: Mec. Ion Popescu"
                  value={baselineMecanic}
                  onChange={(e) => setBaselineMecanic(e.target.value)}
                  className="w-full bg-morning-100 border border-morning-200 rounded-xl p-2.5 font-bold text-sapphire-900"
                />
              </div>
              <div>
                <label className="font-extrabold text-sapphire-900 block mb-1">Observatii / Factura Schimb:</label>
                <input
                  type="text"
                  placeholder="ex: Schimb efectuat in reprezentanta..."
                  value={baselineObs}
                  onChange={(e) => setBaselineObs(e.target.value)}
                  className="w-full bg-morning-100 border border-morning-200 rounded-xl p-2.5 font-bold text-sapphire-900"
                />
              </div>
              <div className="flex justify-end space-x-2 pt-2">
                <button type="button" onClick={() => setShowBaselineModal(null)} className="px-4 py-2 bg-morning-200 text-slate-700 font-bold rounded-xl">Renunta</button>
                <button type="submit" className="px-5 py-2 bg-sapphire-500 hover:bg-sapphire-600 text-white font-bold rounded-xl shadow-xs">Salveaza Valoarea de Baza</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL REZOLVARE RAPIDA (ZILE-trigger: Suflare filtru aer etc.) */}
      {showRezolvatRapidModal && (
        <div className="fixed inset-0 bg-sapphire-900/40 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-2xl border border-morning-200 p-6 max-w-md w-full space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-morning-200 pb-3">
              <h3 className="font-extrabold text-sapphire-900 text-base flex items-center space-x-2">
                <CheckCircle2 className="w-5 h-5 text-sage-500" />
                <span>Marcare Rezolvat: {showRezolvatRapidModal.denumireOperatiune}</span>
              </h3>
              <button onClick={() => setShowRezolvatRapidModal(null)} className="text-sage-400 hover:text-sapphire-900 font-bold">X</button>
            </div>
            <form onSubmit={handleRezolvatRapid} className="space-y-4 text-xs">
              <div className="p-3 bg-sage-50 border border-sage-200 rounded-xl space-y-1">
                <p className="font-extrabold text-sage-900">{showRezolvatRapidModal.denumireOperatiune}</p>
                <p className="text-[11px] text-sage-700 font-medium">
                  Marcarea ca rezolvat va reseta contorul. Sistemul va incepe masurarea de la aceasta data!
                </p>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-extrabold text-sapphire-900 block mb-1">Data Efectuarii: *</label>
                  <input
                    type="date"
                    required
                    value={rzData}
                    onChange={(e) => setRzData(e.target.value)}
                    className="w-full bg-morning-100 border border-morning-200 rounded-xl p-2.5 font-bold text-sapphire-900"
                  />
                </div>
                <div>
                  <label className="font-extrabold text-sapphire-900 block mb-1">Contor la Efectuare (KM / mTH):</label>
                  <input
                    type="number"
                    value={rzContor}
                    onChange={(e) => setRzContor(Number(e.target.value))}
                    className="w-full bg-morning-100 border border-morning-200 rounded-xl p-2.5 font-mono font-bold text-sapphire-900"
                  />
                </div>
              </div>
              <div>
                <label className="font-extrabold text-sapphire-900 block mb-1">Efectuat de (Mecanic): *</label>
                <input
                  type="text"
                  required
                  placeholder="ex: Mec. Vasile Ionescu"
                  value={rzMecanic}
                  onChange={(e) => setRzMecanic(e.target.value)}
                  className="w-full bg-morning-100 border border-morning-200 rounded-xl p-2.5 font-bold text-sapphire-900"
                />
              </div>
              <div>
                <label className="font-extrabold text-sapphire-900 block mb-1">Observatii:</label>
                <input
                  type="text"
                  placeholder="ex: Suflare efectuata cu compresor atelier..."
                  value={rzObs}
                  onChange={(e) => setRzObs(e.target.value)}
                  className="w-full bg-morning-100 border border-morning-200 rounded-xl p-2.5 font-bold text-sapphire-900"
                />
              </div>
              <div className="flex justify-end space-x-2 pt-2">
                <button type="button" onClick={() => setShowRezolvatRapidModal(null)} className="px-4 py-2 bg-morning-200 text-slate-700 font-bold rounded-xl">Renunta</button>
                <button type="submit" className="px-5 py-2 bg-sage-600 hover:bg-sage-700 text-white font-bold rounded-xl shadow-xs">Confirm Rezolvat &amp; Resetare Contor</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL CREARE COMANDA DE LUCRU RAPIDA (KM/MTH-trigger: Schimb ulei motor etc.) */}
      {showComandaRapidaModal && (
        <div className="fixed inset-0 bg-sapphire-900/40 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-2xl border border-morning-200 p-6 max-w-md w-full space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-morning-200 pb-3">
              <h3 className="font-extrabold text-sapphire-900 text-base flex items-center space-x-2">
                <Wrench className="w-5 h-5 text-sapphire-500" />
                <span>Creare Comanda de Lucru: {showComandaRapidaModal.denumireOperatiune}</span>
              </h3>
              <button onClick={() => setShowComandaRapidaModal(null)} className="text-sage-400 hover:text-sapphire-900 font-bold">X</button>
            </div>
            <form onSubmit={handleCreazaComandaRapida} className="space-y-4 text-xs">
              <div className="p-3 bg-sapphire-50 border border-sapphire-200 rounded-xl space-y-1">
                <p className="font-extrabold text-sapphire-900">{showComandaRapidaModal.denumireOperatiune}</p>
                <p className="text-[11px] text-sage-700 font-medium">
                  Se va crea o Comanda de Lucru noua. Acolo veti putea adauga piesele si efectua schimbul complet.
                </p>
              </div>
              {(() => {
                const isTrailer = vehicul?.categorieEnum === 'REMORCA' || vehicul?.categorieEnum === 'SEMIREMORCA' || vehicul?.categorieEnum?.includes('REMORCA');
                const coupledTractor = vehicul?.cuplariSemiremorca?.[0]?.capTractor;

                return (
                  <div className="space-y-3">
                    {isTrailer && (
                      <div className="p-3 rounded-2xl border bg-amber-50/90 border-amber-300 space-y-2 text-xs">
                        <div className="flex items-center space-x-2 text-amber-900 font-extrabold">
                          <Truck className="w-4 h-4 text-amber-600 flex-shrink-0" />
                          <span>Semiremorcă (Fără contor propriu pe șasiu)</span>
                        </div>

                        {coupledTractor ? (
                          <div className="p-2.5 bg-white rounded-xl border border-amber-200 flex items-center justify-between shadow-xs">
                            <div>
                              <p className="text-[10px] text-sage-600 font-bold uppercase tracking-wider"> Cuplat Activ la Cap Tractor:</p>
                              <p className="font-extrabold text-sapphire-900">
                                {coupledTractor.numarIntern} ({coupledTractor.numarInmatriculare}) - {coupledTractor.marca}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => setCmdContor(coupledTractor.valoareContorCurent || 0)}
                              className="px-3 py-1.5 bg-amber-500 hover:bg-amber-600 text-white rounded-xl text-[11px] font-bold shadow-xs transition"
                            >
                              Preia KM: {coupledTractor.valoareContorCurent} KM
                            </button>
                          </div>
                        ) : null}

                        <div>
                          <label className="text-[10px] text-sage-700 font-bold block mb-1">
                            Selectează Cap Tractor care tractează semiremorca:
                          </label>
                          <FilterableSelect
                            onChange={(e) => {
                              const tr = vehicule.find((v: any) => v.id === e.target.value);
                              if (tr) setCmdContor(tr.valoareContorCurent || 0);
                            }}
                            searchPlaceholder="Caută cap tractor..."
                            className="w-full bg-white border border-amber-300 rounded-xl p-2 font-bold text-sapphire-900 text-xs"
                          >
                            <option value="">-- Alege Cap Tractor din flotă --</option>
                            {vehicule
                              .filter((v: any) => v.categorieEnum === 'CAP_TRACTOR')
                              .map((tr: any) => (
                                <option key={tr.id} value={tr.id}>
                                   {tr.numarIntern} ({tr.numarInmatriculare}) - {tr.marca} • Contor Curent: {tr.valoareContorCurent} KM
                                </option>
                              ))}
                          </FilterableSelect>
                        </div>
                      </div>
                    )}

                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="font-extrabold text-sapphire-900 block mb-1">
                          {isTrailer ? 'Index KM Cap Tractor: *' : 'Contor Curent la Executare: *'}
                        </label>
                        <input
                          type="number"
                          required
                          min="1"
                          value={cmdContor}
                          onChange={(e) => setCmdContor(Number(e.target.value))}
                          placeholder={isTrailer ? 'KM cap tractor...' : 'ex: 150000'}
                          className="w-full bg-morning-100 border border-morning-200 rounded-xl p-2.5 font-mono font-bold text-sapphire-900"
                        />
                      </div>
                      <div>
                        <label className="font-extrabold text-sapphire-900 block mb-1">Mecanic Responsabil: *</label>
                        <input
                          type="text"
                          required
                          placeholder="ex: Mec. Ion Popescu"
                          value={cmdMecanic}
                          onChange={(e) => setCmdMecanic(e.target.value)}
                          className="w-full bg-morning-100 border border-morning-200 rounded-xl p-2.5 font-bold text-sapphire-900"
                        />
                      </div>
                    </div>
                  </div>
                );
              })()}
              <div>
                <label className="font-extrabold text-sapphire-900 block mb-1">Observatii Initiale:</label>
                <input
                  type="text"
                  placeholder="ex: Schimb ulei motor + filtru la 150.000 KM"
                  value={cmdObs}
                  onChange={(e) => setCmdObs(e.target.value)}
                  className="w-full bg-morning-100 border border-morning-200 rounded-xl p-2.5 font-bold text-sapphire-900"
                />
              </div>
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-[11px] text-amber-800 font-medium">
                Dupa creare veti fi redirectionat automat catre tab-ul "Comenzi de Lucru" pentru adaugarea pieselor si finalizarii!
              </div>
              <div className="flex justify-end space-x-2 pt-2">
                <button type="button" onClick={() => setShowComandaRapidaModal(null)} className="px-4 py-2 bg-morning-200 text-slate-700 font-bold rounded-xl">Renunta</button>
                <button type="submit" className="px-5 py-2 bg-sapphire-500 hover:bg-sapphire-600 text-white font-bold rounded-xl shadow-xs">Creeaza Comanda de Lucru</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL PREVIZUALIZARE FIȘĂ A4 (COMANDĂ DE LUCRU & DEVIZ) */}

      {showViewModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-slate-900/90 text-slate-100 p-6 rounded-2xl w-full max-w-4xl max-h-[92vh] overflow-y-auto space-y-4 shadow-2xl border border-slate-700">
            <div className="flex items-center justify-between border-b border-slate-700 pb-3">
              <div className="flex items-center space-x-2 text-white font-bold">
                <FileText className="w-5 h-5 text-sapphire-400" />
                <span>Previzualizare Fișă A4 (Comandă {showViewModal.numarComanda})</span>
              </div>

              <div className="flex items-center space-x-3">
                <button
                  onClick={handlePrintDocument}
                  className="px-4 py-2 rounded-xl bg-sapphire-500 hover:bg-sapphire-600 text-white font-bold text-xs shadow-md flex items-center space-x-2 transition"
                >
                  <Printer className="w-4 h-4" />
                  <span>Printează / Salvează PDF</span>
                </button>

                <button onClick={() => setShowViewModal(null)} className="text-slate-400 hover:text-white">
                  <X className="w-6 h-6" />
                </button>
              </div>
            </div>

            {/*  PRINTABLE A4 SHEET VIEW  */}
            <div id="printable-a4-area" className="p-8 bg-white text-slate-800 rounded-xl space-y-6 font-sans">
              {/* Document Header */}
              <div className="flex items-start justify-between border-b-2 border-slate-900 pb-4">
                <div>
                  <h2 className="text-2xl font-extrabold tracking-wider text-slate-900 uppercase">FleetCMD CMMS Enterprise</h2>
                  <p className="text-xs font-semibold text-slate-600">Sistem de Gestiune Flotă, Mentenanță & Atelier Intern</p>
                  <p className="text-[11px] text-slate-500 mt-1">Departament Tehnic | Șantier Central</p>
                </div>

                <div className="text-right">
                  <div className="inline-block px-3 py-1 rounded bg-slate-100 border border-slate-300 text-slate-900 font-mono font-extrabold text-lg">
                    {showViewModal.numarComanda}
                  </div>
                  <p className="text-xs font-bold text-slate-700 mt-1">
                    Stare: <span className="uppercase">{showViewModal.stare}</span>
                  </p>
                  <p className="text-[11px] text-slate-500">
                    Data deschidere deviz: {new Date(showViewModal.dataDeschidere).toLocaleDateString('ro-RO')}
                  </p>
                </div>
              </div>

              <div className="text-center my-2">
                <h3 className="text-xl font-black text-slate-900 uppercase tracking-widest border-b border-slate-300 pb-1 inline-block">
                  FIȘĂ COMANDĂ DE LUCRU & DEVIZ SERVIZ
                </h3>
              </div>

              {/* Section I: Date Utilaj */}
              <div className="grid grid-cols-2 gap-4 text-xs bg-slate-50 p-4 rounded-lg border border-slate-200">
                <div>
                  <p className="font-bold text-slate-900 uppercase text-[10px] tracking-wider mb-1">I. Date Utilaj / Vehicul</p>
                  <p><strong>Număr Intern:</strong> {showViewModal.vehiculNumarIntern}</p>
                  <p><strong>Număr Înmatriculare:</strong> {showViewModal.vehiculInmatriculare}</p>
                  <p><strong>Marcă & Model:</strong> {showViewModal.vehiculMarca} {showViewModal.vehiculModel}</p>
                </div>

                <div>
                  <p className="font-bold text-slate-900 uppercase text-[10px] tracking-wider mb-1">Date Tehnice Execuție</p>
                  <p><strong>Serie Șasiu / VIN:</strong> {showViewModal.vehiculSerieSasiu}</p>
                  <p>
                    <strong>Contor la Execuție:</strong>{' '}
                    <ContorValue
                      variant="print"
                      value={showViewModal.valoareContorLaExecutie}
                      unit={showViewModal.vehiculTipMasurare}
                      sursa={showViewModal.sursaContor}
                      detalii={showViewModal.sursaContorDetalii}
                      emptyText="Nespecificat (neînregistrat)"
                    />
                  </p>
                  <p><strong>Data finalizare lucrare:</strong> {showViewModal.dataFinalizare ? new Date(showViewModal.dataFinalizare).toLocaleDateString('ro-RO') : 'În Desfășurare'}</p>
                </div>
              </div>

              {/* Section II: Echipa Atelier */}
              <div className="text-xs bg-slate-50 p-3 rounded-lg border border-slate-200">
                <p className="font-bold text-slate-900 uppercase text-[10px] tracking-wider mb-1">II. Informații Atelier & Mecanici Responsabili</p>
                <p><strong>Mecanic(i) Responsabil(i):</strong> {showViewModal.mecanicResponsabil || 'Atelier Intern'}</p>
                {showViewModal.observatii && <p className="mt-1"><strong>Observații / Motiv Intervenție:</strong> {showViewModal.observatii}</p>}
              </div>

              {/* Section III: Tabel Elemente & Piese Consumate */}
              <div className="space-y-2">
                <p className="font-bold text-slate-900 uppercase text-[10px] tracking-wider">III. Desfășurător Elemente, Piese Schimb & Manoperă</p>

                <table className="w-full text-left text-xs border border-slate-300 divide-y divide-slate-300">
                  <thead className="bg-slate-100 text-slate-800 font-bold uppercase text-[10px]">
                    <tr>
                      <th className="p-2 border-r border-slate-300 w-10 text-center">#</th>
                      <th className="p-2 border-r border-slate-300">Descriere Operațiune / Piesă</th>
                      <th className="p-2 border-r border-slate-300">Proveniență & Factură Achiziție</th>
                      <th className="p-2 border-r border-slate-300 w-20 text-center">Cant.</th>
                      <th className="p-2 border-r border-slate-300 w-28 text-right">Preț Unitar</th>
                      <th className="p-2 w-28 text-right">Total (RON)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {(showViewModal.elementeComanda || []).map((el: any, idx: number) => {
                      const prov = getProvenientaSuffix(el);
                      const unitPrice = Number(el.pretUnitar || 0);
                      const lineTotal = Number(el.costTotal != null ? el.costTotal : (Number(el.cantitate || 1) * unitPrice));
                      const furnizor = el.furnizor || el.articolStoc?.intrariStoc?.[0]?.furnizor;
                      const factura = el.numarFactura || el.articolStoc?.intrariStoc?.[0]?.numarFactura;
                      const dataFactura = el.articolStoc?.intrariStoc?.[0]?.dataFactura;

                      return (
                        <tr key={idx} className="hover:bg-slate-50">
                          <td className="p-2 border-r border-slate-200 font-mono text-center">{idx + 1}</td>
                          <td className="p-2 border-r border-slate-200">
                            <span className="font-semibold text-slate-900">{el.descriere}</span>
                            {prov && (
                              <span className="text-slate-500 font-normal ml-1.5">({prov})</span>
                            )}
                          </td>
                          <td className="p-2 border-r border-slate-200">
                            {furnizor || factura ? (
                              <div className="space-y-0.5 text-[11px]">
                                {furnizor && (
                                  <div className="font-bold text-slate-800 flex items-center space-x-1">
                                    <span>🏢 {furnizor}</span>
                                  </div>
                                )}
                                {factura && (
                                  <div className="text-slate-600 flex items-center space-x-1">
                                    <button
                                      type="button"
                                      onClick={() => handleOpenFacturaInEfactura(factura)}
                                      className="hover:underline hover:text-sapphire-700 font-medium inline-flex items-center space-x-0.5"
                                      title="Deschide în e-Factura"
                                    >
                                      <span>📄 Factura: <strong>{factura}</strong></span>
                                      {dataFactura && <span className="text-slate-500 text-[10px]">({new Date(dataFactura).toLocaleDateString('ro-RO')})</span>}
                                    </button>
                                  </div>
                                )}
                              </div>
                            ) : (
                              <span className="text-slate-400 italic text-[10px]">Stoc Intern / Nespecificat</span>
                            )}
                          </td>
                          <td className="p-2 border-r border-slate-200 font-mono text-center font-bold">{el.cantitate}</td>
                          <td className="p-2 border-r border-slate-200 font-mono text-right">{unitPrice.toLocaleString('ro-RO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} RON</td>
                          <td className="p-2 font-mono font-bold text-right text-slate-900">{lineTotal.toLocaleString('ro-RO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} RON</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Section IV: Total Deviz */}
              <div className="flex justify-end pt-2">
                <div className="w-64 bg-slate-100 p-3 rounded-lg border border-slate-300 text-xs space-y-1 text-right">
                  <div className="flex justify-between">
                    <span className="font-bold text-slate-700">Subtotal Piese & Servicii:</span>
                    <span className="font-mono font-bold">
                      {showViewModal.elementeComanda?.reduce((sum: number, el: any) => sum + (el.costTotal || 0), 0) || 0} RON
                    </span>
                  </div>
                  <div className="flex justify-between text-slate-600 text-[11px]">
                    <span>TVA (0% scurtcircuit intern):</span>
                    <span>0 RON</span>
                  </div>
                  <div className="flex justify-between border-t border-slate-400 pt-1 text-sm font-extrabold text-slate-900">
                    <span>TOTAL GENERAL DEVIZ:</span>
                    <span className="font-mono text-sapphire-900">
                      {Number(showViewModal.elementeComanda?.reduce((sum: number, el: any) => sum + (el.costTotal || 0), 0) || 0)
                        .toLocaleString('ro-RO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} RON
                    </span>
                  </div>
                </div>
              </div>

              {/* Section V: Semnături */}
              <div className="grid grid-cols-2 gap-8 pt-8 border-t border-slate-300 text-xs text-center">
                <div className="space-y-8">
                  <p className="font-bold text-slate-800">Semnătură Executant / Mecanic Responsabil</p>
                  <div className="border-b border-dashed border-slate-400 w-3/4 mx-auto"></div>
                  <p className="text-[10px] text-slate-500">Data: ____ / ____ / ________</p>
                </div>

                <div className="space-y-8">
                  <p className="font-bold text-slate-800">Semnătură Receptionat / Șef Flotă & Atelier</p>
                  <div className="border-b border-dashed border-slate-400 w-3/4 mx-auto"></div>
                  <p className="text-[10px] text-slate-500">Data: ____ / ____ / ________</p>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL AUDIT & EDITEAZĂ REGISTRU CONTOR (KM/mTH) */}
      {odometerModalVehicul && (
        <VehicleOdometerModal
          isOpen={!!odometerModalVehicul}
          onClose={() => setOdometerModalVehicul(null)}
          vehiculId={odometerModalVehicul.id}
          vehiculInfo={{
            numarIntern: odometerModalVehicul.numarIntern,
            numarInmatriculare: odometerModalVehicul.numarInmatriculare,
            categorieEnum: odometerModalVehicul.categorieEnum,
            tipMasurare: odometerModalVehicul.tipMasurare,
            valoareContorCurent: odometerModalVehicul.valoareContorCurent,
            areContorDualMth: odometerModalVehicul.areContorDualMth,
            oreFunctionareCurent: odometerModalVehicul.oreFunctionareCurent,
          }}
          onUpdateSuccess={() => {
            fetchVehicule();
            if (selectedId) fetchFisa(selectedId);
          }}
        />
      )}

      {/* MODAL ÎNREGISTRARE RAPIDĂ CONTOARE (BATCH & GPS) */}
      {showContorModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white p-6 rounded-2xl w-full max-w-4xl max-h-[92vh] overflow-y-auto space-y-4 shadow-2xl border border-morning-200 my-8">
            <div className="flex items-center justify-between border-b border-morning-200 pb-3">
              <div className="flex items-center space-x-2 text-sapphire-900 font-extrabold text-base">
                <Clock className="w-5 h-5 text-terracotta-500" />
                <span>Înregistrare Rapidă Contoare Flotă (KM / mTH)</span>
              </div>
              <button onClick={() => setShowContorModal(false)} className="text-sage-400 hover:text-sapphire-900 font-bold">
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* TAB-URI MODAL CONTOR */}
            <div className="flex items-center space-x-2 border-b border-morning-200 pb-2">
              <button
                type="button"
                onClick={() => setTabContorModal('batch')}
                className={`px-4 py-2 rounded-xl text-xs font-bold transition ${
                  tabContorModal === 'batch' ? 'bg-sapphire-500 text-white shadow-xs' : 'bg-morning-100 text-slate-700 hover:bg-morning-200'
                }`}
              >
                 Actualizare în Lot (Tabel Flotă)
              </button>

              <button
                type="button"
                onClick={() => setTabContorModal('gps')}
                className={`px-4 py-2 rounded-xl text-xs font-bold transition ${
                  tabContorModal === 'gps' ? 'bg-sapphire-500 text-white shadow-xs' : 'bg-morning-100 text-slate-700 hover:bg-morning-200'
                }`}
              >
                 Import Telematică GPS / CSV
              </button>

              <button
                type="button"
                onClick={() => setTabContorModal('istoric')}
                className={`px-4 py-2 rounded-xl text-xs font-bold transition ${
                  tabContorModal === 'istoric' ? 'bg-sapphire-500 text-white shadow-xs' : 'bg-morning-100 text-slate-700 hover:bg-morning-200'
                }`}
              >
                 Istoric & Audit Înregistrări ({istoricContoare.length})
              </button>
            </div>

            {/* TAB 1: BATCH EDIT */}
            {tabContorModal === 'batch' && (
              <div className="space-y-4 text-xs">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 p-3 bg-morning-50 rounded-xl border border-morning-200">
                  <div>
                    <label className="text-sage-700 block mb-1 font-bold">Data Înregistrării: *</label>
                    <input
                      type="date"
                      value={dataOperareContor}
                      onChange={(e) => setDataOperareContor(e.target.value)}
                      className="w-full bg-white border border-morning-300 rounded-xl p-2 font-bold text-sapphire-900"
                    />
                  </div>
                  <div>
                    <label className="text-sage-700 block mb-1 font-bold">Operator / Șofer: *</label>
                    <input
                      type="text"
                      value={operatorContor}
                      onChange={(e) => setOperatorContor(e.target.value)}
                      className="w-full bg-white border border-morning-300 rounded-xl p-2 font-bold text-sapphire-900"
                    />
                  </div>
                  <div>
                    <label className="text-sage-700 block mb-1 font-bold">Observații Generale:</label>
                    <input
                      type="text"
                      placeholder="ex: Verificare săptămânală flotă"
                      value={observatiiContor}
                      onChange={(e) => setObservatiiContor(e.target.value)}
                      className="w-full bg-white border border-morning-300 rounded-xl p-2 font-medium text-sapphire-900"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <div className="relative w-64">
                      <Search className="w-4 h-4 text-sage-400 absolute left-3 top-2.5" />
                      <input
                        type="text"
                        value={searchContorModal}
                        onChange={(e) => setSearchContorModal(e.target.value)}
                        placeholder="Filtrează utilaj..."
                        className="w-full bg-morning-100 border border-morning-200 rounded-xl pl-9 pr-3 py-1.5 text-xs text-sapphire-900 font-bold"
                      />
                    </div>
                    <div className="inline-flex rounded-xl border border-morning-200 bg-morning-100 p-0.5 text-[11px] font-bold">
                      <button
                        type="button"
                        onClick={() => setBatchTipContor('MTH')}
                        className={`px-3 py-1.5 rounded-lg transition ${batchTipContor === 'MTH' ? 'bg-amber-500 text-white shadow-xs' : 'text-sage-700 hover:text-sapphire-900'}`}
                      >
                        Ore (mTH) — Cap Tractor &amp; Utilaje
                      </button>
                      <button
                        type="button"
                        onClick={() => setBatchTipContor('KM')}
                        className={`px-3 py-1.5 rounded-lg transition ${batchTipContor === 'KM' ? 'bg-blue-600 text-white shadow-xs' : 'text-sage-700 hover:text-sapphire-900'}`}
                      >
                        Kilometri (KM)
                      </button>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={handleSaveContoareBatch}
                    className="px-5 py-2.5 bg-terracotta-500 hover:bg-terracotta-600 text-white font-bold rounded-xl shadow-md transition flex items-center space-x-1.5"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Salvează Toate Contoarele Modificate (Batch)</span>
                  </button>
                </div>

                <div className="overflow-x-auto border border-morning-200 rounded-xl max-h-[50vh]">
                  <table className="w-full text-left text-xs text-slate-700">
                    <thead className="bg-morning-100 text-sage-700 uppercase text-[10px] font-bold sticky top-0">
                      <tr>
                        <th className="p-2.5">Cod Utilaj</th>
                        <th className="p-2.5">Înmatriculare & Marcă</th>
                        <th className="p-2.5 font-mono">Contor Înregistrat Curent</th>
                        <th className="p-2.5 font-mono">Nou Contor ({batchTipContor === 'MTH' ? 'mTH' : 'KM'})</th>
                        <th className="p-2.5 text-right">Salvare Rapidă</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-morning-200">
                      {vehicule
                        .filter((v) => {
                          const isVehMth = (v.tipMasurare || '').toUpperCase().includes('MTH');
                          const isDual = Boolean(v.areContorDualMth) || v.categorieEnum === 'CAP_TRACTOR';
                          if (batchTipContor === 'MTH' && !isVehMth && !isDual) return false;
                          if (batchTipContor === 'KM' && isVehMth) return false;
                          return !searchContorModal || v.numarIntern.toLowerCase().includes(searchContorModal.toLowerCase()) || v.numarInmatriculare.toLowerCase().includes(searchContorModal.toLowerCase());
                        })
                        .map((v) => {
                          const isMthMode = batchTipContor === 'MTH';
                          const isVehMth = (v.tipMasurare || '').toUpperCase().includes('MTH');
                          const currVal = isMthMode
                            ? (isVehMth ? Number(v.valoareContorCurent || 0) : Number(v.oreFunctionareCurent || 0))
                            : Number(v.valoareContorCurent || 0);
                          const val = isMthMode
                            ? (contoareMthEditMap[v.id] !== undefined ? contoareMthEditMap[v.id] : currVal)
                            : (contoareEditMap[v.id] !== undefined ? contoareEditMap[v.id] : currVal);
                          const hasChanged = val > currVal;
                          const unitLbl = isMthMode ? 'mTH' : 'KM';
                          return (
                            <tr key={v.id} className={`hover:bg-morning-50 transition ${hasChanged ? 'bg-amber-50/60' : ''}`}>
                              <td className="p-2.5 font-extrabold text-sapphire-900">
                                {v.numarIntern}
                                <span className="block text-[10px] font-medium text-sage-500">{v.categorieEnum}</span>
                              </td>
                              <td className="p-2.5 text-slate-700 font-medium">
                                {v.numarInmatriculare} <span className="text-sage-500 text-[10px]">({v.marca})</span>
                              </td>
                              <td className="p-2.5 font-mono font-bold text-slate-600">
                                {currVal.toLocaleString('ro-RO')} {unitLbl}
                                {isMthMode && !isVehMth && (
                                  <span className="block text-[10px] text-blue-600 font-normal">
                                    KM pompă: {Number(v.valoareContorCurent || 0).toLocaleString('ro-RO')} KM
                                  </span>
                                )}
                              </td>
                              <td className="p-2.5">
                                <div className="flex items-center space-x-2">
                                  <input
                                    type="number"
                                    min={currVal}
                                    step={isMthMode ? '0.5' : '1'}
                                    value={val}
                                    onChange={(e) => {
                                      const num = Number(e.target.value);
                                      if (isMthMode) {
                                        setContoareMthEditMap((prev) => ({ ...prev, [v.id]: num }));
                                      } else {
                                        setContoareEditMap((prev) => ({ ...prev, [v.id]: num }));
                                      }
                                    }}
                                    className={`w-36 border rounded-lg p-1.5 font-mono font-extrabold text-xs text-sapphire-900 ${
                                      hasChanged ? 'bg-amber-100 border-amber-400' : 'bg-white border-morning-300'
                                    }`}
                                  />
                                  <span className="font-mono text-sage-600 text-[10px] font-bold">{unitLbl}</span>
                                </div>
                              </td>
                              <td className="p-2.5 text-right">
                                <button
                                  type="button"
                                  onClick={() => handleSaveContorSingle(v.id)}
                                  disabled={!hasChanged}
                                  className={`px-3 py-1 rounded-lg text-xs font-bold transition ${
                                    hasChanged 
                                      ? 'bg-sapphire-500 hover:bg-sapphire-600 text-white shadow-xs' 
                                      : 'bg-morning-200 text-sage-400 cursor-not-allowed'
                                  }`}
                                >
                                  Salvează
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* TAB 2: GPS IMPORT */}
            {tabContorModal === 'gps' && (
              <div className="space-y-4 text-xs">
                <div className="p-3 bg-morning-100 rounded-xl border border-morning-200 text-sage-700 space-y-1">
                  <p className="font-bold text-sapphire-900">Instrucțiuni Import Date Telematică GPS:</p>
                  <p>Introduceți liniile în formatul: <code>NUMAR_INTERN;VALOARE_CONTOR;DATA</code> (sau separate prin virgulă/tab).</p>
                  <p className="text-[10px] font-mono text-sage-600">Exemplu:<br/>UTIL-01;3520;2026-08-27<br/>CAM-03;182450;2026-08-27</p>
                </div>

                <textarea
                  rows={8}
                  value={gpsRawText}
                  onChange={(e) => setGpsRawText(e.target.value)}
                  placeholder="Lipiți datele GPS sau conținutul CSV aici..."
                  className="w-full bg-morning-50 border border-morning-300 rounded-xl p-3 font-mono text-xs text-sapphire-900 focus:bg-white transition"
                />

                <div className="flex justify-end space-x-2">
                  <button
                    type="button"
                    onClick={handleImportGpsText}
                    className="px-5 py-2.5 bg-sapphire-500 hover:bg-sapphire-600 text-white font-bold rounded-xl shadow-md transition flex items-center space-x-1.5"
                  >
                    <span>Importă & Actualizează Flota</span>
                  </button>
                </div>
              </div>
            )}

            {/* TAB 3: ISTORIC AUDIT */}
            {tabContorModal === 'istoric' && (
              <div className="space-y-4 text-xs">
                <div className="overflow-x-auto border border-morning-200 rounded-xl max-h-[55vh]">
                  <table className="w-full text-left text-xs text-slate-700">
                    <thead className="bg-morning-100 text-sage-700 uppercase text-[10px] font-bold sticky top-0">
                      <tr>
                        <th className="p-2.5">Data Înregistrare</th>
                        <th className="p-2.5">Cod Utilaj</th>
                        <th className="p-2.5 font-mono">Valoare Înregistrată</th>
                        <th className="p-2.5">Sursă</th>
                        <th className="p-2.5">Operator</th>
                        <th className="p-2.5">Observații</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-morning-200">
                      {istoricContoare.map((h: any) => (
                        <tr key={h.id} className="hover:bg-morning-50 transition">
                          <td className="p-2.5 font-mono text-sage-700">{new Date(h.dataInregistrare).toLocaleString('ro-RO')}</td>
                          <td className="p-2.5 font-extrabold text-sapphire-900">{h.vehicul?.numarIntern || '-'}</td>
                          <td className="p-2.5 font-mono font-extrabold text-sapphire-700">{h.valoareContor} {h.vehicul?.tipMasurare || 'KM'}</td>
                          <td className="p-2.5">
                            <span className="px-2 py-0.5 rounded bg-morning-200 font-bold text-[10px] text-slate-700">{h.sursa}</span>
                          </td>
                          <td className="p-2.5 font-medium text-slate-800">{h.operator || '-'}</td>
                          <td className="p-2.5 text-sage-600">{h.observatii || '-'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* MODAL EDITARE VEHICUL */}
      {showEditModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white p-6 rounded-2xl w-full max-w-2xl max-h-[92vh] overflow-y-auto space-y-4 shadow-2xl border border-morning-200 my-8">
            <div className="flex items-center justify-between border-b border-morning-200 pb-3">
              <div className="flex items-center space-x-2 text-sapphire-900 font-extrabold text-base">
                <Edit3 className="w-5 h-5 text-sapphire-500" />
                <span>Editează Date Vehicul ({numarIntern})</span>
              </div>
              <button onClick={() => setShowEditModal(false)} className="text-sage-400 hover:text-sapphire-900 font-bold">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleUpdateVehicul} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="text-sage-700 block mb-1 font-bold">Număr Intern / Cod Flotă: *</label>
                  <input
                    type="text"
                    required
                    value={numarIntern}
                    onChange={(e) => setNumarIntern(e.target.value)}
                    className="w-full bg-morning-100 border border-morning-300 rounded-xl p-2.5 font-bold text-sapphire-900"
                  />
                </div>

                <div>
                  <label className="text-sage-700 block mb-1 font-bold">Număr Înmatriculare: *</label>
                  <input
                    type="text"
                    required
                    value={numarInmatriculare}
                    onChange={(e) => setNumarInmatriculare(e.target.value)}
                    className="w-full bg-morning-100 border border-morning-300 rounded-xl p-2.5 font-bold font-mono text-sapphire-900"
                  />
                </div>

                <div>
                  <label className="text-sage-700 block mb-1 font-bold">Categorie Vehicul: *</label>
                  <FilterableSelect
                    value={categorieEnum}
                    onChange={(e) => setCategorieEnum(e.target.value)}
                    searchPlaceholder="Caută categorie vehicul..."
                    className="w-full bg-morning-100 border border-morning-300 rounded-xl p-2.5 font-bold text-sapphire-900"
                  >
                    <option value="CAP_TRACTOR">Cap Tractor</option>
                    <option value="SEMIREMORCA">Semiremorcă</option>
                    <option value="CAMION_8X4">Camion 8x4</option>
                    <option value="VOLE_KOMATSU">Vole Komatsu</option>
                    <option value="VOLE_LIEBHERR">Vole Liebherr</option>
                    <option value="EXC_KOMATSU">Excavator Komatsu</option>
                    <option value="EXC_LIEBHERR">Excavator Liebherr</option>
                    <option value="BULLDOZER">Bulldozer</option>
                    <option value="BOBCAT">Bobcat</option>
                    <option value="CONCASOR">Concasor</option>
                    <option value="AUTOTURISM">Autoturism</option>
                    <option value="AUTOUTILITARA">Autoutilitară</option>
                    <option value="NEDEFINIT">Nedefinit</option>
                  </FilterableSelect>
                </div>

                <div>
                  <label className="text-sage-700 block mb-1 font-bold">Marcă: *</label>
                  <input
                    type="text"
                    required
                    value={marca}
                    onChange={(e) => setMarca(e.target.value)}
                    className="w-full bg-morning-100 border border-morning-300 rounded-xl p-2.5 font-bold text-sapphire-900"
                  />
                </div>

                <div>
                  <label className="text-sage-700 block mb-1 font-bold">Model: *</label>
                  <input
                    type="text"
                    required
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                    className="w-full bg-morning-100 border border-morning-300 rounded-xl p-2.5 font-bold text-sapphire-900"
                  />
                </div>

                <div>
                  <label className="text-sage-700 block mb-1 font-bold">An Fabricație:</label>
                  <input
                    type="number"
                    value={anFabricatie}
                    onChange={(e) => setAnFabricatie(Number(e.target.value))}
                    className="w-full bg-morning-100 border border-morning-300 rounded-xl p-2.5 font-bold text-sapphire-900"
                  />
                </div>

                <div>
                  <label className="text-sage-700 block mb-1 font-bold">Serie Șasiu / VIN:</label>
                  <input
                    type="text"
                    value={serieSasiu}
                    onChange={(e) => setSerieSasiu(e.target.value)}
                    placeholder="VIN..."
                    className="w-full bg-morning-100 border border-morning-300 rounded-xl p-2.5 font-mono text-sapphire-900"
                  />
                </div>

                <div>
                  <label className="text-sage-700 block mb-1 font-bold">Tip Măsurare Contor: *</label>
                  <select
                    value={tipMasurare}
                    onChange={(e) => setTipMasurare(e.target.value)}
                    className="w-full bg-morning-100 border border-morning-300 rounded-xl p-2.5 font-bold text-sapphire-900"
                  >
                    <option value="KM">KM (Kilometri)</option>
                    <option value="mTH">mTH / ORE (Ore Funcționare)</option>
                  </select>
                </div>

                <div>
                  <label className="text-sage-700 block mb-1 font-bold">Contor Inițial:</label>
                  <input
                    type="number"
                    value={valoareContorInitial}
                    onChange={(e) => setValoareContorInitial(Number(e.target.value))}
                    className="w-full bg-morning-100 border border-morning-300 rounded-xl p-2.5 font-mono font-bold text-sapphire-900"
                  />
                </div>

                <div>
                  <label className="text-sage-700 block mb-1 font-bold">Contor Curent:</label>
                  <input
                    type="number"
                    value={valoareContorCurent}
                    onChange={(e) => setValoareContorCurent(Number(e.target.value))}
                    className="w-full bg-morning-100 border border-morning-300 rounded-xl p-2.5 font-mono font-bold text-sapphire-900"
                  />
                </div>
              </div>

              <div className="flex justify-end space-x-3 pt-3 border-t border-morning-200">
                <button
                  type="button"
                  onClick={() => setShowEditModal(false)}
                  className="px-4 py-2 bg-morning-200 text-slate-700 font-bold rounded-xl"
                >
                  Anulează
                </button>
                <button
                  type="submit"
                  className="px-5 py-2.5 bg-sapphire-500 hover:bg-sapphire-600 text-white font-bold rounded-xl shadow-md transition"
                >
                   Salvează Modificările
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL ADĂUGARE VEHICUL NOU */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white p-6 rounded-2xl w-full max-w-2xl max-h-[92vh] overflow-y-auto space-y-4 shadow-2xl border border-morning-200 my-8">
            <div className="flex items-center justify-between border-b border-morning-200 pb-3">
              <div className="flex items-center space-x-2 text-sapphire-900 font-extrabold text-base">
                <Plus className="w-5 h-5 text-sapphire-500" />
                <span>Adaugă Vehicul / Utilaj Nou în Flotă</span>
              </div>
              <button onClick={() => setShowAddModal(false)} className="text-sage-400 hover:text-sapphire-900 font-bold">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleAddVehicul} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="text-sage-700 block mb-1 font-bold">Număr Intern / Cod Flotă: *</label>
                  <input
                    type="text"
                    required
                    placeholder="ex: CAM-04, UTIL-02"
                    value={numarIntern}
                    onChange={(e) => setNumarIntern(e.target.value)}
                    className="w-full bg-morning-100 border border-morning-300 rounded-xl p-2.5 font-bold text-sapphire-900"
                  />
                </div>

                <div>
                  <label className="text-sage-700 block mb-1 font-bold">Număr Înmatriculare: *</label>
                  <input
                    type="text"
                    required
                    placeholder="ex: B-101-VLV"
                    value={numarInmatriculare}
                    onChange={(e) => setNumarInmatriculare(e.target.value)}
                    className="w-full bg-morning-100 border border-morning-300 rounded-xl p-2.5 font-bold font-mono text-sapphire-900"
                  />
                </div>

                <div>
                  <label className="text-sage-700 block mb-1 font-bold">Categorie Vehicul: *</label>
                  <FilterableSelect
                    value={categorieEnum}
                    onChange={(e) => setCategorieEnum(e.target.value)}
                    searchPlaceholder="Caută categorie vehicul..."
                    className="w-full bg-morning-100 border border-morning-300 rounded-xl p-2.5 font-bold text-sapphire-900"
                  >
                    <option value="CAP_TRACTOR">Cap Tractor</option>
                    <option value="SEMIREMORCA">Semiremorcă</option>
                    <option value="CAMION_8X4">Camion 8x4</option>
                    <option value="VOLE_KOMATSU">Vole Komatsu</option>
                    <option value="VOLE_LIEBHERR">Vole Liebherr</option>
                    <option value="EXC_KOMATSU">Excavator Komatsu</option>
                    <option value="EXC_LIEBHERR">Excavator Liebherr</option>
                    <option value="BULLDOZER">Bulldozer</option>
                    <option value="BOBCAT">Bobcat</option>
                    <option value="CONCASOR">Concasor</option>
                    <option value="AUTOTURISM">Autoturism</option>
                    <option value="AUTOUTILITARA">Autoutilitară</option>
                    <option value="NEDEFINIT">Nedefinit</option>
                  </FilterableSelect>
                </div>

                <div>
                  <label className="text-sage-700 block mb-1 font-bold">Marcă: *</label>
                  <input
                    type="text"
                    required
                    placeholder="ex: Volvo, MAN, CAT"
                    value={marca}
                    onChange={(e) => setMarca(e.target.value)}
                    className="w-full bg-morning-100 border border-morning-300 rounded-xl p-2.5 font-bold text-sapphire-900"
                  />
                </div>

                <div>
                  <label className="text-sage-700 block mb-1 font-bold">Model: *</label>
                  <input
                    type="text"
                    required
                    placeholder="ex: FH 500, A40G"
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                    className="w-full bg-morning-100 border border-morning-300 rounded-xl p-2.5 font-bold text-sapphire-900"
                  />
                </div>

                <div>
                  <label className="text-sage-700 block mb-1 font-bold">An Fabricație:</label>
                  <input
                    type="number"
                    value={anFabricatie}
                    onChange={(e) => setAnFabricatie(Number(e.target.value))}
                    className="w-full bg-morning-100 border border-morning-300 rounded-xl p-2.5 font-bold text-sapphire-900"
                  />
                </div>

                <div>
                  <label className="text-sage-700 block mb-1 font-bold">Serie Șasiu / VIN:</label>
                  <input
                    type="text"
                    value={serieSasiu}
                    onChange={(e) => setSerieSasiu(e.target.value)}
                    placeholder="VIN..."
                    className="w-full bg-morning-100 border border-morning-300 rounded-xl p-2.5 font-mono text-sapphire-900"
                  />
                </div>

                <div>
                  <label className="text-sage-700 block mb-1 font-bold">Tip Măsurare Contor: *</label>
                  <select
                    value={tipMasurare}
                    onChange={(e) => setTipMasurare(e.target.value)}
                    className="w-full bg-morning-100 border border-morning-300 rounded-xl p-2.5 font-bold text-sapphire-900"
                  >
                    <option value="KM">KM (Kilometri)</option>
                    <option value="mTH">mTH / ORE (Ore Funcționare)</option>
                  </select>
                </div>

                <div>
                  <label className="text-sage-700 block mb-1 font-bold">Contor Inițial:</label>
                  <input
                    type="number"
                    value={valoareContorInitial}
                    onChange={(e) => setValoareContorInitial(Number(e.target.value))}
                    className="w-full bg-morning-100 border border-morning-300 rounded-xl p-2.5 font-mono font-bold text-sapphire-900"
                  />
                </div>

                <div>
                  <label className="text-sage-700 block mb-1 font-bold">Contor Curent:</label>
                  <input
                    type="number"
                    value={valoareContorCurent}
                    onChange={(e) => setValoareContorCurent(Number(e.target.value))}
                    className="w-full bg-morning-100 border border-morning-300 rounded-xl p-2.5 font-mono font-bold text-sapphire-900"
                  />
                </div>
              </div>

              <div className="flex justify-end space-x-3 pt-3 border-t border-morning-200">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-4 py-2 bg-morning-200 text-slate-700 font-bold rounded-xl"
                >
                  Anulează
                </button>
                <button
                  type="submit"
                  className="px-5 py-2.5 bg-sapphire-500 hover:bg-sapphire-600 text-white font-bold rounded-xl shadow-md transition"
                >
                  + Adaugă Vehicul
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

