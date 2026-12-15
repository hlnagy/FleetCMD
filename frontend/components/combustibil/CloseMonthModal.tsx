"use client";

import React, { useEffect, useState } from 'react';
import {
  Lock, ArrowRight, AlertTriangle, CheckCircle2, X, Loader2, Calendar, Sliders,
} from 'lucide-react';
import { CloseMonthPreview, combustibilFetch, fmtNum } from './types';

interface Props {
  open: boolean;
  gestiuneId: number;
  lunaKey: string;
  onClose: () => void;
  onClosedSuccess: (nextLunaKey: string) => void;
}

export default function CloseMonthModal({ open, gestiuneId, lunaKey, onClose, onClosedSuccess }: Props) {
  const [preview, setPreview] = useState<CloseMonthPreview | null>(null);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [observatii, setObservatii] = useState('');
  const [allowOverrides, setAllowOverrides] = useState(false);
  const [overrideValues, setOverrideValues] = useState<Record<number, string>>({});
  const [overwriteNextInitial, setOverwriteNextInitial] = useState(true);

  useEffect(() => {
    if (!open || !gestiuneId || !lunaKey) return;
    let active = true;
    setLoading(true);
    setError(null);
    setObservatii('');
    setAllowOverrides(false);
    combustibilFetch<CloseMonthPreview>(`/perioade/preview-inchidere?gestiuneId=${gestiuneId}&luna=${encodeURIComponent(lunaKey)}`)
      .then((res) => {
        if (!active) return;
        setPreview(res);
        const initOverrides: Record<number, string> = {};
        for (const r of res.rows) {
          initOverrides[r.companieId] = r.stocFinal.toFixed(2);
        }
        setOverrideValues(initOverrides);
        setOverwriteNextInitial(!res.nextPeriodHasInitial);
      })
      .catch((err: any) => {
        if (!active) return;
        setError(err?.message || 'Nu s-a putut calcula situația de închidere.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [open, gestiuneId, lunaKey]);

  if (!open) return null;

  const handleConfirmClose = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!preview) return;
    setSubmitting(true);
    setError(null);
    try {
      const initialOverrides = allowOverrides
        ? preview.rows.map((r) => {
            const parsed = parseFloat(String(overrideValues[r.companieId] ?? r.stocFinal).replace(',', '.'));
            return {
              companieId: r.companieId,
              cantitate: isNaN(parsed) ? r.stocFinal : Number(parsed.toFixed(2)),
              nota: observatii.trim() || undefined,
            };
          })
        : undefined;

      const res = await combustibilFetch('/perioade/inchide', {
        method: 'POST',
        body: JSON.stringify({
          gestiuneId,
          lunaKey: preview.perioada.lunaKey,
          observatii: observatii.trim() || undefined,
          overwriteNextInitial,
          initialOverrides,
        }),
      });
      onClosedSuccess(res.nextLunaKey || preview.nextLunaKey);
    } catch (err: any) {
      setError(err?.message || 'Eroare la închiderea lunii.');
    } finally {
      setSubmitting(false);
    }
  };

  const computedNextTotal = preview
    ? preview.rows.reduce((sum, r) => {
        if (!allowOverrides) return sum + r.stocFinal;
        const parsed = parseFloat(String(overrideValues[r.companieId] ?? r.stocFinal).replace(',', '.'));
        return sum + (isNaN(parsed) ? r.stocFinal : parsed);
      }, 0)
    : 0;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={() => !submitting && onClose()}
    >
      <div
        className="bg-white dark:bg-slate-900 rounded-2xl border border-morning-300 dark:border-slate-700 shadow-2xl w-full max-w-3xl overflow-hidden text-xs max-h-[92vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 bg-gradient-to-r from-sapphire-700 to-indigo-700 text-white flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-white/15 flex items-center justify-center">
              <Lock className="w-4 h-4" />
            </div>
            <div>
              <h3 className="font-black text-sm leading-tight">
                Închide Luna &amp; Deschide Luna Următoare
              </h3>
              <p className="text-[11px] text-white/80 font-medium">
                {preview
                  ? `${preview.gestiune.nume} • ${preview.perioada.label} → ${preview.nextLunaLabel}`
                  : 'Se calculează situația stocurilor finale...'}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="p-1.5 rounded-xl hover:bg-white/15 transition cursor-pointer disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <form onSubmit={handleConfirmClose} className="p-5 space-y-4 overflow-y-auto flex-1">
          {loading ? (
            <div className="py-12 text-center text-sage-600 font-bold flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-sapphire-600" />
              <span>Se calculează stocurile finale per firmă...</span>
            </div>
          ) : error && !preview ? (
            <div className="p-4 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-300 dark:border-rose-800 text-rose-800 dark:text-rose-200 font-bold flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          ) : preview ? (
            <>
              {/* Period Transition Summary Pill */}
              <div className="p-3.5 rounded-xl bg-morning-50 dark:bg-slate-800/80 border border-morning-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Calendar className="w-4 h-4 text-sapphire-600 dark:text-cyan-400" />
                  <span className="font-black text-sapphire-900 dark:text-white">{preview.perioada.label}</span>
                  <span className="px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 text-[10px] font-black">
                    VA FI ÎNCHISĂ 🔒
                  </span>
                </div>
                <ArrowRight className="w-4 h-4 text-sage-500 hidden sm:block" />
                <div className="flex items-center gap-2">
                  <span className="font-black text-emerald-700 dark:text-emerald-400">{preview.nextLunaLabel}</span>
                  <span className="px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 text-[10px] font-black">
                    SE DESCHIDE AUTOMAT
                  </span>
                </div>
              </div>

              {/* Warnings */}
              {preview.unallocatedCount > 0 && (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-300 dark:border-rose-800 text-rose-900 dark:text-rose-200 flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-black">
                      Atenție: există {preview.unallocatedCount} alimentări nealocate ({fmtNum(preview.unallocatedConsumed, 2)} L)!
                    </div>
                    <div className="text-[11px] opacity-90 mt-0.5">
                      Recomandăm să alocați aceste alimentări din <strong>Gestionare Stoc → Alimentări nealocate</strong> înainte de închiderea lunii.
                    </div>
                  </div>
                </div>
              )}

              {preview.nextPeriodHasInitial && (
                <label className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200 flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={overwriteNextInitial}
                    onChange={(e) => setOverwriteNextInitial(e.target.checked)}
                    className="w-4 h-4 mt-0.5 accent-amber-600"
                  />
                  <div>
                    <div className="font-black">
                      Luna {preview.nextLunaLabel} are deja operațiuni de Stoc Inițial înregistrate.
                    </div>
                    <div className="text-[11px] opacity-90 mt-0.5">
                      Bifați această opțiune dacă doriți să înlocuiți stocurile inițiale din {preview.nextLunaLabel} cu valorile de mai jos (debifați pentru a păstra stocul inițial existent).
                    </div>
                  </div>
                </label>
              )}

              {/* Company Closing Stock Table */}
              <div className="rounded-xl border border-morning-200 dark:border-slate-700 overflow-hidden">
                <div className="px-3.5 py-2.5 bg-morning-50 dark:bg-slate-800 border-b border-morning-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-2">
                  <span className="font-black text-sapphire-900 dark:text-white text-[11px] uppercase tracking-wider">
                    Situație Stocuri Finale ({preview.perioada.label}) → Stoc Inițial ({preview.nextLunaLabel})
                  </span>
                  <label className="inline-flex items-center gap-1.5 text-[11px] font-bold text-sapphire-700 dark:text-cyan-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={allowOverrides}
                      onChange={(e) => setAllowOverrides(e.target.checked)}
                      className="w-3.5 h-3.5 accent-sapphire-600"
                    />
                    <Sliders className="w-3 h-3" />
                    <span>Corecție stoc inițial (NextUp / contabilitate)</span>
                  </label>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-morning-50/70 dark:bg-slate-800/60 border-b border-morning-200 dark:border-slate-700 text-[10px] font-extrabold uppercase tracking-wider text-sage-600 dark:text-slate-400">
                        <th className="p-2.5">Firmă</th>
                        <th className="p-2.5 text-right">Stoc Inițial</th>
                        <th className="p-2.5 text-right">Intrat</th>
                        <th className="p-2.5 text-right">Ieșit</th>
                        <th className="p-2.5 text-right">Stoc Final</th>
                        <th className="p-2.5 text-right">Inițial {preview.nextLunaLabel}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-morning-100 dark:divide-slate-800">
                      {preview.rows.map((r) => (
                        <tr key={r.companieId} className="hover:bg-morning-50/50 dark:hover:bg-slate-800/40">
                          <td className="p-2.5 font-extrabold text-sapphire-900 dark:text-white whitespace-nowrap">
                            <span
                              className="inline-block w-2 h-2 rounded-full mr-2"
                              style={{ backgroundColor: r.colorHex }}
                            />
                            {r.nume}
                          </td>
                          <td className="p-2.5 text-right font-mono font-semibold text-slate-700 dark:text-slate-300">
                            {fmtNum(r.stocInitial, 2)} L
                          </td>
                          <td className="p-2.5 text-right font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                            +{fmtNum(r.totalIntrat, 2)} L
                          </td>
                          <td className="p-2.5 text-right font-mono font-semibold text-rose-700 dark:text-rose-400">
                            -{fmtNum(r.totalIesit, 2)} L
                          </td>
                          <td className="p-2.5 text-right font-mono font-black text-sapphire-900 dark:text-white">
                            {fmtNum(r.stocFinal, 2)} L
                          </td>
                          <td className="p-2.5 text-right">
                            {allowOverrides ? (
                              <input
                                type="number"
                                step="0.01"
                                value={overrideValues[r.companieId] ?? r.stocFinal.toFixed(2)}
                                onChange={(e) =>
                                  setOverrideValues((prev) => ({ ...prev, [r.companieId]: e.target.value }))
                                }
                                className="w-28 text-right px-2 py-1 rounded-lg bg-morning-100 dark:bg-slate-800 border border-sapphire-300 dark:border-cyan-700 font-mono font-black text-sapphire-900 dark:text-white"
                              />
                            ) : (
                              <span className="font-mono font-black text-emerald-700 dark:text-emerald-400">
                                {fmtNum(r.stocFinal, 2)} L
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="bg-morning-100/80 dark:bg-slate-800 font-black border-t border-morning-300 dark:border-slate-700">
                        <td className="p-2.5 text-sapphire-900 dark:text-white">TOTAL GENERAL</td>
                        <td className="p-2.5 text-right font-mono text-sapphire-900 dark:text-white">
                          {fmtNum(preview.totals.stocInitial, 2)} L
                        </td>
                        <td className="p-2.5 text-right font-mono text-emerald-700 dark:text-emerald-400">
                          +{fmtNum(preview.totals.totalIntrat, 2)} L
                        </td>
                        <td className="p-2.5 text-right font-mono text-rose-700 dark:text-rose-400">
                          -{fmtNum(preview.totals.totalIesit, 2)} L
                        </td>
                        <td className="p-2.5 text-right font-mono text-sapphire-900 dark:text-white">
                          {fmtNum(preview.totals.stocFinal, 2)} L
                        </td>
                        <td className="p-2.5 text-right font-mono text-emerald-700 dark:text-emerald-400">
                          {fmtNum(computedNextTotal, 2)} L
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>

              {/* Optional closing note */}
              <div>
                <label className="block text-[10px] font-extrabold uppercase text-sage-600 dark:text-slate-400 mb-1">
                  Observații închidere lună (opțional)
                </label>
                <input
                  type="text"
                  value={observatii}
                  onChange={(e) => setObservatii(e.target.value)}
                  placeholder="ex: Stoc verificat cu NextUp și serii pompă Seler"
                  className="w-full px-3 py-2 rounded-xl bg-morning-50 dark:bg-slate-800 border border-morning-300 dark:border-slate-700 text-xs font-medium text-sapphire-900 dark:text-white"
                />
              </div>

              {/* Info note */}
              <div className="p-3 rounded-xl bg-sapphire-50 dark:bg-slate-800/70 border border-sapphire-200 dark:border-slate-700 text-[11px] text-sapphire-900 dark:text-slate-200 flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-sapphire-600 dark:text-cyan-400 shrink-0 mt-0.5" />
                <div>
                  După închidere, <strong>{preview.perioada.label}</strong> rămâne arhivată (doar citire, cu toate rapoartele PDF și istoricul per firmă intacte). Mutările viitoare de vehicule între firme vor afecta exclusiv <strong>{preview.nextLunaLabel}</strong>.
                </div>
              </div>

              {error && (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-300 dark:border-rose-800 text-rose-800 dark:text-rose-200 font-bold">
                  {error}
                </div>
              )}

              {/* Actions */}
              <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-morning-200 dark:border-slate-800">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={onClose}
                  className="px-4 py-2 rounded-xl bg-morning-100 dark:bg-slate-800 hover:bg-morning-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-extrabold cursor-pointer disabled:opacity-50"
                >
                  Anulează
                </button>
                <button
                  type="submit"
                  disabled={submitting || preview.isClosed}
                  className="inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold shadow-sm cursor-pointer disabled:opacity-50"
                >
                  {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Lock className="w-4 h-4" />}
                  <span>
                    {submitting
                      ? 'Se închide luna...'
                      : `Închide ${preview.perioada.label} & Deschide ${preview.nextLunaLabel}`}
                  </span>
                </button>
              </div>
            </>
          ) : null}
        </form>
      </div>
    </div>
  );
}
