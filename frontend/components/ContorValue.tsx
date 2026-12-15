'use client';

import React from 'react';

export type SursaContor = 'MANUAL' | 'ULTIMUL_CUNOSCUT' | 'INTERPOLAT' | 'NESPECIFICAT';

export function isMthUnitLabel(unit?: string | null): boolean {
  return /MTH|ORE|OR[ĂA]|HOUR/i.test(String(unit || ''));
}

export function isEstimatedCounterSource(sursa?: string | null): boolean {
  return sursa === 'ULTIMUL_CUNOSCUT' || sursa === 'INTERPOLAT';
}

export function formatContorUnit(unit?: string | null): string {
  return isMthUnitLabel(unit) ? 'mTH' : 'KM';
}

export function formatContorNumber(value: number | null | undefined, unit?: string | null): string {
  const num = Number(value || 0);
  if (!Number.isFinite(num) || num <= 0) return '0';
  if (isMthUnitLabel(unit)) {
    const rounded = Math.round(num * 10) / 10;
    const hasDecimal = Math.abs(rounded - Math.round(rounded)) > 1e-6;
    return rounded.toLocaleString('ro-RO', {
      minimumFractionDigits: hasDecimal ? 1 : 0,
      maximumFractionDigits: 1,
    });
  }
  return Math.round(num).toLocaleString('ro-RO');
}

export function getContorSourceTooltip(
  sursa?: string | null,
  detalii?: string | null,
  value?: number | null,
  unit?: string | null,
): string {
  if (detalii && String(detalii).trim()) {
    return String(detalii).trim();
  }
  const unitLbl = formatContorUnit(unit);
  const valStr = formatContorNumber(value, unit);
  switch (sursa) {
    case 'MANUAL':
      return `Contor introdus manual (${valStr} ${unitLbl})`;
    case 'INTERPOLAT':
      return `Calculat automat prin interpolare liniară: ${valStr} ${unitLbl}`;
    case 'ULTIMUL_CUNOSCUT':
      return `Estimat temporar din ultimul contor cunoscut: ${valStr} ${unitLbl}`;
    default:
      return 'Contor neînregistrat';
  }
}

export interface ContorValueProps {
  value?: number | null;
  unit?: string | null;
  sursa?: string | null;
  detalii?: string | null;
  variant?: 'inline' | 'badge' | 'print';
  showUnit?: boolean;
  prefixLabel?: string;
  emptyText?: string;
  className?: string;
}

/**
 * Afișare unificată, cu contrast WCAG AA+ în Light, Modern Gray (html.gray), Dark (html.dark) și @media print:
 * - MANUAL: evidențiat (alb/deschis în Dark & Gray, sapphire-900/slate-900 în Light), font-extrabold.
 * - ULTIMUL_CUNOSCUT / INTERPOLAT: gri discret lizibil (text-slate-500 -> #94A3B8 în Dark/Gray, #64748B în Light)
 *   cu prefix `~` și tooltip detaliat cu ancorele folosite.
 */
export default function ContorValue({
  value,
  unit,
  sursa,
  detalii,
  variant = 'inline',
  showUnit = true,
  prefixLabel,
  emptyText = '—',
  className = '',
}: ContorValueProps) {
  const num = Number(value || 0);
  const unitLbl = formatContorUnit(unit);
  const resolvedSursa: SursaContor =
    sursa === 'MANUAL' || sursa === 'ULTIMUL_CUNOSCUT' || sursa === 'INTERPOLAT' || sursa === 'NESPECIFICAT'
      ? sursa
      : num > 0
      ? 'MANUAL'
      : 'NESPECIFICAT';

  if (!Number.isFinite(num) || num <= 0 || resolvedSursa === 'NESPECIFICAT') {
    return (
      <span className={`font-mono text-slate-400 font-normal ${className}`}>
        {emptyText}
      </span>
    );
  }

  const isEst = isEstimatedCounterSource(resolvedSursa);
  const formatted = `${isEst ? '~' : ''}${formatContorNumber(num, unit)}${showUnit ? ` ${unitLbl}` : ''}`;
  const tooltip = getContorSourceTooltip(resolvedSursa, detalii, num, unit);

  if (variant === 'badge') {
    if (isEst) {
      return (
        <span
          title={tooltip}
          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-mono font-semibold text-slate-500 bg-morning-100 border border-morning-300 cursor-help ${className}`}
        >
          {prefixLabel && <span className="font-sans font-medium opacity-80">{prefixLabel}</span>}
          <span className="underline decoration-dotted decoration-slate-400/70 underline-offset-2">
            {formatted}
          </span>
        </span>
      );
    }
    return (
      <span
        title={tooltip}
        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-mono font-extrabold text-slate-900 bg-emerald-50 border border-emerald-200 ${className}`}
      >
        {prefixLabel && <span className="font-sans font-bold">{prefixLabel}</span>}
        <span>{formatted}</span>
      </span>
    );
  }

  if (variant === 'print') {
    if (isEst) {
      const tag = resolvedSursa === 'INTERPOLAT' ? 'interpolat' : 'estimat temporar';
      return (
        <span
          title={tooltip}
          className={`contor-estimated-print font-mono font-medium text-slate-500 cursor-help ${className}`}
        >
          {prefixLabel ? `${prefixLabel} ` : ''}
          {formatted}{' '}
          <span className="contor-estimated-print font-sans text-[10px] text-slate-500">({tag})</span>
        </span>
      );
    }
    return (
      <span
        title={tooltip}
        className={`font-mono font-extrabold text-slate-900 ${className}`}
      >
        {prefixLabel ? `${prefixLabel} ` : ''}
        {formatted}
      </span>
    );
  }

  // Default: inline
  if (isEst) {
    return (
      <span
        title={tooltip}
        className={`font-mono font-medium text-slate-500 underline decoration-dotted decoration-slate-400/70 underline-offset-2 cursor-help ${className}`}
      >
        {prefixLabel ? `${prefixLabel} ` : ''}
        {formatted}
      </span>
    );
  }

  return (
    <span
      title={tooltip}
      className={`font-mono font-extrabold text-slate-900 ${className}`}
    >
      {prefixLabel ? `${prefixLabel} ` : ''}
      {formatted}
    </span>
  );
}
