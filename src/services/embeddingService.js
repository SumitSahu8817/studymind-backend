import { env, requireEnv } from '../config/env.js';
import { AppError } from '../middleware/errorHandler.js';
import { logger } from '../utils/logger.js';

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta';
const BATCH_SIZE = 20;
const MAX_RETRIES = 4;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function normalizeModelName(model) {
  return model.startsWith('models/') ? model.slice(7) : model;
}

/**
 * Calls a Gemini embedding endpoint with exponential backoff on rate limits and transient errors.
 */
async function fetchWithRetry(url, body) {
  let lastError;

  for (let attempt = 0; attempt < MAX_RETRIES; attempt += 1) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });

      if (res.ok) {
        return await res.json();
      }

      const errText = await res.text().catch(() => '');
      const retryable = res.status === 429 || res.status >= 500;

      if (!retryable || attempt === MAX_RETRIES - 1) {
        logger.error('Gemini Embeddings API error', {
          status: res.status,
          body: errText.slice(0, 300),
        });
        throw new AppError(
          res.status === 429
            ? 'Embedding service rate limit reached. Please try again shortly.'
            : 'Failed to generate text embeddings. Check GEMINI_API_KEY and EMBEDDING_MODEL.',
          res.status === 429 ? 429 : 502,
          'EMBEDDING_FAILED'
        );
      }

      const retryAfterSec = Number(res.headers.get('retry-after'));
      const baseDelay = Number.isFinite(retryAfterSec) && retryAfterSec > 0
        ? retryAfterSec * 1000
        : 1000 * 2 ** attempt;
      const jitter = Math.floor(Math.random() * 350);
      await sleep(baseDelay + jitter);
    } catch (err) {
      if (err instanceof AppError) throw err;
      lastError = err;
      if (attempt === MAX_RETRIES - 1) {
        logger.error('Gemini Embeddings network error', { error: err.message });
        throw new AppError(
          'Could not reach embedding service. Please try again.',
          502,
          'EMBEDDING_NETWORK_ERROR'
        );
      }
      await sleep(1000 * 2 ** attempt);
    }
  }

  throw lastError;
}

/**
 * Generates document embeddings in batches using the configured Gemini embedding model.
 */
export async function embedDocuments(texts) {
  if (!Array.isArray(texts) || texts.length === 0) return [];

  const apiKey = requireEnv('GEMINI_API_KEY');
  const model = normalizeModelName(env.EMBEDDING_MODEL);
  const dimensions = env.EMBEDDING_DIMENSIONS;
  const endpoint = `${GEMINI_API_BASE}/models/${encodeURIComponent(model)}:batchEmbedContents?key=${encodeURIComponent(apiKey)}`;

  const embeddings = [];

  for (let i = 0; i < texts.length; i += BATCH_SIZE) {
    const batch = texts.slice(i, i + BATCH_SIZE);
    const payload = {
      requests: batch.map((text) => ({
        model: `models/${model}`,
        content: { parts: [{ text }] },
        taskType: 'RETRIEVAL_DOCUMENT',
        outputDimensionality: dimensions,
      })),
    };

    const data = await fetchWithRetry(endpoint, payload);
    const batchEmbeddings = (data.embeddings || []).map((item) => item.values);

    if (batchEmbeddings.length !== batch.length) {
      throw new AppError(
        'Embedding response count mismatch.',
        502,
        'EMBEDDING_FAILED'
      );
    }

    embeddings.push(...batchEmbeddings);
  }

  return embeddings;
}

/**
 * Generates a single query embedding for vector similarity search.
 */
export async function embedQuery(text) {
  const apiKey = requireEnv('GEMINI_API_KEY');
  const model = normalizeModelName(env.EMBEDDING_MODEL);
  const dimensions = env.EMBEDDING_DIMENSIONS;
  const endpoint = `${GEMINI_API_BASE}/models/${encodeURIComponent(model)}:embedContent?key=${encodeURIComponent(apiKey)}`;

  const data = await fetchWithRetry(endpoint, {
    model: `models/${model}`,
    content: { parts: [{ text }] },
    taskType: 'RETRIEVAL_QUERY',
    outputDimensionality: dimensions,
  });

  if (!data?.embedding?.values) {
    throw new AppError('Invalid embedding response from provider.', 502, 'EMBEDDING_FAILED');
  }

  return data.embedding.values;
}
