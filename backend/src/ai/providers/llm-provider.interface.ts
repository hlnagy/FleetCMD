import { LlmTurnResult, ToolDeclarationSpec } from '../ai.types';

export interface LlmGenerateTurnParams {
  systemPrompt: string;
  contents: any[];
  tools: ToolDeclarationSpec[];
  disableTools?: boolean;
  temperature?: number;
  maxOutputTokens?: number;
  signal?: AbortSignal;
  turnTimeoutMs?: number;
}

export interface LlmProviderMetadata {
  provider: string;
  primaryModel: string;
  fallbackModel: string;
  configured: boolean;
}

export interface LlmProviderAdapter {
  isConfigured(): boolean;
  getMetadata(): LlmProviderMetadata;
  generateTurn(params: LlmGenerateTurnParams): Promise<LlmTurnResult>;
}
