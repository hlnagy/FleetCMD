import { Injectable } from '@nestjs/common';
import { FunctionCallingConfigMode, GoogleGenAI } from '@google/genai';
import { LlmFunctionCall, LlmTurnResult, ToolDeclarationSpec } from '../ai.types';
import {
  LlmGenerateTurnParams,
  LlmProviderAdapter,
  LlmProviderMetadata,
} from './llm-provider.interface';

const DEFAULT_PRIMARY_MODEL = 'gemini-3.6-flash';
const DEFAULT_FALLBACK_MODEL = 'gemini-3.5-flash-lite';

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

  private getApiKey(): string {
    return (process.env.GEMINI_API_KEY || '').trim();
  }

  private getPrimaryModel(): string {
    return (process.env.AI_MODEL_PRIMARY || DEFAULT_PRIMARY_MODEL).trim() || DEFAULT_PRIMARY_MODEL;
  }

  private getFallbackModel(): string {
    return (process.env.AI_MODEL_FALLBACK || DEFAULT_FALLBACK_MODEL).trim() || DEFAULT_FALLBACK_MODEL;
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
    if (disableTools || !tools || tools.length === 0) {
      return {
        tools: undefined,
        toolConfig: {
          functionCallingConfig: {
            mode: FunctionCallingConfigMode.NONE,
          },
        },
      };
    }

    return {
      tools: [
        {
          functionDeclarations: tools.map((t) => ({
            name: t.name,
            description: t.description,
            parameters: mapSchemaTypeToSdk(t.parameters),
          })),
        },
      ],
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
    const primary = this.getPrimaryModel();
    const fallback = this.getFallbackModel();

    try {
      return await this.invokeSingleModel(primary, params, false);
    } catch (primaryErr: any) {
      // If parent budget already expired or fallback equals primary, fail fast
      if (params.signal?.aborted || !fallback || fallback === primary) {
        throw primaryErr;
      }

      // Single fast fallback retry (never cascading 5 x 25s retries!)
      console.warn(
        `[Robi AI] Primary model ${primary} failed (${primaryErr?.message || primaryErr}); retrying once with fallback ${fallback}`,
      );
      return await this.invokeSingleModel(fallback, params, true);
    }
  }
}
