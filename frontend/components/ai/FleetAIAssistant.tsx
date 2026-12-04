"use client";

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { usePathname } from 'next/navigation';
import TransformerRobi from './TransformerRobi';
import RobiSpeechBubble from './RobiSpeechBubble';
import { AiStreamEvent, ChatMessage, FleetQuickKpi, RobotMood } from './types';
import { API_BASE_URL } from '@/lib/api';
import { useAuth } from '@/lib/AuthContext';

function buildInitialWelcome(userRole?: string): ChatMessage {
  const canSeeEFactura = !userRole || userRole === 'ADMIN' || userRole === 'OPERATOR';
  return {
    id: 'welcome-1',
    sender: 'ai',
    source: 'system',
    text: `### 🤖 Bună! Sunt Robi, agentul tău AI read-only pentru FleetCMD.

Am acces live, strictly read-only, la toate modulele autorizate: flotă & contoare KM/mTH, documente, alerte, depozite (stoc disponibil real minus rezervări), anvelope & axe, uleiuri/filtre, devize, jurnal atelier, garanții${canSeeEFactura ? ', e-Factura' : ''} și motorină.

- **Bilingv RO / HU:** Scrie-mi în română sau maghiară!
- **Alege o sugestie rapidă de sus** sau pune-mi orice întrebare concretă despre flotă.`,
    timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
  };
}

export default function FleetAIAssistant() {
  const { user, token } = useAuth();
  const pathname = usePathname();
  const [isOpen, setIsOpen] = useState(false);
  const [mood, setMood] = useState<RobotMood>('idle');
  const [isLoading, setIsLoading] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string>('');
  const [kpi, setKpi] = useState<FleetQuickKpi | null>(null);
  const [unreadCount, setUnreadCount] = useState(0);

  const [messages, setMessages] = useState<ChatMessage[]>(() => [buildInitialWelcome(user?.rol)]);
  const historyStorageKey = user?.id ? `fleet_ai_robi_history_${user.id}` : 'fleet_ai_robi_history_anon';

  // Draggable position, Physics throwing & Mini Collapsed state
  const [position, setPosition] = useState<{ x: number; y: number } | null>(null);
  const [isMini, setIsMini] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [isBouncing, setIsBouncing] = useState(false);
  const [mounted, setMounted] = useState(false);

  const dragRef = useRef<{
    startX: number;
    startY: number;
    initialPosX: number;
    initialPosY: number;
    hasMoved: boolean;
  }>({ startX: 0, startY: 0, initialPosX: 0, initialPosY: 0, hasMoved: false });

  const clickTimerRef = useRef<NodeJS.Timeout | null>(null);
  const lastClickTimeRef = useRef<number>(0);
  const physicsAnimRef = useRef<number | null>(null);
  const velocityHistoryRef = useRef<{ x: number; y: number; time: number }[]>([]);
  const idleTimerRef = useRef<NodeJS.Timeout | null>(null);

  // Restore per-user sessionStorage conversation history on user login/mount
  useEffect(() => {
    if (typeof window === 'undefined' || !user?.id) return;
    try {
      const saved = sessionStorage.getItem(historyStorageKey);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          setMessages(parsed);
          return;
        }
      }
    } catch {}
    setMessages([buildInitialWelcome(user?.rol)]);
  }, [historyStorageKey, user?.id, user?.rol]);

  // Persist conversation in browser sessionStorage (zero DB writes)
  useEffect(() => {
    if (typeof window === 'undefined' || !user?.id) return;
    try {
      const compact = messages.filter((m) => !m.isStreaming).slice(-24);
      sessionStorage.setItem(historyStorageKey, JSON.stringify(compact));
    } catch {}
  }, [messages, historyStorageKey, user?.id]);

  // Load saved position & mini state from localStorage on mount
  useEffect(() => {
    setMounted(true);
    try {
      const savedMini = localStorage.getItem('fleet_ai_robi_mini');
      const initialMini = savedMini !== null ? JSON.parse(savedMini) : false;
      setIsMini(initialMini);

      const botSize = initialMini ? 44 : 80;
      const margin = 12;

      const savedPos = localStorage.getItem('fleet_ai_robi_pos');
      if (savedPos) {
        const parsed = JSON.parse(savedPos);
        if (typeof parsed?.x === 'number' && typeof parsed?.y === 'number') {
          const clampedX = Math.min(Math.max(margin, parsed.x), window.innerWidth - botSize - margin);
          const clampedY = Math.min(Math.max(margin, parsed.y), window.innerHeight - botSize - margin);
          setPosition({ x: clampedX, y: clampedY });
          return;
        }
      }

      setPosition({
        x: Math.max(margin, window.innerWidth - botSize - 24),
        y: Math.max(margin, window.innerHeight - botSize - 24),
      });
    } catch (e) {
      console.warn('Failed to load Robi position from localStorage', e);
    }
  }, []);

  // Keep bot strictly inside viewport on window resize
  useEffect(() => {
    const handleResize = () => {
      setPosition((prev) => {
        if (!prev) return null;
        const botSize = isMini ? 44 : 80;
        const margin = 12;
        const clampedX = Math.min(Math.max(margin, prev.x), window.innerWidth - botSize - margin);
        const clampedY = Math.min(Math.max(margin, prev.y), window.innerHeight - botSize - margin);
        return { x: clampedX, y: clampedY };
      });
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [isMini]);

  const resetIdleTimer = useCallback(() => {
    if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
    setMood((prev) => (prev === 'bored' ? 'idle' : prev));
    idleTimerRef.current = setTimeout(() => {
      setIsLoading((loadingNow) => {
        if (!loadingNow) setMood('bored');
        return loadingNow;
      });
    }, 28000);
  }, []);

  useEffect(() => {
    resetIdleTimer();
    const handleActivity = () => resetIdleTimer();
    window.addEventListener('mousemove', handleActivity);
    window.addEventListener('keydown', handleActivity);
    return () => {
      if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
      window.removeEventListener('mousemove', handleActivity);
      window.removeEventListener('keydown', handleActivity);
    };
  }, [resetIdleTimer]);

  const getAuthHeaders = useCallback((): Record<string, string> => {
    const activeToken =
      token || (typeof window !== 'undefined' ? localStorage.getItem('fleetcmd_token') : null);
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (activeToken && activeToken !== 'local-token') {
      headers['Authorization'] = `Bearer ${activeToken}`;
    }
    return headers;
  }, [token]);

  const fetchKpi = useCallback(async () => {
    if (!user || user.rol === 'COMBUSTIBIL') return;
    try {
      const res = await fetch(`${API_BASE_URL}/ai/fleet-kpi`, {
        headers: getAuthHeaders(),
      });
      if (res.ok) {
        const data: FleetQuickKpi = await res.json();
        setKpi(data);
        if (data.expiredDocs > 0) {
          setUnreadCount(data.expiredDocs);
        }
      }
    } catch (err) {
      console.warn('Fleet AI: Failed to load quick KPI', err);
    }
  }, [user, getAuthHeaders]);

  useEffect(() => {
    fetchKpi();
  }, [fetchKpi]);

  const handleToggle = () => {
    resetIdleTimer();
    if (!isOpen) {
      setIsOpen(true);
      setMood('happy');
      setUnreadCount(0);
      fetchKpi();
      setTimeout(() => setMood('idle'), 1500);
    } else {
      setIsOpen(false);
      setMood('idle');
    }
  };

  const applyFinalMood = (replyText: string, explicitMood?: string) => {
    if (
      explicitMood === 'alert' ||
      replyText.includes('[LEJÁRT]') ||
      replyText.includes('[KRITIKUS]') ||
      replyText.includes('[EXPIRAT]') ||
      replyText.includes('[CRITIC]')
    ) {
      setMood('alert');
      setTimeout(() => setMood('speaking'), 1800);
      setTimeout(() => setMood('idle'), 4500);
    } else {
      setMood('speaking');
      setTimeout(() => setMood('happy'), 1800);
      setTimeout(() => setMood('idle'), 3500);
    }
  };

  const handleSendMessage = async (text: string) => {
    resetIdleTimer();
    const nowLabel = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const userMsg: ChatMessage = {
      id: `usr-${Date.now()}`,
      sender: 'user',
      text,
      timestamp: nowLabel,
    };

    const newHistory = [...messages, userMsg];
    setMessages(newHistory);
    setIsLoading(true);
    setStatusMessage('Inițializez analiza flotei...');
    setMood('thinking');

    const moodTimeout = setTimeout(() => setMood('analyzing'), 900);

    const historyPayload = newHistory
      .filter((m) => m.id !== 'welcome-1' && !m.isStreaming)
      .slice(-12)
      .map((m) => ({
        role: m.sender === 'user' ? ('user' as const) : ('model' as const),
        content: m.text,
      }));

    const requestBody = JSON.stringify({
      message: text,
      history: historyPayload,
      currentRoute: pathname || '/',
    });

    const streamMsgId = `ai-${Date.now()}`;
    let streamSucceeded = false;

    try {
      // 1. Attempt SSE streaming via POST /ai/chat/stream (keeps Authorization Bearer in header)
      const streamRes = await fetch(`${API_BASE_URL}/ai/chat/stream`, {
        method: 'POST',
        headers: {
          ...getAuthHeaders(),
          Accept: 'text/event-stream',
        },
        body: requestBody,
      });

      clearTimeout(moodTimeout);

      if (streamRes.status === 401) {
        throw new Error('HTTP_401');
      }
      if (streamRes.status === 403) {
        throw new Error('HTTP_403');
      }

      const contentType = streamRes.headers.get('content-type') || '';
      if (streamRes.ok && contentType.includes('text/event-stream') && streamRes.body) {
        const reader = streamRes.body.getReader();
        const decoder = new TextDecoder('utf-8');
        let buffer = '';
        let accumulatedText = '';
        let createdBubble = false;

        const processEvent = (evt: AiStreamEvent) => {
          if (evt.type === 'status') {
            setStatusMessage(evt.message);
            setMood('analyzing');
          } else if (evt.type === 'delta') {
            accumulatedText += evt.text;
            setMood('speaking');
            if (!createdBubble) {
              createdBubble = true;
              setMessages((prev) => [
                ...prev,
                {
                  id: streamMsgId,
                  sender: 'ai',
                  text: accumulatedText,
                  timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
                  isStreaming: true,
                },
              ]);
            } else {
              setMessages((prev) =>
                prev.map((m) => (m.id === streamMsgId ? { ...m, text: accumulatedText } : m)),
              );
            }
          } else if (evt.type === 'done') {
            streamSucceeded = true;
            const p = evt.payload;
            if (p.kpi) setKpi(p.kpi);
            const finalText = p.reply || accumulatedText || 'Nu am putut genera un răspuns.';
            applyFinalMood(finalText, p.mood);

            const finalizedMsg: ChatMessage = {
              id: streamMsgId,
              sender: 'ai',
              text: finalText,
              timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
              source: p.source,
              model: p.model,
              toolsUsed: p.toolsUsed,
              durationMs: p.durationMs,
              isStreaming: false,
            };

            setMessages((prev) =>
              createdBubble
                ? prev.map((m) => (m.id === streamMsgId ? finalizedMsg : m))
                : [...prev, finalizedMsg],
            );
          } else if (evt.type === 'error') {
            throw new Error(evt.message || 'STREAM_ERROR');
          }
        };

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split('\n\n');
          buffer = frames.pop() || '';
          for (const frame of frames) {
            const dataLines = frame
              .split('\n')
              .filter((l) => l.startsWith('data:'))
              .map((l) => l.slice(5).trim());
            if (dataLines.length === 0) continue;
            try {
              const parsed = JSON.parse(dataLines.join('\n')) as AiStreamEvent;
              processEvent(parsed);
            } catch {}
          }
        }
      }

      // 2. Clean automatic fallback to non-streaming JSON POST /ai/chat if SSE was buffered/unavailable
      if (!streamSucceeded) {
        setStatusMessage('Se finalizează răspunsul JSON...');
        const res = await fetch(`${API_BASE_URL}/ai/chat`, {
          method: 'POST',
          headers: getAuthHeaders(),
          body: requestBody,
        });

        if (res.status === 401) throw new Error('HTTP_401');
        if (res.status === 403) throw new Error('HTTP_403');
        if (!res.ok) throw new Error(`HTTP ${res.status}`);

        const data = await res.json();
        const aiReply =
          data.reply || data.answer || data.text || data.message || 'Nu am putut procesa răspunsul.';
        if (data.kpi) setKpi(data.kpi);
        applyFinalMood(aiReply, data.mood);

        setMessages((prev) => [
          ...prev.filter((m) => m.id !== streamMsgId),
          {
            id: streamMsgId,
            sender: 'ai',
            text: aiReply,
            timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            source: data.source,
            model: data.model,
            toolsUsed: data.toolsUsed,
            durationMs: data.durationMs,
            isStreaming: false,
          },
        ]);
      }
    } catch (err: any) {
      clearTimeout(moodTimeout);
      setMood('alert');

      let errorText =
        '⚠️ Nu am putut stabili conexiunea cu serverul Robi AI. Te rog încearcă din nou în câteva secunde!';
      if (err?.message === 'HTTP_401') {
        errorText = '🔒 Sesiunea ta a expirat. Te rog autentifică-te din nou pentru a utiliza Robi AI.';
      } else if (err?.message === 'HTTP_403') {
        errorText = '🚫 Contul curent nu are permisiune de acces la asistentul Robi AI.';
      }

      setMessages((prev) => [
        ...prev.filter((m) => m.id !== streamMsgId),
        {
          id: `err-${Date.now()}`,
          sender: 'ai',
          text: errorText,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          source: 'system',
        },
      ]);
      setTimeout(() => setMood('idle'), 3000);
    } finally {
      setIsLoading(false);
      setStatusMessage('');
      resetIdleTimer();
    }
  };

  const handleClearHistory = () => {
    resetIdleTimer();
    const cleared: ChatMessage[] = [
      {
        id: `clear-${Date.now()}`,
        sender: 'ai',
        source: 'system',
        text: '🧹 Istoricul conversației a fost șters. Cu ce te pot ajuta legat de flotă?',
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      },
    ];
    setMessages(cleared);
    try {
      sessionStorage.setItem(historyStorageKey, JSON.stringify(cleared));
    } catch {}
    setMood('happy');
    setTimeout(() => setMood('idle'), 1500);
  };

  const toggleMini = () => {
    setIsMini((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('fleet_ai_robi_mini', JSON.stringify(next));
      } catch {}
      setMood('happy');
      setTimeout(() => setMood('idle'), 1200);
      return next;
    });
  };

  const stopPhysics = () => {
    if (physicsAnimRef.current) {
      cancelAnimationFrame(physicsAnimRef.current);
      physicsAnimRef.current = null;
    }
    setIsBouncing(false);
  };

  const handleDoubleClick = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    stopPhysics();
    if (clickTimerRef.current) {
      clearTimeout(clickTimerRef.current);
      clickTimerRef.current = null;
    }
    lastClickTimeRef.current = 0;
    toggleMini();
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    stopPhysics();

    const botSize = isMini ? 40 : 80;
    const currentPos = position || {
      x: window.innerWidth - botSize - 24,
      y: window.innerHeight - botSize - 24,
    };

    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      initialPosX: currentPos.x,
      initialPosY: currentPos.y,
      hasMoved: false,
    };

    velocityHistoryRef.current = [{ x: e.clientX, y: e.clientY, time: performance.now() }];

    const handlePointerMove = (ev: PointerEvent) => {
      const deltaX = ev.clientX - dragRef.current.startX;
      const deltaY = ev.clientY - dragRef.current.startY;
      const now = performance.now();
      velocityHistoryRef.current.push({ x: ev.clientX, y: ev.clientY, time: now });
      if (velocityHistoryRef.current.length > 5) velocityHistoryRef.current.shift();

      if (!dragRef.current.hasMoved && (Math.abs(deltaX) > 4 || Math.abs(deltaY) > 4)) {
        dragRef.current.hasMoved = true;
        setIsDragging(true);
      }

      if (dragRef.current.hasMoved) {
        const margin = 10;
        const maxX = Math.max(margin, window.innerWidth - botSize - margin);
        const maxY = Math.max(margin, window.innerHeight - botSize - margin);
        setPosition({
          x: Math.min(Math.max(margin, dragRef.current.initialPosX + deltaX), maxX),
          y: Math.min(Math.max(margin, dragRef.current.initialPosY + deltaY), maxY),
        });
      }
    };

    const handlePointerUp = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);

      if (dragRef.current.hasMoved) {
        setIsDragging(false);
        const hist = velocityHistoryRef.current;
        let vx = 0;
        let vy = 0;
        if (hist.length >= 2) {
          const oldest = hist[0];
          const newest = hist[hist.length - 1];
          const dt = Math.max(1, newest.time - oldest.time);
          vx = ((newest.x - oldest.x) / dt) * 16;
          vy = ((newest.y - oldest.y) / dt) * 16;
        }
        const throwSpeed = Math.hypot(vx, vy);

        if (throwSpeed > 2.2) {
          const maxSpeed = 36;
          if (throwSpeed > maxSpeed) {
            vx = (vx / throwSpeed) * maxSpeed;
            vy = (vy / throwSpeed) * maxSpeed;
          }
          setIsBouncing(true);
          setMood('happy');

          let curX = dragRef.current.initialPosX + (ev.clientX - dragRef.current.startX);
          let curY = dragRef.current.initialPosY + (ev.clientY - dragRef.current.startY);
          let curVx = vx;
          let curVy = vy;

          const step = () => {
            const margin = 10;
            const maxX = Math.max(margin, window.innerWidth - botSize - margin);
            const maxY = Math.max(margin, window.innerHeight - botSize - margin);

            curX += curVx;
            curY += curVy;
            curVx *= 0.965;
            curVy *= 0.965;

            const bounceRestitution = 0.76;
            if (curX <= margin) {
              curX = margin;
              curVx = -curVx * bounceRestitution;
            } else if (curX >= maxX) {
              curX = maxX;
              curVx = -curVx * bounceRestitution;
            }
            if (curY <= margin) {
              curY = margin;
              curVy = -curVy * bounceRestitution;
            } else if (curY >= maxY) {
              curY = maxY;
              curVy = -curVy * bounceRestitution;
            }

            setPosition({ x: curX, y: curY });
            if (Math.hypot(curVx, curVy) > 0.25) {
              physicsAnimRef.current = requestAnimationFrame(step);
            } else {
              setIsBouncing(false);
              setMood('idle');
              const finalPos = { x: curX, y: curY };
              setPosition(finalPos);
              try {
                localStorage.setItem('fleet_ai_robi_pos', JSON.stringify(finalPos));
              } catch {}
            }
          };
          physicsAnimRef.current = requestAnimationFrame(step);
          return;
        }

        const margin = 10;
        const deltaX = ev.clientX - dragRef.current.startX;
        const deltaY = ev.clientY - dragRef.current.startY;
        const maxX = Math.max(margin, window.innerWidth - botSize - margin);
        const maxY = Math.max(margin, window.innerHeight - botSize - margin);
        const finalPos = {
          x: Math.min(Math.max(margin, dragRef.current.initialPosX + deltaX), maxX),
          y: Math.min(Math.max(margin, dragRef.current.initialPosY + deltaY), maxY),
        };
        setPosition(finalPos);
        try {
          localStorage.setItem('fleet_ai_robi_pos', JSON.stringify(finalPos));
        } catch {}
        return;
      }

      const clickNow = Date.now();
      if (clickNow - lastClickTimeRef.current < 420) {
        if (clickTimerRef.current) {
          clearTimeout(clickTimerRef.current);
          clickTimerRef.current = null;
        }
        lastClickTimeRef.current = 0;
        toggleMini();
      } else {
        lastClickTimeRef.current = clickNow;
        clickTimerRef.current = setTimeout(() => {
          clickTimerRef.current = null;
          lastClickTimeRef.current = 0;
          handleToggle();
        }, 340);
      }
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
  };

  const getBubbleStyle = (): React.CSSProperties => {
    if (!mounted || !position) {
      return { position: 'fixed', bottom: '100px', right: '24px', zIndex: 50 };
    }
    const bubbleWidth = typeof window !== 'undefined' ? Math.min(500, window.innerWidth - 24) : 500;
    const bubbleHeight = typeof window !== 'undefined' ? Math.min(570, window.innerHeight - 24) : 570;
    const botSize = isMini ? 40 : 80;
    const margin = 12;

    let x = position.x > window.innerWidth / 2 ? position.x - bubbleWidth - margin : position.x + botSize + margin;
    let y = position.y > window.innerHeight / 2 ? position.y - bubbleHeight + botSize : position.y;

    const clampedX = Math.min(Math.max(margin, x), window.innerWidth - bubbleWidth - margin);
    const clampedY = Math.min(Math.max(margin, y), window.innerHeight - bubbleHeight - margin);

    return { position: 'fixed', left: `${clampedX}px`, top: `${clampedY}px`, zIndex: 50 };
  };

  return (
    <>
      {isOpen && (
        <div style={getBubbleStyle()}>
          <RobiSpeechBubble
            messages={messages}
            mood={mood}
            isLoading={isLoading}
            statusMessage={statusMessage}
            kpi={kpi}
            userRole={user?.rol}
            onSendMessage={handleSendMessage}
            onClearHistory={handleClearHistory}
            onClose={() => handleToggle()}
          />
        </div>
      )}

      <div
        className={`fixed z-50 flex items-center justify-center select-none print:hidden ${
          isDragging
            ? 'cursor-grabbing transition-none'
            : isBouncing
            ? 'cursor-grab transition-none'
            : 'cursor-grab transition-all duration-500 ease-[cubic-bezier(0.34,1.56,0.64,1)]'
        }`}
        style={
          mounted && position
            ? { left: `${position.x}px`, top: `${position.y}px`, touchAction: 'none' }
            : { right: '24px', bottom: '24px', touchAction: 'none' }
        }
        onPointerDown={handlePointerDown}
        onDoubleClick={handleDoubleClick}
      >
        <TransformerRobi
          isOpen={isOpen}
          mood={mood}
          onToggle={() => {}}
          onDoubleClick={handleDoubleClick}
          unreadCount={unreadCount}
          isMini={isMini}
        />
      </div>
    </>
  );
}
