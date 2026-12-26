import mongoose from 'mongoose';
import { Notebook } from '../models/Notebook.js';
import { Source } from '../models/Source.js';
import { Chunk } from '../models/Chunk.js';
import { AppError } from '../middleware/errorHandler.js';

function assertObjectId(id, label = 'ID') {
  if (!mongoose.Types.ObjectId.isValid(id)) {
    throw new AppError(`Invalid ${label}.`, 400, 'INVALID_ID');
  }
}

function formatChunkDetail(chunk, source) {
  return {
    _id: chunk._id.toString(),
    chunkId: chunk._id.toString(),
    notebookId: chunk.notebookId.toString(),
    sourceId: chunk.sourceId.toString(),
    sourceTitle: source?.title || 'Uploaded Source',
    sourceType: source?.type || 'text',
    originalFileName: source?.originalFileName || '',
    pageCount: source?.pageCount || 0,
    citationLabel: chunk.citationLabel,
    pageNumber: chunk.pageNumber ?? null,
    chunkIndex: chunk.chunkIndex,
    text: chunk.text,
  };
}

/**
 * Fetches an exact chunk + its source metadata (owner-only).
 */
export async function getChunkDetail(userId, notebookId, chunkId) {
  assertObjectId(notebookId, 'notebook ID');
  assertObjectId(chunkId, 'chunk ID');

  const notebook = await Notebook.findOne({ _id: notebookId, userId }).lean();
  if (!notebook) {
    throw new AppError('Notebook not found.', 404, 'NOTEBOOK_NOT_FOUND');
  }

  const chunk = await Chunk.findOne({ _id: chunkId, notebookId, userId })
    .select('-embedding')
    .lean();

  if (!chunk) {
    throw new AppError('Source chunk not found.', 404, 'CHUNK_NOT_FOUND');
  }

  const source = await Source.findOne({
    _id: chunk.sourceId,
    notebookId,
    userId,
  })
    .select('_id title type originalFileName pageCount')
    .lean();

  if (!source) {
    throw new AppError('Parent source not found.', 404, 'SOURCE_NOT_FOUND');
  }

  return formatChunkDetail(chunk, source);
}

/**
 * Fallback resolver for legacy Phase 1 citations that stored label strings without chunkId.
 * Strictly scoped by userId + notebookId.
 */
export async function resolveChunkForCitation(userId, notebookId, { citation = '', snippet = '' } = {}) {
  assertObjectId(notebookId, 'notebook ID');

  const notebook = await Notebook.findOne({ _id: notebookId, userId }).lean();
  if (!notebook) {
    throw new AppError('Notebook not found.', 404, 'NOTEBOOK_NOT_FOUND');
  }

  const sources = await Source.find({ userId, notebookId, status: 'ready' })
    .select('_id title type originalFileName pageCount')
    .lean();

  if (sources.length === 0) {
    throw new AppError('No ready sources found in this notebook.', 404, 'CHUNK_NOT_FOUND');
  }

  const cleaned = String(citation || '').replace(/^citation:\s*/i, '').trim();
  const [titlePart, labelPart] = cleaned.split('•').map((s) => s.trim());

  let matchedSources = sources;
  if (titlePart) {
    const filtered = sources.filter((s) =>
      s.title.toLowerCase().includes(titlePart.toLowerCase()) ||
      titlePart.toLowerCase().includes(s.title.toLowerCase())
    );
    if (filtered.length > 0) matchedSources = filtered;
  }

  const sourceMap = new Map(sources.map((s) => [s._id.toString(), s]));
  const chunkQuery = {
    userId,
    notebookId,
    sourceId: { $in: matchedSources.map((s) => s._id) },
  };
  if (labelPart) {
    chunkQuery.citationLabel = labelPart;
  }

  let candidates = await Chunk.find(chunkQuery)
    .select('-embedding')
    .sort({ chunkIndex: 1 })
    .limit(60)
    .lean();

  if (candidates.length === 0) {
    candidates = await Chunk.find({
      userId,
      notebookId,
      sourceId: { $in: matchedSources.map((s) => s._id) },
    })
      .select('-embedding')
      .sort({ chunkIndex: 1 })
      .limit(60)
      .lean();
  }

  if (candidates.length === 0) {
    throw new AppError('Source chunk not found.', 404, 'CHUNK_NOT_FOUND');
  }

  const tokens = String(snippet || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4);

  let bestChunk = candidates[0];
  let bestScore = -1;

  for (const cand of candidates) {
    const lower = cand.text.toLowerCase();
    let score = 0;
    for (const token of tokens) {
      if (lower.includes(token)) score += 1;
    }
    if (labelPart && cand.citationLabel.toLowerCase() === labelPart.toLowerCase()) {
      score += 2;
    }
    if (score > bestScore) {
      bestScore = score;
      bestChunk = cand;
    }
  }

  return formatChunkDetail(bestChunk, sourceMap.get(bestChunk.sourceId.toString()));
}
