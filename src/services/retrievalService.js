import mongoose from 'mongoose';
import { Chunk } from '../models/Chunk.js';
import { Source } from '../models/Source.js';
import { Notebook } from '../models/Notebook.js';
import { TopicStat } from '../models/TopicStat.js';
import { AppError } from '../middleware/errorHandler.js';
import { embedQuery } from './embeddingService.js';
import { logger } from '../utils/logger.js';

function assertObjectId(id, label = 'ID') {
  if (!mongoose.Types.ObjectId.isValid(id)) {
    throw new AppError(`Invalid ${label}.`, 400, 'INVALID_ID');
  }
}

function cosineSimilarity(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

/**
 * Fallback similarity search scoped strictly to userId + notebookId if Atlas Vector Search
 * index is not yet built or unavailable in local test environments.
 */
async function fallbackCosineSearch({ userId, notebookId, queryVector, limit }) {
  const chunks = await Chunk.find({ userId, notebookId })
    .select('_id sourceId text citationLabel pageNumber chunkIndex embedding')
    .limit(500)
    .lean();

  if (chunks.length === 0) return [];

  const sourceIds = [...new Set(chunks.map((c) => c.sourceId.toString()))];
  const sources = await Source.find({
    _id: { $in: sourceIds },
    userId,
    notebookId,
  })
    .select('_id title type')
    .lean();
  const metaMap = new Map(sources.map((s) => [s._id.toString(), s]));

  return chunks
    .map((chunk) => {
      const meta = metaMap.get(chunk.sourceId.toString());
      return {
        chunkId: chunk._id.toString(),
        sourceId: chunk.sourceId.toString(),
        sourceTitle: meta?.title || 'Uploaded Source',
        sourceType: meta?.type || 'text',
        text: chunk.text,
        citationLabel: chunk.citationLabel,
        pageNumber: chunk.pageNumber ?? null,
        chunkIndex: chunk.chunkIndex,
        score: cosineSimilarity(queryVector, chunk.embedding),
      };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

/**
 * Retrieves top relevant chunks for a user's notebook via MongoDB Atlas Vector Search,
 * strictly filtered by userId and notebookId.
 */
export async function queryKnowledgeBase({ userId, notebookId, query, limit = 6 }) {
  assertObjectId(userId, 'user ID');
  assertObjectId(notebookId, 'notebook ID');

  const notebook = await Notebook.findOne({ _id: notebookId, userId }).lean();
  if (!notebook) {
    throw new AppError('Notebook not found.', 404, 'NOTEBOOK_NOT_FOUND');
  }

  const trimmedQuery = String(query || '').trim();
  if (!trimmedQuery) return [];

  const queryVector = await embedQuery(trimmedQuery);
  const userObjId = new mongoose.Types.ObjectId(userId);
  const notebookObjId = new mongoose.Types.ObjectId(notebookId);

  try {
    const results = await Chunk.aggregate([
      {
        $vectorSearch: {
          index: 'vector_index',
          path: 'embedding',
          queryVector,
          numCandidates: Math.max(limit * 12, 60),
          limit,
          filter: {
            userId: userObjId,
            notebookId: notebookObjId,
          },
        },
      },
      {
        $lookup: {
          from: 'sources',
          localField: 'sourceId',
          foreignField: '_id',
          as: 'source',
        },
      },
      {
        $unwind: { path: '$source', preserveNullAndEmptyArrays: true },
      },
      {
        $project: {
          _id: 1,
          sourceId: 1,
          text: 1,
          citationLabel: 1,
          pageNumber: 1,
          chunkIndex: 1,
          sourceTitle: { $ifNull: ['$source.title', 'Uploaded Source'] },
          sourceType: { $ifNull: ['$source.type', 'text'] },
          score: { $meta: 'vectorSearchScore' },
        },
      },
    ]);

    if (results.length > 0) {
      return results.map((doc) => ({
        chunkId: doc._id.toString(),
        sourceId: doc.sourceId.toString(),
        sourceTitle: doc.sourceTitle,
        sourceType: doc.sourceType || 'text',
        text: doc.text,
        citationLabel: doc.citationLabel,
        pageNumber: doc.pageNumber ?? null,
        chunkIndex: doc.chunkIndex,
        score: Number((doc.score || 0).toFixed(4)),
      }));
    }

    // If vector search returned 0 docs even though ready chunks exist (e.g. index still syncing),
    // verify whether chunks exist before returning empty.
    const existingCount = await Chunk.countDocuments({ userId: userObjId, notebookId: notebookObjId });
    if (existingCount === 0) return [];

    logger.warn('Atlas $vectorSearch returned 0 results despite existing chunks; using scoped fallback', {
      notebookId,
      existingCount,
    });
    return fallbackCosineSearch({
      userId: userObjId,
      notebookId: notebookObjId,
      queryVector,
      limit,
    });
  } catch (err) {
    logger.warn('Atlas $vectorSearch unavailable or failed; using scoped cosine fallback', {
      error: err.message,
    });
    return fallbackCosineSearch({
      userId: userObjId,
      notebookId: notebookObjId,
      queryVector,
      limit,
    });
  }
}

/**
 * Returns weak topics for a notebook (wrongCount / attempts >= 0.4 with >= 2 attempts).
 */
export async function getWeakAreas(userId, notebookId) {
  assertObjectId(userId, 'user ID');
  assertObjectId(notebookId, 'notebook ID');

  const notebook = await Notebook.findOne({ _id: notebookId, userId }).lean();
  if (!notebook) {
    throw new AppError('Notebook not found.', 404, 'NOTEBOOK_NOT_FOUND');
  }

  const stats = await TopicStat.find({ userId, notebookId }).lean();
  return stats
    .map((item) => {
      const errorRate = item.attempts > 0 ? item.wrongCount / item.attempts : 0;
      return {
        topic: item.topic,
        attempts: item.attempts,
        wrongCount: item.wrongCount,
        accuracy: item.attempts > 0 ? Math.round(((item.attempts - item.wrongCount) / item.attempts) * 100) : 0,
        errorRate: Number(errorRate.toFixed(2)),
        isWeak: item.attempts >= 2 && errorRate >= 0.4,
      };
    })
    .filter((item) => item.isWeak)
    .sort((a, b) => b.errorRate - a.errorRate || b.attempts - a.attempts);
}
