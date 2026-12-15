"use client";

import React, { useState, useRef } from 'react';
import {
  UploadCloud, Download, CheckCircle2, AlertTriangle, Gauge, Trash2,
  ArrowRightLeft, Loader2, FileSpreadsheet, RotateCcw, X, Lock, ArrowLeft,
} from 'lucide-react';
import { CombustibilGestiune, combustibilFetch, fmtDateTimeRo, fmtNum } from './types';
import { useAuth } from '@/lib/AuthContext';

interface Props {
  gestiune: CombustibilGestiune | null;
  lunaKey?: string;
  periodLabel?: string;
  isReadOnly?: boolean;
  onGoToActiveMonth?: () => void;
  onImportDone: () => void;
}

interface PendingRestoreBackup {
  filename: string;
  exportedAt?: string;
  sourceGestiuneName?: string;
  backup: any;
  counts: {
    companii: number;
    categorii: number;
    vehicule: number;
    operatiuniStoc: number;
    tranzactii: number;
    setari: number;
  };
}

export default function CombustibilImportTab({
  gestiune,
  lunaKey,
  periodLabel,
  isReadOnly = false,
  onGoToActiveMonth,
  onImportDone,
}: Props) {
  const { isCombustibilOnly } = useAuth();
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [syncFleetKm, setSyncFleetKm] = useState<boolean>(!isCombustibilOnly);
  const [uploading, setUploading] = useState(false);
  const [result, setResult] = useState<any>(null);
  const [selectedDupIds, setSelectedDupIds] = useState<Set<number>>(new Set());
  const [busyDup, setBusyDup] = useState(false);

  // Restore JSON Backup state
  const restoreInputRef = useRef<HTMLInputElement | null>(null);
  const [pendingRestore, setPendingRestore] = useState<PendingRestoreBackup | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [restoreSuccessMsg, setRestoreSuccessMsg] = useState<string | null>(null);

  if (!gestiune) return null;

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFile || isReadOnly) return;
    setUploading(true);
    try {
      // Decode Latin-1 / ISO-8859-1 cleanly (exact match with Seler pump exports)
      const buf = await selectedFile.arrayBuffer();
      let text = '';
      try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
      } catch {
        text = new TextDecoder('iso-8859-1').decode(buf);
      }

      const res = await combustibilFetch('/import-csv', {
        method: 'POST',
        body: JSON.stringify({
          gestiuneId: gestiune.id,
          csvText: text,
          syncFleetKm: isCombustibilOnly ? false : syncFleetKm,
          lunaKey,
        }),
      });
      setResult(res);
      setSelectedDupIds(new Set());
      onImportDone();
    } catch (err: any) {
      alert(err?.message || 'Eroare la procesarea CSV.');
    } finally {
      setUploading(false);
    }
  };

  const handleAcceptDup = async (dup: any) => {
    if (!dup.companyId) {
      alert('Nu există firmă determinată automat pentru acest duplicat.');
      return;
    }
    setBusyDup(true);
    try {
      await combustibilFetch(`/stoc/tranzactii/${dup.existingId}`, {
        method: 'PUT',
        body: JSON.stringify({ companieId: dup.companyId }),
      });
      setResult((prev: any) =>
        prev ? { ...prev, duplicates: prev.duplicates.filter((d: any) => d.existingId !== dup.existingId) } : prev,
      );
      onImportDone();
    } catch (err: any) {
      alert(err?.message || 'Eroare la acceptare.');
    } finally {
      setBusyDup(false);
    }
  };

  const handleDeleteDup = async (existingId: number) => {
    if (!confirm('Sigur doriți să ștergeți tranzacția existentă din baza de date?')) return;
    setBusyDup(true);
    try {
      await combustibilFetch(`/stoc/tranzactii/${existingId}`, { method: 'DELETE' });
      setResult((prev: any) =>
        prev ? { ...prev, duplicates: prev.duplicates.filter((d: any) => d.existingId !== existingId) } : prev,
      );
      onImportDone();
    } catch (err: any) {
      alert(err?.message || 'Eroare la ștergere.');
    } finally {
      setBusyDup(false);
    }
  };

  const handleBulkDeleteDups = async () => {
    const ids = Array.from(selectedDupIds);
    if (ids.length === 0) return;
    if (!confirm(`Ștergeți ${ids.length} înregistrări existente selectate?`)) return;
    setBusyDup(true);
    try {
      await combustibilFetch('/stoc/bulk-delete', {
        method: 'POST',
        body: JSON.stringify({
          gestiuneId: gestiune.id,
          items: ids.map((id) => ({ kind: 'trans', id })),
        }),
      });
      setResult((prev: any) =>
        prev ? { ...prev, duplicates: prev.duplicates.filter((d: any) => !selectedDupIds.has(d.existingId)) } : prev,
      );
      setSelectedDupIds(new Set());
      onImportDone();
    } catch (err: any) {
      alert(err?.message || 'Eroare la ștergere.');
    } finally {
      setBusyDup(false);
    }
  };

  const handleExportBackup = async (scope: 'all' | 'month' = 'all') => {
    try {
      const qs = scope === 'month' && lunaKey ? `&luna=${encodeURIComponent(lunaKey)}` : '&luna=all';
      const json = await combustibilFetch(`/backup/export?gestiuneId=${gestiune.id}${qs}`);
      const blob = new Blob([JSON.stringify(json, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const suffix = scope === 'month' && lunaKey ? lunaKey : `Complet_${new Date().toISOString().slice(0, 10)}`;
      a.download = `FuelManager_${gestiune.nume}_Backup_${suffix}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    } catch (err: any) {
      alert(err?.message || 'Eroare la export backup.');
    }
  };

  const handleSelectRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (
        !parsed ||
        typeof parsed !== 'object' ||
        !Array.isArray(parsed.companii) ||
        !Array.isArray(parsed.categorii) ||
        !Array.isArray(parsed.vehicule) ||
        !Array.isArray(parsed.operatiuniStoc) ||
        !Array.isArray(parsed.tranzactii)
      ) {
        alert(
          'Fișierul selectat nu este un backup valid FleetCMD Combustibil (.json). Verificați că ați ales fișierul descărcat prin „Descarcă Backup JSON”.',
        );
        return;
      }
      setRestoreSuccessMsg(null);
      setPendingRestore({
        filename: file.name,
        exportedAt: parsed.exportedAt,
        sourceGestiuneName: parsed.gestiune?.nume,
        backup: parsed,
        counts: {
          companii: parsed.companii.length,
          categorii: parsed.categorii.length,
          vehicule: parsed.vehicule.length,
          operatiuniStoc: parsed.operatiuniStoc.length,
          tranzactii: parsed.tranzactii.length,
          setari: Array.isArray(parsed.setari) ? parsed.setari.length : 0,
        },
      });
    } catch {
      alert('Fișierul JSON nu a putut fi citit (format JSON invalid).');
    }
  };

  const handleConfirmRestore = async () => {
    if (!pendingRestore) return;
    setRestoring(true);
    try {
      const res = await combustibilFetch('/backup/restore', {
        method: 'POST',
        body: JSON.stringify({
          gestiuneId: gestiune.id,
          backup: pendingRestore.backup,
        }),
      });
      setPendingRestore(null);
      setRestoreSuccessMsg(res?.mesaj || `Backup restaurat cu succes în gestiunea ${gestiune.nume}.`);
      onImportDone();
    } catch (err: any) {
      alert(err?.message || 'Eroare la restaurarea backup-ului.');
    } finally {
      setRestoring(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Card 1: CSV Import (Seler) */}
        <div className="lg:col-span-7 bg-white rounded-2xl border border-morning-200 shadow-xs overflow-hidden">
          <div className="px-5 py-3.5 bg-sapphire-600 text-white flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <FileSpreadsheet className="w-4 h-4" />
              <h4 className="font-black text-sm">
                Importare CSV Pompă (Seler) — {gestiune.nume}
                {periodLabel ? ` • ${periodLabel}` : ''}
              </h4>
            </div>
            {isReadOnly && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/20 text-[10px] font-black">
                <Lock className="w-3 h-3" />
                BLOCAT
              </span>
            )}
          </div>
          {isReadOnly ? (
            <div className="p-6 text-center space-y-4">
              <div className="w-12 h-12 mx-auto rounded-2xl bg-amber-100 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-700 text-amber-700 dark:text-amber-300 flex items-center justify-center">
                <Lock className="w-6 h-6" />
              </div>
              <div className="space-y-1 max-w-md mx-auto">
                <h5 className="text-sm font-black text-sapphire-900 dark:text-white">
                  Importul CSV este blocat pentru lunile închise
                </h5>
                <p className="text-xs text-sage-600 dark:text-slate-400">
                  Vizualizați arhiva istorică <strong>{periodLabel || lunaKey}</strong> (doar citire). Pentru a importa alimentări noi de la pompa Seler, comutați în luna activă.
                </p>
              </div>
              {onGoToActiveMonth && (
                <button
                  type="button"
                  onClick={onGoToActiveMonth}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-sapphire-600 hover:bg-sapphire-700 text-white text-xs font-extrabold shadow-sm cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Mergi la luna activă</span>
                </button>
              )}
            </div>
          ) : (
            <form onSubmit={handleUpload} className="p-5 space-y-4 text-xs">
              <p className="text-sage-700 font-medium">
                Încărcați fișierul CSV exportat din sistemul <strong>SelfService / Seler</strong>. Sistemul detectează automat separatorul, corectează formatarea cantităților ≥ 1.000 L, atribuie compania vehiculului și importă strict alimentările din <strong>{periodLabel || lunaKey}</strong>.
              </p>

            <label className="block p-6 rounded-2xl border-2 border-dashed border-sapphire-300 bg-sapphire-50/50 hover:bg-sapphire-50 transition text-center cursor-pointer">
              <UploadCloud className="w-8 h-8 mx-auto text-sapphire-600 mb-2" />
              <div className="font-black text-sapphire-900">
                {selectedFile ? selectedFile.name : 'Selectați fișierul CSV Seler (.csv)'}
              </div>
              <div className="text-[11px] text-sage-600 mt-1">
                {selectedFile ? `${(selectedFile.size / 1024).toFixed(1)} KB` : 'Click pentru a alege fișierul'}
              </div>
              <input
                type="file"
                accept=".csv,text/csv"
                required
                onChange={(e) => setSelectedFile(e.target.files?.[0] || null)}
                className="hidden"
              />
            </label>

            {/* FleetCMD KM Sync Toggle (hidden for COMBUSTIBIL-only accounts) */}
            {!isCombustibilOnly && (
              <label className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={syncFleetKm}
                  onChange={(e) => setSyncFleetKm(e.target.checked)}
                  className="w-4 h-4 mt-0.5 accent-emerald-600"
                />
                <div>
                  <div className="font-extrabold text-emerald-900 dark:text-emerald-200 flex items-center gap-1.5">
                    <Gauge className="w-3.5 h-3.5" />
                    <span>Actualizează automat și kilometrajul (KM) vehiculelor din FleetCMD</span>
                  </div>
                  <div className="text-[11px] text-emerald-800/80 dark:text-emerald-300/80 mt-0.5">
                    Extrage odometrul din același CSV Seler, aplică protecția rollover 1.000.000 KM și actualizează contorul vehiculelor KM + semiremorcile cuplate.
                  </div>
                </div>
              </label>
            )}

              <button
                type="submit"
                disabled={!selectedFile || uploading}
                className="w-full py-2.5 rounded-xl bg-sapphire-600 hover:bg-sapphire-700 disabled:opacity-50 text-white font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                {uploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <UploadCloud className="w-4 h-4" />}
                <span>{uploading ? 'Se procesează fișierul...' : 'Upload & Procesare CSV'}</span>
              </button>
            </form>
          )}
        </div>

        {/* Card 2: Backup Profil */}
        <div className="lg:col-span-5 bg-white rounded-2xl border border-morning-200 shadow-xs overflow-hidden flex flex-col">
          <div className="px-5 py-3.5 bg-amber-500 text-white flex items-center gap-2">
            <Download className="w-4 h-4" />
            <h4 className="font-black text-sm">Backup Date Gestiune ({gestiune.nume})</h4>
          </div>
          <div className="p-5 flex-1 flex flex-col justify-between space-y-4 text-xs">
            <div className="space-y-2 text-sage-700">
              <p>
                Toate datele de combustibil sunt stocate centralizat în baza de date <strong>PostgreSQL Cloud</strong> a FleetCMD și intră automat în backup-ul zilnic al sistemului.
              </p>
              <p>
                Puteți descărca oricând o copie completă în format JSON pentru gestiunea activă (companii, vehicule, categorii, intrări stoc, alimentări și setări analiză).
              </p>
            </div>
            <div className="space-y-2.5">
              <button
                type="button"
                onClick={() => handleExportBackup('all')}
                className="w-full py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-amber-600 dark:hover:bg-amber-500 text-white font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <Download className="w-4 h-4" />
                <span>Descarcă Backup Complet ({gestiune.nume})</span>
              </button>

              {lunaKey && (
                <button
                  type="button"
                  onClick={() => handleExportBackup('month')}
                  className="w-full py-2 rounded-xl bg-morning-100 hover:bg-morning-200 border border-morning-300 text-sapphire-900 font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Descarcă JSON doar {periodLabel || lunaKey}</span>
                </button>
              )}

              <div className="pt-2.5 border-t border-morning-200 space-y-2">
                <input
                  ref={restoreInputRef}
                  type="file"
                  accept=".json,application/json"
                  onChange={handleSelectRestoreFile}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => restoreInputRef.current?.click()}
                  disabled={restoring || isReadOnly}
                  className="w-full py-2.5 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-900 font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer transition disabled:opacity-45 disabled:cursor-not-allowed"
                >
                  <RotateCcw className="w-4 h-4" />
                  <span>Restaurează din Backup JSON ({gestiune.nume})</span>
                </button>
                <p className="text-[11px] text-sage-600 leading-snug">
                  Alegeți un fișier <span className="font-mono">.json</span> descărcat anterior; înainte de înlocuirea datelor veți vedea un rezumat complet cu numărul de înregistrări.
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Restore Success Banner */}
      {restoreSuccessMsg && (
        <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-300 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs font-extrabold text-emerald-900">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
            <span>{restoreSuccessMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setRestoreSuccessMsg(null)}
            className="p-1 rounded-lg hover:bg-emerald-100 text-emerald-700 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Restore Confirmation Modal */}
      {pendingRestore && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => !restoring && setPendingRestore(null)}
        >
          <div
            className="bg-white rounded-2xl border border-morning-300 shadow-2xl w-full max-w-lg overflow-hidden text-xs"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 bg-amber-600 text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <RotateCcw className="w-4 h-4" />
                <h4 className="font-black text-sm">Confirmare Restaurare Backup ({gestiune.nume})</h4>
              </div>
              <button
                type="button"
                disabled={restoring}
                onClick={() => setPendingRestore(null)}
                className="p-1 rounded-lg hover:bg-white/20 cursor-pointer disabled:opacity-40"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="p-3 rounded-xl bg-morning-50 border border-morning-200 space-y-1">
                <div className="font-extrabold text-sapphire-900 truncate">{pendingRestore.filename}</div>
                <div className="text-[11px] text-sage-600 flex flex-wrap gap-x-4 gap-y-0.5">
                  {pendingRestore.sourceGestiuneName && (
                    <span>
                      Gestiune sursă: <strong className="text-sapphire-900">{pendingRestore.sourceGestiuneName}</strong>
                    </span>
                  )}
                  {pendingRestore.exportedAt && (
                    <span>
                      Exportat la: <strong className="font-mono text-sapphire-900">{fmtDateTimeRo(pendingRestore.exportedAt)}</strong>
                    </span>
                  )}
                </div>
              </div>

              {pendingRestore.sourceGestiuneName &&
                pendingRestore.sourceGestiuneName.trim().toLowerCase() !== gestiune.nume.trim().toLowerCase() && (
                  <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <div>
                      <div className="font-extrabold">Atenție — altă gestiune!</div>
                      <div className="text-[11px]">
                        Backup-ul provine din gestiunea <strong>{pendingRestore.sourceGestiuneName}</strong>, dar gestiunea activă selectată este <strong>{gestiune.nume}</strong>. Verificați că doriți într-adevăr să îl restaurați aici.
                      </div>
                    </div>
                  </div>
                )}

              <div className="grid grid-cols-3 gap-2 text-center">
                {[
                  { label: 'Companii', val: pendingRestore.counts.companii },
                  { label: 'Categorii', val: pendingRestore.counts.categorii },
                  { label: 'Vehicule', val: pendingRestore.counts.vehicule },
                  { label: 'Operațiuni Stoc', val: pendingRestore.counts.operatiuniStoc },
                  { label: 'Alimentări', val: pendingRestore.counts.tranzactii },
                  { label: 'Setări', val: pendingRestore.counts.setari },
                ].map((stat) => (
                  <div key={stat.label} className="p-2.5 rounded-xl bg-morning-50 border border-morning-200">
                    <div className="text-base font-black font-mono text-sapphire-900">{stat.val}</div>
                    <div className="text-[10px] font-bold uppercase text-sage-600">{stat.label}</div>
                  </div>
                ))}
              </div>

              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <div className="text-[11px] leading-snug">
                  <strong>Această operațiune va înlocui integral</strong> companiile, vehiculele, operațiunile de stoc, alimentările și setările curente din gestiunea <strong>{gestiune.nume}</strong> cu cele din backup (celelalte gestiuni rămân neatinse). Recomandăm să descărcați mai întâi un backup al stării curente.
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-morning-200">
                <button
                  type="button"
                  disabled={restoring}
                  onClick={() => setPendingRestore(null)}
                  className="px-4 py-2 rounded-xl bg-morning-100 hover:bg-morning-200 font-bold text-slate-700 cursor-pointer disabled:opacity-40"
                >
                  Anulează
                </button>
                <button
                  type="button"
                  disabled={restoring}
                  onClick={handleConfirmRestore}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-extrabold cursor-pointer disabled:opacity-60"
                >
                  {restoring ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />}
                  <span>{restoring ? 'Se restaurează...' : `Confirmă Restaurarea (${gestiune.nume})`}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Import Result Summary */}
      {result && (
        <div className="space-y-4">
          <div className="p-4 rounded-2xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-300 dark:border-emerald-700 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <CheckCircle2 className="w-6 h-6 text-emerald-600 shrink-0" />
              <div>
                <div className="text-sm font-black text-emerald-900 dark:text-emerald-200">{result.mesaj}</div>
                {result.newVehicles?.length > 0 && (
                  <div className="text-xs text-emerald-800 dark:text-emerald-300 mt-0.5">
                    Vehicule noi detectate ({result.newVehicles.length}): {result.newVehicles.join(', ')}
                  </div>
                )}
                {result.outOfPeriodCount > 0 && (
                  <div className="text-xs font-bold text-amber-800 dark:text-amber-300 mt-1">
                    ⚠ {result.outOfPeriodCount} rânduri din afara lunii active ({(result.outOfPeriodMonths || []).join(', ')}) au fost omise automat pentru protecția perioadelor.
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* KM Sync Report */}
          {result.kmSyncSummary?.enabled && result.kmSyncSummary.updatedVehicles?.length > 0 && (
            <div className="bg-white rounded-2xl border border-emerald-200 overflow-hidden">
              <div className="px-4 py-3 bg-emerald-50 border-b border-emerald-200 text-xs font-black text-emerald-900 flex items-center gap-2">
                <Gauge className="w-4 h-4 text-emerald-600" />
                <span>Contoare KM actualizate în FleetCMD ({result.kmSyncSummary.updatedCount})</span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-morning-50 border-b border-morning-200 text-[10px] font-extrabold uppercase text-sage-700">
                      <th className="p-2.5">Vehicul FleetCMD</th>
                      <th className="p-2.5 text-right">KM Anterior</th>
                      <th className="p-2.5 text-right">KM Nou</th>
                      <th className="p-2.5 text-right">Delta</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-morning-100">
                    {result.kmSyncSummary.updatedVehicles.map((v: any) => (
                      <tr key={v.numarIntern}>
                        <td className="p-2.5 font-mono font-black text-sapphire-900">{v.numarIntern}</td>
                        <td className="p-2.5 text-right font-mono text-sage-600">{fmtNum(v.oldKm, 0)} km</td>
                        <td className="p-2.5 text-right font-mono font-bold text-emerald-700">
                          {fmtNum(v.newKm, 0)} km {v.rollover && <span className="text-[10px] text-amber-600">(1M)</span>}
                        </td>
                        <td className="p-2.5 text-right font-mono font-bold text-sapphire-700">+{fmtNum(v.delta, 0)} km</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Duplicates Review Table */}
          {result.duplicates?.length > 0 && (
            <div className="bg-white rounded-2xl border border-amber-300 overflow-hidden">
              <div className="px-4 py-3 bg-amber-50 border-b border-amber-200 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-black text-amber-900">
                  <AlertTriangle className="w-4 h-4 text-amber-600" />
                  <span>Intrări Duplicate Omise ({result.duplicates.length})</span>
                </div>
                <button
                  type="button"
                  disabled={selectedDupIds.size === 0 || busyDup}
                  onClick={handleBulkDeleteDups}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-40 text-white text-xs font-extrabold cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Șterge Selectate ({selectedDupIds.size})</span>
                </button>
              </div>
              <div className="overflow-x-auto max-h-[380px] overflow-y-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 bg-morning-50 border-b border-morning-200 text-[10px] font-extrabold uppercase text-sage-700">
                    <tr>
                      <th className="p-2.5 w-10 text-center">
                        <input
                          type="checkbox"
                          checked={selectedDupIds.size === result.duplicates.length && result.duplicates.length > 0}
                          onChange={(e) =>
                            setSelectedDupIds(
                              e.target.checked ? new Set(result.duplicates.map((d: any) => d.existingId)) : new Set(),
                            )
                          }
                          className="w-4 h-4 accent-sapphire-600"
                        />
                      </th>
                      <th className="p-2.5">Rând</th>
                      <th className="p-2.5">Dată / Oră</th>
                      <th className="p-2.5">Vehicul</th>
                      <th className="p-2.5 text-right">Cantitate</th>
                      <th className="p-2.5">Firmă Detectată</th>
                      <th className="p-2.5 text-right">Acțiuni</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-morning-100">
                    {result.duplicates.map((d: any) => (
                      <tr key={`${d.rowNumber}-${d.existingId}`} className="hover:bg-morning-50">
                        <td className="p-2.5 text-center">
                          <input
                            type="checkbox"
                            checked={selectedDupIds.has(d.existingId)}
                            onChange={(e) => {
                              setSelectedDupIds((prev) => {
                                const next = new Set(prev);
                                if (e.target.checked) next.add(d.existingId);
                                else next.delete(d.existingId);
                                return next;
                              });
                            }}
                            className="w-4 h-4 accent-sapphire-600"
                          />
                        </td>
                        <td className="p-2.5 font-mono text-sage-600">#{d.rowNumber}</td>
                        <td className="p-2.5 font-mono">
                          {d.date} {d.time}
                        </td>
                        <td className="p-2.5 font-mono font-black text-sapphire-900">{d.plate}</td>
                        <td className="p-2.5 text-right font-mono font-bold">{fmtNum(d.quantity, 2)} L</td>
                        <td className="p-2.5 font-bold text-sapphire-800">{d.company}</td>
                        <td className="p-2.5 text-right whitespace-nowrap space-x-1">
                          {d.companyId && (
                            <button
                              type="button"
                              disabled={busyDup}
                              onClick={() => handleAcceptDup(d)}
                              title="Mută intrarea existentă la firma detectată"
                              className="p-1.5 rounded-lg bg-emerald-100 hover:bg-emerald-200 text-emerald-800 cursor-pointer"
                            >
                              <ArrowRightLeft className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={busyDup}
                            onClick={() => handleDeleteDup(d.existingId)}
                            title="Șterge intrarea existentă"
                            className="p-1.5 rounded-lg bg-rose-100 hover:bg-rose-200 text-rose-700 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
