import { z } from "zod";
import type { AppConfig } from "../config";
import { isOpenRouterFreeModel } from "../providers/openrouter-models";
import { reserveModelAudit, type ModelRunContext } from "./model-audit";
import { InvalidOpenRouterOutput, openRouterChat, openRouterEmbedding, type OpenRouterUsage } from "./openrouter";

type OpenRouterContext = ModelRunContext & { config: AppConfig };

function getRoute(config: AppConfig, embeddings: boolean) {
  const provider = embeddings ? config.AI_EMBEDDING_PROVIDER : config.AI_PROVIDER_REASONING;
  const model = embeddings ? config.AI_EMBEDDING_MODEL : config.AI_MODEL_REASONING;
  if (provider === "mock") throw new Error("MockAdapter is selected for this AI tier.");
  if (provider !== "openrouter") throw new Error("DisabledAdapter. This route requires OpenRouter.");
  const apiKey = config.OPENROUTER_API_KEY;
  if (!apiKey) throw new Error("Missing Key (OPENROUTER_API_KEY).");
  if (!isOpenRouterFreeModel(model, embeddings)) {
    throw new Error("DisabledAdapter. Select a free OpenRouter model for this route.");
  }
  return { model, apiKey };
}

async function runFreeModel<T>(context: ModelRunContext, model: string,
  run: () => Promise<{ output: T; usage: OpenRouterUsage }>): Promise<T> {
  const finishAudit = await reserveModelAudit(context, `openrouter/${model}`);
  let status: "succeeded" | "invalid_output" | "failed" = "succeeded";
  let usage: OpenRouterUsage = {};
  try {
    const response = await run();
    usage = response.usage;
    return response.output;
  } catch (error) {
    if (error instanceof InvalidOpenRouterOutput) {
      usage = error.usage;
      status = "invalid_output";
    } else {
      status = "failed";
    }
    throw new Error(status === "invalid_output" ? "OpenRouter returned invalid structured output." : "OpenRouter request failed.");
  } finally {
    await finishAudit({ status, tokensIn: usage.tokensIn ?? null, tokensOut: usage.tokensOut ?? null, costUsd: 0,
      errorStack: status === "succeeded" ? null : "OpenRouter model request failed." });
  }
}

/** Provide trusted instructions and validated data. Raw source text belongs in quarantine first. */
export async function runOpenRouterReasoning<T>(context: OpenRouterContext, { system, prompt, schema }: {
  system: string; prompt: string; schema: z.ZodType<T>;
}): Promise<T> {
  const route = getRoute(context.config, false);
  return runFreeModel(context, route.model, () => openRouterChat({
    ...route, system, prompt, schema, reasoning: true, maxOutputTokens: 2_048
  }));
}

const publicText = z.string().trim().min(1).max(24_000);

/** Embed public, non-personal text. Keep the model fixed for each vector collection. */
export async function embedOpenRouterPublicText(context: OpenRouterContext, input: string): Promise<number[]> {
  const route = getRoute(context.config, true);
  const text = publicText.parse(input);
  return runFreeModel(context, route.model, () => openRouterEmbedding({
    ...route, input: text, dimensions: context.config.AI_EMBEDDING_DIMENSIONS
  }));
}
