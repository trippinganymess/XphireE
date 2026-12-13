import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import { generateText, NoObjectGeneratedError, NoOutputGeneratedError, Output, type LanguageModel } from "ai";
import type { AppConfig } from "../config";
import { isOpenRouterFreeModel } from "../providers/openrouter-models";
import { aiCredential } from "../providers/registry";
import {
  extractionPromptVersion, InvalidExtraction, selectionSchema, type SelectOpportunity
} from "../security/quarantine";
import { providerFetch } from "../tools/contract";
import { reserveModelAudit } from "./model-audit";
import { InvalidOpenRouterOutput, openRouterChat } from "./openrouter";

// Standard uncached USD per million input and output tokens. Unknown routes keep cost null.
const prices: Record<string, readonly [number, number]> = {
  "openai/gpt-4o-mini": [0.15, 0.60],
  "openai/gpt-4o-mini-2024-07-18": [0.15, 0.60],
  "openai/gpt-4.1-mini": [0.40, 1.60],
  "anthropic/claude-sonnet-4-20250514": [3, 15],
  "anthropic/claude-3-5-haiku-20241022": [0.80, 4],
  "gemini/gemini-2.5-flash": [0.30, 2.50]
};

function fastModel(provider: Exclude<keyof typeof aiCredential, "openrouter">, model: string, apiKey: string): LanguageModel {
  switch (provider) {
    case "openai":
      return createOpenAI({
        apiKey, baseURL: "https://api.openai.com/v1", fetch: providerFetch("https://api.openai.com")
      }).chat(model);
    case "anthropic":
      return createAnthropic({
        apiKey, baseURL: "https://api.anthropic.com/v1", fetch: providerFetch("https://api.anthropic.com")
      })(model);
    case "gemini":
      return createGoogleGenerativeAI({
        apiKey, baseURL: "https://generativelanguage.googleapis.com/v1beta",
        fetch: providerFetch("https://generativelanguage.googleapis.com")
      })(model);
  }
}

export function fastExtractionRoute({ workspaceId, runId, config }: {
  workspaceId: string; runId: string; config: AppConfig
}): { select?: SelectOpportunity; notice?: string } {
  const provider = config.AI_PROVIDER_FAST;
  if (provider === "mock") return { notice: "MockAdapter used deterministic local extraction." };
  const credential = aiCredential[provider];
  const apiKey = config[credential];
  if (!apiKey) return { notice: `Missing Key (${credential}). MockAdapter used deterministic local extraction.` };
  const modelName = config.AI_MODEL_FAST;
  if (provider === "openrouter" && !isOpenRouterFreeModel(modelName)) {
    return { notice: "DisabledAdapter. Select a free OpenRouter model for fast extraction. MockAdapter used deterministic local extraction." };
  }
  const modelId = `${provider}/${modelName}`;
  const model = provider === "openrouter" ? undefined : fastModel(provider, modelName, apiKey);
  let unavailable = false;
  return {
    get notice() { return unavailable ? "Fast model unavailable. MockAdapter used deterministic local extraction." : undefined; },
    async select({ system, prompt }, validate, localSelection) {
      if (unavailable) return localSelection;
      // Reserve the audit record before calling the model. SDK errors can contain the request and response.
      const finishAudit = await reserveModelAudit({
        workspaceId, runId, workflowId: "discovery", stepName: "extract_quarantined",
        agentRole: "quarantined_extractor", promptVersion: extractionPromptVersion
      }, modelId);
      let tokensIn: number | undefined, tokensOut: number | undefined;
      let status: "succeeded" | "invalid_output" | "failed" = "succeeded";
      try {
        if (!model) {
          const result = await openRouterChat({ apiKey, model: modelName, system, prompt, schema: selectionSchema,
            reasoning: false, maxOutputTokens: 512 });
          ({ tokensIn, tokensOut } = result.usage);
          validate(result.output);
          return result.output;
        }
        const result = await generateText({
          model, system, prompt, output: Output.object({ schema: selectionSchema }), maxRetries: 0, maxOutputTokens: 200,
          telemetry: { isEnabled: false, recordInputs: false, recordOutputs: false },
          providerOptions: { anthropic: { structuredOutputMode: "outputFormat" }, openai: { store: false } }
        });
        tokensIn = result.usage.inputTokens;
        tokensOut = result.usage.outputTokens;
        if (result.toolCalls.length) throw new InvalidExtraction();
        const selection = result.output;
        validate(selection);
        return selection;
      } catch (error) {
        if (NoObjectGeneratedError.isInstance(error)) {
          tokensIn ??= error.usage?.inputTokens;
          tokensOut ??= error.usage?.outputTokens;
        }
        if (error instanceof InvalidOpenRouterOutput) ({ tokensIn, tokensOut } = error.usage);
        status = error instanceof InvalidExtraction || error instanceof InvalidOpenRouterOutput || NoObjectGeneratedError.isInstance(error) ||
          NoOutputGeneratedError.isInstance(error) ? "invalid_output" : "failed";
        if (status === "invalid_output") throw new InvalidExtraction();
        // The failed call still finishes its audit. Remaining posts in this feed can use
        // the local, validated fields without repeatedly calling an unavailable provider.
        unavailable = true;
        return localSelection;
      } finally {
        const rate = prices[modelId];
        const costUsd = provider === "openrouter" ? 0 : rate && tokensIn !== undefined && tokensOut !== undefined ?
          (tokensIn * rate[0] + tokensOut * rate[1]) / 1_000_000 : null;
        await finishAudit({
          status, tokensIn: tokensIn ?? null, tokensOut: tokensOut ?? null, costUsd,
          errorStack: status === "succeeded" ? null : "Fast model extraction failed."
        });
      }
    }
  };
}
