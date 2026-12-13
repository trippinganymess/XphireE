import { z } from "zod";
import { isOpenRouterFreeModel } from "../providers/openrouter-models";
import { providerFetch } from "../tools/contract";

const origin = "https://openrouter.ai";
const fetchOpenRouter = providerFetch(origin);
const freePricing = { prompt: 0, completion: 0, request: 0 };
// NVIDIA's Matryoshka embeddings can be truncated when an endpoint returns its native size.
const nativeEmbeddings = new Map([
  ["nvidia/nemotron-3.5-embed-1b:free", 2048],
  ["nvidia/nemotron-3.5-embed-8b:free", 4096]
]);

const usageSchema = z.object({
  prompt_tokens: z.int().nonnegative().optional(),
  completion_tokens: z.int().nonnegative().optional()
}).nullish();

const chatResponse = z.object({
  choices: z.tuple([z.object({ message: z.object({ content: z.string(), tool_calls: z.tuple([]).optional() }) })]),
  usage: usageSchema
});

const embeddingResponse = z.object({
  data: z.tuple([z.object({ index: z.literal(0), embedding: z.array(z.number()) })]),
  usage: usageSchema
});

export interface OpenRouterUsage {
  tokensIn?: number;
  tokensOut?: number;
}

export class InvalidOpenRouterOutput extends Error {
  constructor(readonly usage: OpenRouterUsage = {}) {
    super("OpenRouter returned invalid structured output.");
  }
}

function tokenUsage(usage: z.infer<typeof usageSchema>): OpenRouterUsage {
  return { tokensIn: usage?.prompt_tokens, tokensOut: usage?.completion_tokens };
}

async function requestOpenRouter(endpoint: "chat/completions" | "embeddings", apiKey: string, model: string,
  parameters: Record<string, unknown>) {
  if (!isOpenRouterFreeModel(model, endpoint === "embeddings")) {
    throw new Error("DisabledAdapter. Select a free OpenRouter model for this route.");
  }
  const response = await fetchOpenRouter(`${origin}/api/v1/${endpoint}`, {
    method: "POST",
    headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
    body: JSON.stringify({
      ...parameters,
      model,
      provider: { max_price: freePricing, ...(endpoint === "chat/completions" ? { require_parameters: true } : {}) }
    })
  });
  if (!response.ok) throw new Error("OpenRouter request failed.");
  try {
    return await response.json() as unknown;
  } catch {
    throw new InvalidOpenRouterOutput();
  }
}

export async function openRouterChat<T>({ apiKey, model, system, prompt, schema, reasoning, maxOutputTokens }: {
  apiKey: string; model: string; system: string; prompt: string; schema: z.ZodType<T>;
  reasoning: boolean; maxOutputTokens: number;
}) {
  const jsonSchema = z.toJSONSchema(schema);
  // OpenRouter supplies the schema dialect for its structured-output envelope.
  delete jsonSchema.$schema;
  const response = chatResponse.safeParse(await requestOpenRouter("chat/completions", apiKey, model, {
    messages: [{ role: "system", content: system }, { role: "user", content: prompt }],
    max_tokens: maxOutputTokens,
    ...(reasoning ? { reasoning: { enabled: true, exclude: true } } : {}),
    response_format: { type: "json_schema", json_schema: { name: "result", strict: true, schema: jsonSchema } }
  }));
  if (!response.success) throw new InvalidOpenRouterOutput();
  const usage = tokenUsage(response.data.usage);
  try {
    return { output: schema.parse(JSON.parse(response.data.choices[0].message.content)), usage };
  } catch {
    throw new InvalidOpenRouterOutput(usage);
  }
}

export async function openRouterEmbedding({ apiKey, model, input, dimensions }: {
  apiKey: string; model: string; input: string; dimensions: number;
}) {
  const response = embeddingResponse.safeParse(await requestOpenRouter("embeddings", apiKey, model, {
    input, dimensions, encoding_format: "float"
  }));
  if (!response.success) throw new InvalidOpenRouterOutput();
  const usage = tokenUsage(response.data.usage);
  const [{ embedding }] = response.data.data;
  if (embedding.length === dimensions) return { output: embedding, usage };
  if (embedding.length === nativeEmbeddings.get(model) && dimensions < embedding.length) {
    return { output: embedding.slice(0, dimensions), usage };
  }
  throw new InvalidOpenRouterOutput(usage);
}
