import { anthropic } from "@ai-sdk/anthropic";
import { mistral } from "@ai-sdk/mistral";
import { embed, embedMany } from "ai";
import { env } from "./env.ts";

export const answerModel = () => anthropic(env.ANSWER_MODEL);
export const fastModel = () => anthropic(env.FAST_MODEL);

// mistral-embed: 1024 dimensions, matching chunks.embedding.
const embeddingModel = () => mistral.embedding("mistral-embed");

export async function embedTexts(values: string[]) {
  const { embeddings } = await embedMany({ model: embeddingModel(), values });
  return embeddings;
}

export async function embedQuery(value: string) {
  const { embedding } = await embed({ model: embeddingModel(), value });
  return embedding;
}
