import { Injectable } from '@nestjs/common';
import { FunctionCallingConfigMode, GoogleGenAI } from '@google/genai';
import { LlmFunctionCall, LlmTurnResult, ToolDeclarationSpec } from '../ai.types';
import {
  LlmGenerateTurnParams,
  LlmProviderAdapter,
  LlmProviderMetadata,
} from './llm-provider.interface';

const DEFAULT_PRIMARY_MODEL = 'gemini-3.5-flash-lite';
const DEFAULT_FALLBACK_MODEL = 'gemini-3.1-flash-lite';
const DEFAULT_TERTIARY_MODEL = 'gemini-3.5-flash';
const QUOTA_COOLDOWN_MS = 10 * 60 * 1000; // 10 min skip when a model hits 429 RESOURCE_EXHAUSTED
const TRANSIENT_503_COOLDOWN_MS = 30 * 1000; // 30 sec short backoff on temporary 503 high-demand spikes

function mapSchemaTypeToSdk(schema: any): any {
  if (!schema || typeof schema !== 'object') return schema;
  if (Array.isArray(schema)) return schema.map(mapSchemaTypeToSdk);

  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(schema)) {
    if (k === 'properties' && v && typeof v === 'object') {
      const props: Record<string, any> = {};
      for (const [pk, pv] of Object.entries(v as Record<string, any>)) {
        props[pk] = mapSchemaTypeToSdk(pv);
      }
      out.properties = props;
    } else if (k === 'items' && v && typeof v === 'object') {
      out.items = mapSchemaTypeToSdk(v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

function createTurnAbortSignal(
  parentSignal?: AbortSignal,
  timeoutMs = 15000,
): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new Error(`LLM turn timeout (${timeoutMs}ms)`));
  }, timeoutMs);

  const onParentAbort = () => {
    controller.abort(parentSignal?.reason || new Error('Parent deadline exceeded'));
  };

  if (parentSignal) {
    if (parentSignal.aborted) {
      onParentAbort();
    } else {
      parentSignal.addEventListener('abort', onParentAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      if (parentSignal) {
        parentSignal.removeEventListener('abort', onParentAbort);
      }
    },
  };
}

@Injectable()
export class GeminiProviderAdapter implements LlmProviderAdapter {
  private client: GoogleGenAI | null = null;
  private cachedKey = '';
  private readonly modelCooldownUntil = new Map<string, number>();

  private getApiKey(): string {
    return (process.env.GEMINI_API_KEY || '').trim();
  }

  private getPrimaryModel(): string {
    return (process.env.AI_MODEL_PRIMARY || DEFAULT_PRIMARY_MODEL).trim() || DEFAULT_PRIMARY_MODEL;
  }

  private getFallbackModel(): string {
    return (process.env.AI_MODEL_FALLBACK || DEFAULT_FALLBACK_MODEL).trim() || DEFAULT_FALLBACK_MODEL;
  }

  private getModelCandidates(): string[] {
    const ordered = [this.getPrimaryModel(), this.getFallbackModel(), DEFAULT_TERTIARY_MODEL].filter(Boolean);
    const unique = Array.from(new Set(ordered));
    const now = Date.now();
    const healthy = unique.filter((m) => (this.modelCooldownUntil.get(m) || 0) <= now);
    return healthy.length > 0 ? healthy : unique;
  }

  isConfigured(): boolean {
    return this.getApiKey().length > 0;
  }

  getMetadata(): LlmProviderMetadata {
    return {
      provider: 'gemini',
      primaryModel: this.getPrimaryModel(),
      fallbackModel: this.getFallbackModel(),
      configured: this.isConfigured(),
    };
  }

  private getClient(): GoogleGenAI {
    const key = this.getApiKey();
    if (!key) {
      throw new Error('GEMINI_API_KEY lipsește din mediul de execuție.');
    }
    if (!this.client || this.cachedKey !== key) {
      this.client = new GoogleGenAI({ apiKey: key });
      this.cachedKey = key;
    }
    return this.client;
  }

  private buildToolsConfig(tools: ToolDeclarationSpec[], disableTools?: boolean) {
    if (!tools || tools.length === 0) {
      return { tools: undefined, toolConfig: undefined };
    }

    const mappedTools = [
      {
        functionDeclarations: tools.map((t) => ({
          name: t.name,
          description: t.description,
          parameters: mapSchemaTypeToSdk(t.parameters),
        })),
      },
    ];

    if (disableTools) {
      // Gemini requires `tools` declarations to remain attached so `mode: NONE` is enforced cleanly
      // when prior turns in `contents` contain functionCall / functionResponse parts.
      return {
        tools: mappedTools,
        toolConfig: {
          functionCallingConfig: {
            mode: FunctionCallingConfigMode.NONE,
          },
        },
      };
    }

    return {
      tools: mappedTools,
      toolConfig: {
        functionCallingConfig: {
          mode: FunctionCallingConfigMode.AUTO,
        },
      },
    };
  }

  private async invokeSingleModel(
    modelName: string,
    params: LlmGenerateTurnParams,
    fallbackUsed: boolean,
  ): Promise<LlmTurnResult> {
    const ai = this.getClient();
    const { tools, toolConfig } = this.buildToolsConfig(params.tools, params.disableTools);
    const { signal, cleanup } = createTurnAbortSignal(params.signal, params.turnTimeoutMs || 15000);

    try {
      const response: any = await ai.models.generateContent({
        model: modelName,
        contents: params.contents,
        config: {
          systemInstruction: params.systemPrompt,
          temperature: params.temperature ?? 0.15,
          maxOutputTokens: params.maxOutputTokens ?? 3072,
          ...(tools ? { tools } : {}),
          toolConfig,
          abortSignal: signal,
        },
      });

      const candidate = response?.candidates?.[0];
      const parts: any[] = candidate?.content?.parts || [];

      const textParts = parts
        .filter((p) => typeof p?.text === 'string' && !p?.thought)
        .map((p) => p.text);

      // Extract ALL parallel function calls from this candidate turn (not just .find()!)
      const functionCalls: LlmFunctionCall[] = parts
        .filter((p) => p && p.functionCall && typeof p.functionCall.name === 'string')
        .map((p) => ({
          id: p.functionCall.id,
          name: p.functionCall.name,
          args: (p.functionCall.args && typeof p.functionCall.args === 'object' ? p.functionCall.args : {}) as Record<
            string,
            any
          >,
        }));

      const text =
        textParts.join('').trim() ||
        (functionCalls.length === 0 && typeof response?.text === 'string' ? response.text.trim() : '');

      const usage = response?.usageMetadata;

      return {
        text,
        functionCalls,
        rawModelParts: parts,
        modelUsed: modelName,
        fallbackUsed,
        promptTokens: usage?.promptTokenCount,
        outputTokens: usage?.candidatesTokenCount,
      };
    } finally {
      cleanup();
    }
  }

  async generateTurn(params: LlmGenerateTurnParams): Promise<LlmTurnResult> {
    const candidates = this.getModelCandidates();
    let lastError: any = null;

    // Try up to 3 healthy models (fast lite primary -> independent lite secondary -> flash tertiary)
    const maxAttempts = Math.min(3, candidates.length);
    for (let i = 0; i < maxAttempts; i++) {
      const model = candidates[i];
      const isFallback = model !== this.getPrimaryModel();
      try {
        return await this.invokeSingleModel(model, params, isFallback);
      } catch (err: any) {
        lastError = err;
        const msg = String(err?.message || err || '');
        if (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED') || msg.includes('NOT_FOUND')) {
          this.modelCooldownUntil.set(model, Date.now() + QUOTA_COOLDOWN_MS);
        } else if (msg.includes('503') || msg.includes('UNAVAILABLE')) {
          this.modelCooldownUntil.set(model, Date.now() + TRANSIENT_503_COOLDOWN_MS);
        }
        if (params.signal?.aborted) {
          throw err;
        }
        if (i + 1 < maxAttempts) {
          console.warn(
            `[Robi AI] Model ${model} failed (${msg.slice(0, 140)}); failing over to ${candidates[i + 1]}`,
          );
        }
      }
    }

    throw lastError || new Error('Nu a putut fi apelat niciun model Gemini.');
  }
}
