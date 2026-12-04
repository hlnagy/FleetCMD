export type RobotMood =
  | 'idle'
  | 'thinking'
  | 'bored'
  | 'analyzing'
  | 'alert'
  | 'happy'
  | 'speaking';

export interface FleetQuickKpi {
  totalVehicles: number;
  activeVehicles: number;
  expiredDocs: number;
  imminentDocs: number;
  openOrders: number;
  lowStockItems: number;
}

export interface ChatMessage {
  id: string;
  sender: 'ai' | 'user';
  text: string;
  timestamp: string;
  source?: 'gemini' | 'offline_engine' | 'rbac_refusal' | 'system';
  model?: string;
  toolsUsed?: string[];
  durationMs?: number;
  isStreaming?: boolean;
}

export type AiStreamEvent =
  | { type: 'status'; message: string; tool?: string }
  | { type: 'delta'; text: string }
  | {
      type: 'done';
      payload: {
        reply: string;
        source: 'gemini' | 'offline_engine' | 'rbac_refusal';
        model: string;
        fallbackUsed: boolean;
        toolsUsed: string[];
        mood: 'idle' | 'happy' | 'alert' | 'speaking';
        kpi?: FleetQuickKpi;
        timestamp: string;
        durationMs: number;
        abortedByBudget?: boolean;
      };
    }
  | { type: 'error'; message: string };
