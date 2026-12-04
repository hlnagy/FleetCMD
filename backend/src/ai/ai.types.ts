export type FleetUserRole = 'ADMIN' | 'OPERATOR' | 'VIEWER' | 'COMBUSTIBIL';

export interface AiUserContext {
  sub: string;
  username?: string;
  rol: FleetUserRole | string;
  nume: string;
}

export interface ChatHistoryItem {
  role: 'user' | 'model';
  content: string;
}

export interface AiChatRequest {
  message: string;
  history?: ChatHistoryItem[];
  currentRoute?: string;
}

export interface ToolExecutionLog {
  name: string;
  durationMs: number;
  ok: boolean;
  error?: string;
}

export interface FleetQuickKpi {
  totalVehicles: number;
  activeVehicles: number;
  expiredDocs: number;
  imminentDocs: number;
  openOrders: number;
  lowStockItems: number;
}

export interface AiChatResponse {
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
}

export type AiStreamEvent =
  | { type: 'status'; message: string; tool?: string }
  | { type: 'delta'; text: string }
  | { type: 'done'; payload: AiChatResponse }
  | { type: 'error'; message: string };

export interface ToolDeclarationSpec {
  name: string;
  description: string;
  parameters: {
    type: 'OBJECT';
    properties: Record<string, any>;
    required?: string[];
  };
}

export interface LlmFunctionCall {
  id?: string;
  name: string;
  args: Record<string, any>;
}

export interface LlmTurnResult {
  text: string;
  functionCalls: LlmFunctionCall[];
  rawModelParts?: any[];
  modelUsed: string;
  fallbackUsed: boolean;
  promptTokens?: number;
  outputTokens?: number;
}
