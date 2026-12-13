export const openRouterFreeChat = "openrouter/free";
export const openRouterFreeEmbedding = "nvidia/nemotron-3.5-embed-1b:free";

const freeVariant = /^[a-z0-9][a-z0-9_.-]*\/[a-z0-9][a-z0-9_.-]*:free$/;

export function isOpenRouterFreeModel(model: string, embeddings = false): boolean {
  return freeVariant.test(model) || (!embeddings && model === openRouterFreeChat);
}
