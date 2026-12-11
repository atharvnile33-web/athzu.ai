import type { GoogleGenAI } from '@google/genai';
import type { DocumentChunk, MemoryItem, RagCitation } from '../../src/types.ts';
import { getCloudClient, isCloudConfigured } from '../ai_models/cloud_engine.ts';

function getEmbedClient(): GoogleGenAI | null {
  if (!isCloudConfigured()) return null;
  return getCloudClient();
}

export function chunkText(
  documentId: string,
  documentName: string,
  text: string,
  chunkSize = 900,
  overlap = 150
): DocumentChunk[] {
  const clean = text.replace(/\r\n/g, '\n').trim();
  if (!clean) return [];

  const chunks: DocumentChunk[] = [];
  let start = 0;
  let idx = 0;

  while (start < clean.length && idx < 80) {
    const end = Math.min(clean.length, start + chunkSize);
    const slice = clean.slice(start, end).trim();
    if (slice.length > 0) {
      chunks.push({
        id: `${documentId}_ch_${idx}`,
        documentId,
        documentName,
        chunkIndex: idx,
        text: slice,
      });
      idx += 1;
    }
    if (end >= clean.length) break;
    start = Math.max(start + 1, end - overlap);
  }

  return chunks;
}

export async function embedTexts(texts: string[]): Promise<Array<number[] | undefined>> {
  if (texts.length === 0) return [];
  const ai = getEmbedClient();
  if (!ai) return texts.map(() => undefined);

  try {
    const results: Array<number[] | undefined> = [];
    // Batch cleanly to keep request sizes well within limits
    const batchSize = 20;
    for (let i = 0; i < texts.length; i += batchSize) {
      const batch = texts.slice(i, i + batchSize);
      const res = await ai.models.embedContent({
        model: 'gemini-embedding-2',
        contents: batch,
      });
      const embeddings = res.embeddings || [];
      for (let j = 0; j < batch.length; j++) {
        results.push(embeddings[j]?.values);
      }
    }
    return results;
  } catch {
    return texts.map(() => undefined);
  }
}

function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 0 ? dot / denom : 0;
}

function lexicalScore(query: string, text: string): number {
  const tokens = query
    .toLowerCase()
    .split(/[^a-z0-9_]+/)
    .filter((t) => t.length >= 2);
  if (tokens.length === 0) return 0;
  const hay = text.toLowerCase();
  let hits = 0;
  for (const tok of tokens) {
    if (hay.includes(tok)) hits += 1;
  }
  return hits / tokens.length;
}

export async function embedQueryFast(
  query: string,
  timeoutMs = 750
): Promise<number[] | undefined> {
  const clean = query.trim();
  if (!clean || !isCloudConfigured()) return undefined;
  return new Promise<number[] | undefined>((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(undefined);
      }
    }, timeoutMs);

    embedTexts([clean])
      .then(([vec]) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(vec);
        }
      })
      .catch(() => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(undefined);
        }
      });
  });
}

export async function retrieveRelevantChunks(params: {
  query: string;
  chunks: DocumentChunk[];
  allowCloudEmbedding: boolean;
  precomputedQueryEmbedding?: number[];
  topK?: number;
}): Promise<RagCitation[]> {
  const {
    query,
    chunks,
    allowCloudEmbedding,
    precomputedQueryEmbedding,
    topK = 5,
  } = params;
  if (!query.trim() || chunks.length === 0) return [];

  let queryEmbedding = precomputedQueryEmbedding;
  if (
    !queryEmbedding &&
    allowCloudEmbedding &&
    chunks.some((c) => c.embedding && c.embedding.length > 0)
  ) {
    queryEmbedding = await embedQueryFast(query);
  }

  const scored = chunks.map((ch) => {
    const vecScore =
      queryEmbedding && ch.embedding ? cosineSimilarity(queryEmbedding, ch.embedding) : 0;
    const lex = lexicalScore(query, ch.text);
    const combined = queryEmbedding && ch.embedding ? vecScore * 0.78 + lex * 0.22 : lex;
    return { chunk: ch, score: combined };
  });

  scored.sort((a, b) => b.score - a.score);

  return scored
    .filter((s) => s.score > 0.08)
    .slice(0, topK)
    .map((s) => ({
      documentId: s.chunk.documentId,
      documentName: s.chunk.documentName,
      chunkIndex: s.chunk.chunkIndex,
      score: Number(s.score.toFixed(3)),
      snippet: s.chunk.text.slice(0, 220).replace(/\s+/g, ' '),
    }));
}

export async function rankRelevantMemories(params: {
  query: string;
  memories: MemoryItem[];
  allowCloudEmbedding: boolean;
  precomputedQueryEmbedding?: number[];
  limit?: number;
}): Promise<MemoryItem[]> {
  const active = params.memories.filter((m) => m.active && m.approved);
  if (active.length <= (params.limit ?? 12)) return active;

  let queryVec = params.precomputedQueryEmbedding;
  if (
    !queryVec &&
    params.allowCloudEmbedding &&
    active.some((m) => m.embedding?.length)
  ) {
    queryVec = await embedQueryFast(params.query);
  }

  const scored = active.map((m) => {
    const vec = queryVec && m.embedding ? cosineSimilarity(queryVec, m.embedding) : 0;
    const lex = lexicalScore(params.query, m.content);
    return { item: m, score: queryVec && m.embedding ? vec * 0.75 + lex * 0.25 : lex };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, params.limit ?? 12).map((s) => s.item);
}
