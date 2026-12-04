"use client";

import React, { useState, useRef, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import {
  Send,
  X,
  RotateCcw,
  Maximize2,
  Minimize2,
  Volume2,
  Sparkles,
  ChevronDown,
  ChevronUp,
  Database,
  ShieldCheck,
  WifiOff,
  Truck,
  FileWarning,
  Wrench,
  Package,
} from 'lucide-react';
import { ChatMessage, FleetQuickKpi, RobotMood } from './types';

interface RobiSpeechBubbleProps {
  messages: ChatMessage[];
  mood: RobotMood;
  isLoading: boolean;
  statusMessage?: string;
  kpi?: FleetQuickKpi | null;
  userRole?: string;
  onSendMessage: (text: string) => void;
  onClearHistory: () => void;
  onClose: () => void;
}

const INTERNAL_SAFE_PATH_RE = /^\/[a-zA-Z0-9\-_/?=&%.+]+$/;

/**
 * Strict XSS-safe URL allowlist for Robi markdown links:
 * - Only single-slash relative FleetCMD paths (/...) OR https://...
 * - Blocks javascript:, data:, vbscript:, //protocol-relative, quotes, angle brackets
 */
export function isSafeMarkdownUrl(rawUrl: string): boolean {
  const url = String(rawUrl || '').trim();
  if (!url) return false;
  if (/[\s"'<>\\]/.test(url)) return false;
  if (url.startsWith('//')) return false;
  if (INTERNAL_SAFE_PATH_RE.test(url)) return true;
  if (url.startsWith('https://')) {
    try {
      const parsed = new URL(url);
      return parsed.protocol === 'https:';
    } catch {
      return false;
    }
  }
  return false;
}

const TOOL_LABELS_RO: Record<string, string> = {
  get_fleet_overview_and_alerts: 'Flotă & Alerte',
  get_vehicle_360: 'Fișă 360°',
  query_warehouse_available_stock: 'Stoc Disponibil',
  query_tires_and_tco: 'Anvelope & Axe',
  query_workshop_and_notes: 'Atelier & Devize',
  query_fluids_and_leaks: 'Fluide & Scurgeri',
  query_fleet_costs_and_efactura: 'Costuri & e-Factura',
  query_combustibil_ledger: 'Combustibil',
  get_fleetcmd_navigation_help: 'Ghid Module',
  query_readonly_prisma: 'Bază de date',
  execute_readonly_sql_analytics: 'Analiză SQL',
};

interface PersonaPromptChip {
  persona: 'Dispecer' | 'Mecanic' | 'Manager';
  label: string;
  prompt: string;
  requiresEFactura?: boolean;
}

const PERSONA_CHIPS: PersonaPromptChip[] = [
  {
    persona: 'Dispecer',
    label: 'ITP/RCA & Cuplări',
    prompt: 'Care vehicule au ITP sau RCA expirat ori expiră în 15 zile, și ce remorcă e cuplată pe ele?',
  },
  {
    persona: 'Dispecer',
    label: 'Goluri GPS mTH',
    prompt: 'Avem utilaje cu goluri GPS la orele de funcționare (mTH)?',
  },
  {
    persona: 'Mecanic',
    label: 'Stoc Critic Real',
    prompt: 'Ce articole din depozit sunt sub stocul minim după scăderea rezervărilor din devizele deschise?',
  },
  {
    persona: 'Mecanic',
    label: 'Revizii Ulei & Scurgeri',
    prompt: 'Ce schimburi de ulei/filtre sunt depășite și ce alerte active de scurgere avem?',
  },
  {
    persona: 'Mecanic',
    label: 'Anvelope Risc & Stoc',
    prompt: 'Care anvelope sunt sub 3.0 mm sau peste 150.000 km și ce anvelope noi avem în stoc?',
  },
  {
    persona: 'Mecanic',
    label: 'Jurnal Atelier & Devize',
    prompt: 'Ce note de atelier urgente și ce devize de lucru deschise avem acum?',
  },
  {
    persona: 'Manager',
    label: 'Top Costuri Flotă',
    prompt: 'Care sunt top 5 vehicule după costul net real în ultimele 3 luni (fără dublare fluide)?',
  },
  {
    persona: 'Manager',
    label: 'Motorină pe Firme',
    prompt: 'Care este stocul disponibil de motorină pe fiecare gestiune și firmă, și avem alimentări duplicate?',
  },
  {
    persona: 'Manager',
    label: 'Prețuri e-Factura',
    prompt: 'Arată ultimele achiziții relevante din e-Factura și furnizorii principali din ultima lună.',
    requiresEFactura: true,
  },
];

function renderAlertBadge(rawTag: string, key: string): React.ReactNode {
  const upper = rawTag.toUpperCase();
  if (upper === '[EXPIRAT]' || upper === '[LEJÁRT]') {
    return (
      <span
        key={key}
        className="inline-flex items-center px-1.5 py-0.5 rounded bg-red-100 border border-red-300 text-red-800 [.dark_&]:bg-red-900/70 [.dark_&]:border-red-500/50 [.dark_&]:text-red-200 [.gray_&]:bg-red-900/70 [.gray_&]:border-red-500/50 [.gray_&]:text-red-200 font-bold text-[10px] font-mono mr-1"
      >
        {upper === '[LEJÁRT]' ? 'LEJÁRT' : 'EXPIRAT'}
      </span>
    );
  }
  if (upper === '[CRITIC]' || upper === '[KRITIKUS]') {
    return (
      <span
        key={key}
        className="inline-flex items-center px-1.5 py-0.5 rounded bg-red-100 border border-red-300 text-red-800 [.dark_&]:bg-red-900/70 [.dark_&]:border-red-500/50 [.dark_&]:text-red-200 [.gray_&]:bg-red-900/70 [.gray_&]:border-red-500/50 [.gray_&]:text-red-200 font-bold text-[10px] font-mono mr-1"
      >
        {upper === '[KRITIKUS]' ? 'KRITIKUS' : 'CRITIC'}
      </span>
    );
  }
  if (upper === '[ATENȚIE]' || upper === '[FIGYELEM]') {
    return (
      <span
        key={key}
        className="inline-flex items-center px-1.5 py-0.5 rounded bg-amber-100 border border-amber-300 text-amber-900 [.dark_&]:bg-amber-900/70 [.dark_&]:border-amber-500/50 [.dark_&]:text-amber-200 [.gray_&]:bg-amber-900/70 [.gray_&]:border-amber-500/50 [.gray_&]:text-amber-200 font-bold text-[10px] font-mono mr-1"
      >
        {upper === '[FIGYELEM]' ? 'FIGYELEM' : 'ATENȚIE'}
      </span>
    );
  }
  if (upper === '[ÎN REGULĂ]' || upper === '[RENDBEN]') {
    return (
      <span
        key={key}
        className="inline-flex items-center px-1.5 py-0.5 rounded bg-emerald-100 border border-emerald-300 text-emerald-800 [.dark_&]:bg-emerald-900/70 [.dark_&]:border-emerald-500/50 [.dark_&]:text-emerald-200 [.gray_&]:bg-emerald-900/70 [.gray_&]:border-emerald-500/50 [.gray_&]:text-emerald-200 font-bold text-[10px] font-mono mr-1"
      >
        {upper === '[RENDBEN]' ? 'RENDBEN' : 'ÎN REGULĂ'}
      </span>
    );
  }
  return rawTag;
}

/**
 * Pure React JSX inline markdown parser (ZERO dangerouslySetInnerHTML).
 */
function renderInlineTokens(
  text: string,
  onNavigate: (href: string) => void,
  keyPrefix: string,
): React.ReactNode[] {
  const tokenRegex =
    /(\[EXPIRAT\]|\[LEJÁRT\]|\[CRITIC\]|\[KRITIKUS\]|\[ATENȚIE\]|\[FIGYELEM\]|\[ÎN REGULĂ\]|\[RENDBEN\]|\[[^\]]+\]\([^)]+\)|\*\*[^*]+\*\*|`[^`]+`|\*[^*\n]+\*)/g;

  const nodes: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let tokIdx = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    const key = `${keyPrefix}-${tokIdx++}`;

    if (
      token === '[EXPIRAT]' ||
      token === '[LEJÁRT]' ||
      token === '[CRITIC]' ||
      token === '[KRITIKUS]' ||
      token === '[ATENȚIE]' ||
      token === '[FIGYELEM]' ||
      token === '[ÎN REGULĂ]' ||
      token === '[RENDBEN]'
    ) {
      nodes.push(renderAlertBadge(token, key));
    } else if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(
        <strong
          key={key}
          className="font-bold text-slate-900 [.dark_&]:text-white [.gray_&]:text-white tracking-tight"
        >
          {token.slice(2, -2)}
        </strong>,
      );
    } else if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code
          key={key}
          className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-300 text-sapphire-700 [.dark_&]:bg-slate-950/90 [.dark_&]:border-slate-700/70 [.dark_&]:text-cyan-300 [.gray_&]:bg-slate-900/90 [.gray_&]:border-slate-600 [.gray_&]:text-sky-300 text-[0.82em] font-mono"
        >
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith('*') && token.endsWith('*') && token.length > 2) {
      nodes.push(
        <em key={key} className="italic text-slate-700 [.dark_&]:text-slate-300 [.gray_&]:text-slate-300">
          {token.slice(1, -1)}
        </em>,
      );
    } else if (token.startsWith('[')) {
      const linkMatch = token.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      if (linkMatch) {
        const [, label, rawUrl] = linkMatch;
        const url = rawUrl.trim();
        if (isSafeMarkdownUrl(url)) {
          if (url.startsWith('/')) {
            nodes.push(
              <button
                key={key}
                type="button"
                onClick={() => onNavigate(url)}
                className="text-sapphire-700 hover:text-sapphire-900 [.dark_&]:text-cyan-400 [.dark_&]:hover:text-cyan-300 [.gray_&]:text-sky-400 [.gray_&]:hover:text-sky-300 underline underline-offset-2 decoration-current/60 hover:decoration-current transition-colors font-semibold inline cursor-pointer text-left"
              >
                {label}
              </button>,
            );
          } else {
            nodes.push(
              <a
                key={key}
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                className="text-sapphire-700 hover:text-sapphire-900 [.dark_&]:text-cyan-400 [.dark_&]:hover:text-cyan-300 [.gray_&]:text-sky-400 [.gray_&]:hover:text-sky-300 underline underline-offset-2 font-semibold"
              >
                {label}
              </a>,
            );
          }
        } else {
          // Blocked unsafe protocol/attribute URL renders strictly as plain text
          nodes.push(label);
        }
      } else {
        nodes.push(token);
      }
    } else {
      nodes.push(token);
    }

    lastIndex = tokenRegex.lastIndex;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }

  return nodes;
}

function parseTableCells(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((c) => c.trim());
}

function isTableSeparatorLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('|')) return false;
  return /^\|?(\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?$/.test(trimmed);
}

function SafeMarkdownContent({
  text,
  onNavigate,
}: {
  text: string;
  onNavigate: (href: string) => void;
}) {
  const lines = String(text || '').split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code blocks
    if (line.trim().startsWith('```')) {
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      i++; // consume closing ```
      blocks.push(
        <pre
          key={`code-${i}`}
          className="p-2.5 rounded-xl bg-slate-100 border border-slate-300 text-slate-800 [.dark_&]:bg-slate-950 [.dark_&]:border-slate-700 [.dark_&]:text-cyan-200 [.gray_&]:bg-slate-900 [.gray_&]:border-slate-600 [.gray_&]:text-slate-100 text-[11px] font-mono overflow-x-auto"
        >
          <code>{codeLines.join('\n')}</code>
        </pre>,
      );
      continue;
    }

    // Compact Markdown tables (header + separator + rows)
    if (line.includes('|') && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1])) {
      const headers = parseTableCells(line);
      const bodyRows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i].includes('|') && lines[i].trim() !== '') {
        bodyRows.push(parseTableCells(lines[i]));
        i++;
      }
      blocks.push(
        <div
          key={`tbl-${i}`}
          className="my-2 overflow-x-auto rounded-xl border border-slate-200 [.dark_&]:border-slate-700/80 [.gray_&]:border-slate-600"
        >
          <table className="w-full text-left border-collapse text-[11.5px]">
            <thead>
              <tr className="bg-slate-100 text-slate-800 [.dark_&]:bg-slate-800/90 [.dark_&]:text-cyan-200 [.gray_&]:bg-slate-700/80 [.gray_&]:text-slate-100 border-b border-slate-200 [.dark_&]:border-slate-700 [.gray_&]:border-slate-600">
                {headers.map((h, hi) => (
                  <th key={hi} className="px-2.5 py-1.5 font-bold whitespace-nowrap">
                    {renderInlineTokens(h, onNavigate, `th-${i}-${hi}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/80 [.dark_&]:divide-slate-800 [.gray_&]:divide-slate-700">
              {bodyRows.map((row, ri) => (
                <tr
                  key={ri}
                  className="bg-white hover:bg-slate-50 [.dark_&]:bg-slate-900/60 [.dark_&]:hover:bg-slate-800/70 [.gray_&]:bg-slate-800/70 [.gray_&]:hover:bg-slate-700/60"
                >
                  {row.map((cell, ci) => (
                    <td key={ci} className="px-2.5 py-1.5 align-top text-slate-700 [.dark_&]:text-slate-200 [.gray_&]:text-slate-200">
                      {renderInlineTokens(cell, onNavigate, `td-${i}-${ri}-${ci}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    if (!line.trim()) {
      blocks.push(<div key={`sp-${i}`} className="h-1" />);
      i++;
      continue;
    }

    // Horizontal rule
    if (/^[-*_]{3,}$/.test(line.trim())) {
      blocks.push(
        <hr
          key={`hr-${i}`}
          className="my-2 border-slate-200 [.dark_&]:border-slate-700 [.gray_&]:border-slate-600"
        />,
      );
      i++;
      continue;
    }

    // Headings
    if (line.startsWith('#')) {
      const clean = line.replace(/^#+\s*/, '');
      blocks.push(
        <h4
          key={`h-${i}`}
          className="font-bold text-sapphire-800 [.dark_&]:text-cyan-300 [.gray_&]:text-sky-300 tracking-tight text-[0.98em] mt-1.5 pb-0.5 border-b border-sapphire-200/70 [.dark_&]:border-cyan-500/25 [.gray_&]:border-slate-600"
        >
          {renderInlineTokens(clean, onNavigate, `hi-${i}`)}
        </h4>,
      );
      i++;
      continue;
    }

    // Bullet points
    if (/^[\*\-•]\s/.test(line.trim())) {
      const clean = line.trim().replace(/^[\*\-•]\s*/, '');
      blocks.push(
        <div
          key={`ul-${i}`}
          className="flex items-start gap-2 pl-1 text-slate-800 [.dark_&]:text-slate-200 [.gray_&]:text-slate-100"
        >
          <span className="text-sapphire-600 [.dark_&]:text-cyan-400 [.gray_&]:text-sky-400 font-bold mt-0.5 text-xs shrink-0">
            •
          </span>
          <span className="min-w-0 break-words">{renderInlineTokens(clean, onNavigate, `uli-${i}`)}</span>
        </div>,
      );
      i++;
      continue;
    }

    // Numbered lists
    const numMatch = line.trim().match(/^(\d+)\.\s*(.*)$/);
    if (numMatch) {
      blocks.push(
        <div
          key={`ol-${i}`}
          className="flex items-start gap-2 pl-1 text-slate-800 [.dark_&]:text-slate-200 [.gray_&]:text-slate-100"
        >
          <span className="text-sapphire-600 [.dark_&]:text-cyan-400 [.gray_&]:text-sky-400 font-mono font-bold text-xs mt-0.5 shrink-0">
            {numMatch[1]}.
          </span>
          <span className="min-w-0 break-words">{renderInlineTokens(numMatch[2], onNavigate, `oli-${i}`)}</span>
        </div>,
      );
      i++;
      continue;
    }

    // Regular paragraph
    blocks.push(
      <p
        key={`p-${i}`}
        className="text-slate-800 [.dark_&]:text-slate-200 [.gray_&]:text-slate-100 break-words"
      >
        {renderInlineTokens(line, onNavigate, `pi-${i}`)}
      </p>,
    );
    i++;
  }

  return <div className="space-y-1.5 text-[13px] leading-relaxed">{blocks}</div>;
}

export default function RobiSpeechBubble({
  messages,
  mood,
  isLoading,
  statusMessage,
  kpi,
  userRole,
  onSendMessage,
  onClearHistory,
  onClose,
}: RobiSpeechBubbleProps) {
  const router = useRouter();
  const [input, setInput] = useState('');
  const [isExpanded, setIsExpanded] = useState(false);
  const [showQuickChips, setShowQuickChips] = useState(true);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isLoading, statusMessage]);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim() || isLoading) return;
    onSendMessage(input.trim());
    setInput('');
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit(e);
    }
  };

  const handleNavigate = (href: string) => {
    if (isSafeMarkdownUrl(href) && href.startsWith('/')) {
      router.push(href);
    }
  };

  const canSeeEFactura = !userRole || userRole === 'ADMIN' || userRole === 'OPERATOR';
  const visibleChips = PERSONA_CHIPS.filter((c) => !c.requiresEFactura || canSeeEFactura);

  const getMoodInfo = () => {
    switch (mood) {
      case 'thinking':
        return {
          text: 'Gândește...',
          color:
            'text-purple-700 bg-purple-100 border-purple-300 [.dark_&]:text-purple-300 [.dark_&]:bg-purple-950/70 [.dark_&]:border-purple-500/40 [.gray_&]:text-purple-200 [.gray_&]:bg-purple-900/60 [.gray_&]:border-purple-400/40',
        };
      case 'analyzing':
        return {
          text: 'Analizează...',
          color:
            'text-amber-800 bg-amber-100 border-amber-300 [.dark_&]:text-amber-300 [.dark_&]:bg-amber-950/70 [.dark_&]:border-amber-500/40 [.gray_&]:text-amber-200 [.gray_&]:bg-amber-900/60 [.gray_&]:border-amber-400/40',
        };
      case 'alert':
        return {
          text: 'Alertă Flotă',
          color:
            'text-red-700 bg-red-100 border-red-300 [.dark_&]:text-red-300 [.dark_&]:bg-red-950/70 [.dark_&]:border-red-500/40 [.gray_&]:text-red-200 [.gray_&]:bg-red-900/60 [.gray_&]:border-red-400/40',
        };
      case 'happy':
        return {
          text: 'Pregătit',
          color:
            'text-emerald-800 bg-emerald-100 border-emerald-300 [.dark_&]:text-emerald-300 [.dark_&]:bg-emerald-950/70 [.dark_&]:border-emerald-500/40 [.gray_&]:text-emerald-200 [.gray_&]:bg-emerald-900/60 [.gray_&]:border-emerald-400/40',
        };
      case 'bored':
        return {
          text: 'Repaus (zZz)',
          color:
            'text-slate-600 bg-slate-100 border-slate-300 [.dark_&]:text-slate-300 [.dark_&]:bg-slate-800/70 [.dark_&]:border-slate-600/50 [.gray_&]:text-slate-200 [.gray_&]:bg-slate-700/70 [.gray_&]:border-slate-500',
        };
      case 'speaking':
        return {
          text: 'Răspunde...',
          color:
            'text-sapphire-800 bg-sapphire-100 border-sapphire-300 [.dark_&]:text-cyan-300 [.dark_&]:bg-cyan-950/70 [.dark_&]:border-cyan-500/40 [.gray_&]:text-sky-200 [.gray_&]:bg-sky-900/60 [.gray_&]:border-sky-400/40',
        };
      case 'idle':
      default:
        return {
          text: 'Activ',
          color:
            'text-sapphire-800 bg-sapphire-100 border-sapphire-300 [.dark_&]:text-cyan-300 [.dark_&]:bg-cyan-950/70 [.dark_&]:border-cyan-500/40 [.gray_&]:text-sky-200 [.gray_&]:bg-sky-900/60 [.gray_&]:border-sky-400/40',
        };
    }
  };

  const moodInfo = getMoodInfo();

  return (
    <div className="relative animate-speech-bubble-in z-50 print:hidden">
      {/* SPEECH BUBBLE CONTAINER — Light / Modern Gray (html.gray) / Dark (html.dark) parity */}
      <div
        className={`flex flex-col rounded-3xl border backdrop-blur-2xl overflow-hidden transition-all duration-300
          bg-white/95 border-sapphire-200 text-slate-900 shadow-2xl
          [.gray_&]:bg-slate-800/95 [.gray_&]:border-slate-600 [.gray_&]:text-slate-100
          [.dark_&]:bg-slate-950/95 [.dark_&]:border-emerald-500/40 [.dark_&]:text-slate-100 ${
            isExpanded
              ? 'w-[calc(100vw-2.5rem)] sm:w-[700px] h-[calc(100vh-4rem)] sm:h-[790px] max-h-[92vh]'
              : 'w-[calc(100vw-2.5rem)] sm:w-[500px] h-[570px] max-h-[84vh]'
          }`}
      >
        {/* Top Accent Bar */}
        <div className="h-1 bg-gradient-to-r from-sapphire-600 via-cyan-500 to-emerald-500 shrink-0" />

        {/* HEADER */}
        <div className="px-4 py-2.5 bg-morning-50 [.gray_&]:bg-slate-900/90 [.dark_&]:bg-slate-900/95 border-b border-slate-200 [.gray_&]:border-slate-700 [.dark_&]:border-slate-800 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="relative w-8 h-8 rounded-lg bg-slate-900 border border-emerald-400/80 flex items-center justify-center overflow-hidden shadow-sm shrink-0">
              <svg viewBox="0 0 32 32" className="w-7 h-7">
                <path
                  d="M 8,11 Q 16,5 24,11 L 26,17 L 23,26 L 16,29 L 9,26 L 6,17 Z"
                  fill="#0284c7"
                  stroke="#facc15"
                  strokeWidth="0.8"
                />
                <polygon points="14,6 18,6 17,10 15,10" fill="#facc15" />
                <circle cx="16" cy="8" r="1" fill="#10b981" />
                <polygon points="11,11 21,11 19,14 13,14" fill="#ef4444" />
                <polygon points="9,15 23,15 22,20 16,22 10,20" fill="#020617" stroke="#10b981" strokeWidth="0.6" />
                <line x1="11" y1="18" x2="21" y2="18" stroke="#38bdf8" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
            </div>

            <div className="flex flex-col min-w-0">
              <span className="text-xs font-black tracking-wide text-slate-900 [.gray_&]:text-white [.dark_&]:text-white flex items-center gap-1.5">
                <span className="text-emerald-600 [.dark_&]:text-emerald-400 [.gray_&]:text-emerald-400">ROBI AI</span>
                <span className="text-[10px] px-1.5 py-0.2 rounded bg-sapphire-100 text-sapphire-800 [.dark_&]:bg-slate-800 [.dark_&]:text-cyan-300 [.gray_&]:bg-slate-700 [.gray_&]:text-sky-300 font-mono">
                  READ-ONLY
                </span>
              </span>
              <span className="text-[10px] text-slate-500 [.gray_&]:text-slate-300 [.dark_&]:text-slate-400 truncate">
                Agent Complet Flotă • RO / HU
              </span>
            </div>

            <span
              className={`text-[10px] font-mono px-2 py-0.5 rounded-full border flex items-center gap-1 shrink-0 ${moodInfo.color}`}
            >
              <Volume2 className="w-3 h-3" />
              <span>{moodInfo.text}</span>
            </span>
          </div>

          {/* Action Buttons */}
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => setShowQuickChips((p) => !p)}
              title={showQuickChips ? 'Ascunde sugestiile rapide' : 'Arată sugestiile rapide'}
              className="p-1.5 rounded-lg text-slate-500 hover:text-sapphire-700 hover:bg-slate-200/70 [.gray_&]:text-slate-300 [.gray_&]:hover:bg-slate-700 [.dark_&]:text-slate-400 [.dark_&]:hover:text-cyan-300 [.dark_&]:hover:bg-slate-800 transition-colors"
            >
              {showQuickChips ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={onClearHistory}
              title="Șterge conversația"
              className="p-1.5 rounded-lg text-slate-500 hover:text-sapphire-700 hover:bg-slate-200/70 [.gray_&]:text-slate-300 [.gray_&]:hover:bg-slate-700 [.dark_&]:text-slate-400 [.dark_&]:hover:text-cyan-300 [.dark_&]:hover:bg-slate-800 transition-colors"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setIsExpanded(!isExpanded)}
              title={isExpanded ? 'Micșorează' : 'Extinde fereastra'}
              className="p-1.5 rounded-lg text-slate-500 hover:text-sapphire-700 hover:bg-slate-200/70 [.gray_&]:text-slate-300 [.gray_&]:hover:bg-slate-700 [.dark_&]:text-slate-400 [.dark_&]:hover:text-cyan-300 [.dark_&]:hover:bg-slate-800 transition-colors hidden sm:block"
            >
              {isExpanded ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={onClose}
              title="Închide Robi"
              className="p-1.5 rounded-lg text-slate-500 hover:text-red-600 hover:bg-red-100 [.gray_&]:text-slate-300 [.gray_&]:hover:text-red-300 [.gray_&]:hover:bg-red-900/40 [.dark_&]:text-slate-400 [.dark_&]:hover:text-red-400 [.dark_&]:hover:bg-red-950/50 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* LIVE CLICKABLE KPI STRIP (Aligned with AiService.getQuickKpi) */}
        {kpi && (
          <div className="px-3 py-1.5 bg-slate-50 [.gray_&]:bg-slate-800/80 [.dark_&]:bg-slate-900/75 border-b border-slate-200 [.gray_&]:border-slate-700 [.dark_&]:border-slate-800 flex items-center gap-2 overflow-x-auto no-scrollbar text-[11px] font-mono shrink-0">
            <button
              type="button"
              onClick={() => handleNavigate('/fisa-tehnica')}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white border border-slate-200 hover:border-sapphire-400 text-slate-700 [.gray_&]:bg-slate-700/70 [.gray_&]:border-slate-600 [.gray_&]:text-slate-100 [.dark_&]:bg-slate-900 [.dark_&]:border-slate-700 [.dark_&]:text-slate-200 whitespace-nowrap transition-colors"
              title="Deschide Fișa Tehnică Flotă"
            >
              <Truck className="w-3 h-3 text-sapphire-600 [.dark_&]:text-cyan-400 [.gray_&]:text-sky-400" />
              <span>Flotă:</span>
              <strong className="font-bold text-sapphire-700 [.dark_&]:text-cyan-300 [.gray_&]:text-sky-300">
                {kpi.activeVehicles}/{kpi.totalVehicles}
              </strong>
            </button>

            <button
              type="button"
              onClick={() => handleNavigate('/documente')}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border whitespace-nowrap transition-colors ${
                kpi.expiredDocs > 0
                  ? 'bg-red-50 border-red-300 text-red-800 [.dark_&]:bg-red-950/60 [.dark_&]:border-red-500/50 [.dark_&]:text-red-300 [.gray_&]:bg-red-900/50 [.gray_&]:border-red-500/50 [.gray_&]:text-red-200'
                  : 'bg-white border-slate-200 text-slate-700 [.gray_&]:bg-slate-700/70 [.gray_&]:border-slate-600 [.gray_&]:text-slate-100 [.dark_&]:bg-slate-900 [.dark_&]:border-slate-700 [.dark_&]:text-slate-200'
              }`}
              title="Deschide Documente Flotă"
            >
              <FileWarning className="w-3 h-3" />
              <span>Expirate:</span>
              <strong className="font-bold">{kpi.expiredDocs}</strong>
              {kpi.imminentDocs > 0 && <span className="opacity-80">(+{kpi.imminentDocs} în 30z)</span>}
            </button>

            <button
              type="button"
              onClick={() => handleNavigate('/comenzi-lucru')}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white border border-slate-200 hover:border-sapphire-400 text-slate-700 [.gray_&]:bg-slate-700/70 [.gray_&]:border-slate-600 [.gray_&]:text-slate-100 [.dark_&]:bg-slate-900 [.dark_&]:border-slate-700 [.dark_&]:text-slate-200 whitespace-nowrap transition-colors"
              title="Deschide Comenzi de Lucru"
            >
              <Wrench className="w-3 h-3 text-amber-600 [.dark_&]:text-amber-400 [.gray_&]:text-amber-300" />
              <span>Devize:</span>
              <strong className="font-bold">{kpi.openOrders}</strong>
            </button>

            <button
              type="button"
              onClick={() => handleNavigate('/stocuri?tab=stoc')}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border whitespace-nowrap transition-colors ${
                kpi.lowStockItems > 0
                  ? 'bg-amber-50 border-amber-300 text-amber-900 [.dark_&]:bg-amber-950/60 [.dark_&]:border-amber-500/50 [.dark_&]:text-amber-300 [.gray_&]:bg-amber-900/50 [.gray_&]:border-amber-500/50 [.gray_&]:text-amber-200'
                  : 'bg-white border-slate-200 text-slate-700 [.gray_&]:bg-slate-700/70 [.gray_&]:border-slate-600 [.gray_&]:text-slate-100 [.dark_&]:bg-slate-900 [.dark_&]:border-slate-700 [.dark_&]:text-slate-200'
              }`}
              title="Deschide Stocuri Critice"
            >
              <Package className="w-3 h-3" />
              <span>Stoc critic:</span>
              <strong className="font-bold">{kpi.lowStockItems}</strong>
            </button>
          </div>
        )}

        {/* COLLAPSIBLE PERSONA QUICK-ACTION CHIPS */}
        {showQuickChips && (
          <div className="px-3 py-2 bg-white/90 [.gray_&]:bg-slate-800/90 [.dark_&]:bg-slate-950/80 border-b border-slate-200 [.gray_&]:border-slate-700 [.dark_&]:border-slate-800 flex items-center gap-1.5 overflow-x-auto no-scrollbar shrink-0">
            <Sparkles className="w-3.5 h-3.5 text-sapphire-600 [.dark_&]:text-cyan-400 [.gray_&]:text-sky-400 shrink-0" />
            {visibleChips.map((chip, idx) => (
              <button
                key={idx}
                type="button"
                disabled={isLoading}
                onClick={() => onSendMessage(chip.prompt)}
                className="shrink-0 text-[11px] font-medium px-2.5 py-1 rounded-lg border transition-all disabled:opacity-50
                  bg-slate-50 hover:bg-sapphire-50 border-slate-200 hover:border-sapphire-400 text-slate-700 hover:text-sapphire-900
                  [.gray_&]:bg-slate-700/70 [.gray_&]:hover:bg-slate-700 [.gray_&]:border-slate-600 [.gray_&]:text-slate-100
                  [.dark_&]:bg-slate-900/90 [.dark_&]:hover:bg-cyan-950/60 [.dark_&]:border-slate-800 [.dark_&]:hover:border-cyan-500/50 [.dark_&]:text-slate-200 [.dark_&]:hover:text-cyan-200"
              >
                <span className="opacity-65 mr-1 font-mono text-[10px]">{chip.persona}:</span>
                {chip.label}
              </button>
            ))}
          </div>
        )}

        {/* DIALOGUE BODY */}
        <div className="flex-1 p-4 overflow-y-auto space-y-3.5 bg-morning-100/70 [.gray_&]:bg-slate-900/70 [.dark_&]:bg-slate-950/70">
          {messages.map((msg) => {
            const isAI = msg.sender === 'ai';
            return (
              <div key={msg.id} className={`flex flex-col ${isAI ? 'items-start' : 'items-end'}`}>
                <div className="flex items-center gap-1.5 mb-1 text-[10px] font-mono text-slate-500 [.gray_&]:text-slate-400 [.dark_&]:text-slate-400 px-1">
                  <span
                    className={
                      isAI
                        ? 'text-sapphire-700 [.dark_&]:text-cyan-400 [.gray_&]:text-sky-400 font-bold'
                        : 'text-slate-500 [.gray_&]:text-slate-400 [.dark_&]:text-slate-400'
                    }
                  >
                    {isAI ? 'ROBI' : 'TU'}
                  </span>
                  <span>•</span>
                  <span>{msg.timestamp}</span>
                  {isAI && msg.source === 'offline_engine' && (
                    <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded bg-amber-100 text-amber-900 border border-amber-300 [.dark_&]:bg-amber-950/70 [.dark_&]:text-amber-300 [.dark_&]:border-amber-500/40 [.gray_&]:bg-amber-900/60 [.gray_&]:text-amber-200 text-[9px] font-bold">
                      <WifiOff className="w-2.5 h-2.5" />
                      Mod Offline
                    </span>
                  )}
                  {isAI && msg.source === 'gemini' && (
                    <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded bg-emerald-100 text-emerald-800 border border-emerald-300 [.dark_&]:bg-emerald-950/70 [.dark_&]:text-emerald-300 [.dark_&]:border-emerald-500/40 [.gray_&]:bg-emerald-900/60 [.gray_&]:text-emerald-200 text-[9px] font-bold">
                      <ShieldCheck className="w-2.5 h-2.5" />
                      Gemini Live
                    </span>
                  )}
                </div>

                <div
                  className={`max-w-[94%] sm:max-w-[90%] rounded-2xl p-3.5 shadow-sm ${
                    isAI
                      ? 'bg-white border border-slate-200 text-slate-800 [.gray_&]:bg-slate-800/95 [.gray_&]:border-slate-600 [.gray_&]:text-slate-100 [.dark_&]:bg-slate-900/95 [.dark_&]:border-slate-800 [.dark_&]:text-slate-100 rounded-tl-sm'
                      : 'bg-sapphire-600 text-white rounded-tr-sm border border-sapphire-500/40'
                  }`}
                >
                  {isAI ? (
                    <SafeMarkdownContent text={msg.text} onNavigate={handleNavigate} />
                  ) : (
                    <p className="text-[13px] leading-relaxed whitespace-pre-wrap">{msg.text}</p>
                  )}

                  {/* Transparency Footer: consulted read-only tools + latency */}
                  {isAI && ((msg.toolsUsed && msg.toolsUsed.length > 0) || typeof msg.durationMs === 'number') && (
                    <div className="mt-2.5 pt-2 border-t border-slate-200/80 [.gray_&]:border-slate-700 [.dark_&]:border-slate-800 flex flex-wrap items-center gap-1.5 text-[10px] font-mono text-slate-500 [.gray_&]:text-slate-400 [.dark_&]:text-slate-400">
                      {msg.toolsUsed && msg.toolsUsed.length > 0 && (
                        <>
                          <Database className="w-3 h-3 shrink-0 text-sapphire-600 [.dark_&]:text-cyan-400 [.gray_&]:text-sky-400" />
                          {msg.toolsUsed.map((t) => (
                            <span
                              key={t}
                              className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 [.gray_&]:bg-slate-700 [.gray_&]:text-slate-200 [.dark_&]:bg-slate-800 [.dark_&]:text-slate-300"
                            >
                              {TOOL_LABELS_RO[t] || t}
                            </span>
                          ))}
                        </>
                      )}
                      {typeof msg.durationMs === 'number' && (
                        <span className="ml-auto opacity-80">{(msg.durationMs / 1000).toFixed(1)}s</span>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}

          {/* Live Streaming Status Wave */}
          {isLoading && (
            <div className="flex flex-col items-start">
              <div className="flex items-center gap-1.5 mb-1 text-[10px] font-mono text-sapphire-700 [.dark_&]:text-cyan-400 [.gray_&]:text-sky-400 px-1">
                <span>ROBI ANALIZEAZĂ</span>
                <span className="animate-ping">•</span>
              </div>
              <div className="rounded-2xl rounded-tl-sm p-3 bg-white border border-sapphire-300 text-slate-800 [.gray_&]:bg-slate-800 [.gray_&]:border-sky-500/40 [.gray_&]:text-slate-100 [.dark_&]:bg-slate-900/95 [.dark_&]:border-cyan-500/40 [.dark_&]:text-slate-100 flex items-center gap-3 shadow-sm">
                <div className="flex gap-1">
                  <span className="w-2 h-2 rounded-full bg-sapphire-500 [.dark_&]:bg-cyan-400 animate-bounce" style={{ animationDelay: '0ms' }} />
                  <span className="w-2 h-2 rounded-full bg-sapphire-500 [.dark_&]:bg-cyan-400 animate-bounce" style={{ animationDelay: '150ms' }} />
                  <span className="w-2 h-2 rounded-full bg-sapphire-500 [.dark_&]:bg-cyan-400 animate-bounce" style={{ animationDelay: '300ms' }} />
                </div>
                <span className="text-xs font-mono text-sapphire-700 [.dark_&]:text-cyan-300 [.gray_&]:text-sky-300">
                  {statusMessage || 'Robi consultă baza de date a flotei...'}
                </span>
              </div>
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>

        {/* INPUT FORM */}
        <form
          onSubmit={handleSubmit}
          className="p-3 bg-white [.gray_&]:bg-slate-900/95 [.dark_&]:bg-slate-950 border-t border-slate-200 [.gray_&]:border-slate-700 [.dark_&]:border-slate-800 flex items-end gap-2 shrink-0"
        >
          <div className="flex-1 relative">
            <textarea
              ref={inputRef}
              rows={2}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Întreabă în română sau maghiară (vehicule, stocuri, anvelope, fluide, costuri, motorină)..."
              className="w-full rounded-xl px-3.5 py-2 text-sm resize-none font-sans focus:outline-none focus:ring-2
                bg-slate-50 border border-slate-300 text-slate-900 placeholder-slate-400 focus:border-sapphire-500 focus:ring-sapphire-500/30
                [.gray_&]:bg-slate-800 [.gray_&]:border-slate-600 [.gray_&]:text-slate-100 [.gray_&]:placeholder-slate-400 [.gray_&]:focus:border-sky-400
                [.dark_&]:bg-slate-900 [.dark_&]:border-slate-700 [.dark_&]:text-slate-100 [.dark_&]:placeholder-slate-400 [.dark_&]:focus:border-cyan-400"
            />
          </div>
          <button
            type="submit"
            disabled={!input.trim() || isLoading}
            aria-label="Trimite mesaj lui Robi"
            className="h-11 w-11 rounded-xl bg-gradient-to-tr from-sapphire-600 via-teal-600 to-emerald-500 text-white flex items-center justify-center shadow-md hover:opacity-95 active:scale-95 transition-all disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
          >
            <Send className="w-4 h-4 text-white" />
          </button>
        </form>
      </div>
    </div>
  );
}
