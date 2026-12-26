import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { z } from 'zod';
import { Notebook } from '../models/Notebook.js';
import { Source } from '../models/Source.js';
import { Chunk } from '../models/Chunk.js';
import { CheatSheet } from '../models/CheatSheet.js';
import { FlashcardSet } from '../models/FlashcardSet.js';
import { AppError } from '../middleware/errorHandler.js';
import { generateValidatedJson } from './llmService.js';
import { consumeQuota } from './quotaService.js';
import { buildRefContext, resolveItemCitation } from '../utils/chunkMatcher.js';

const MAX_CONTEXT_CHUNKS = 24;

export const cheatSheetContentSchema = z.object({
  formulas: z
    .array(
      z.object({
        title: z.string().trim().min(1),
        formula: z.string().trim().min(1),
        description: z.string().trim().optional().default(''),
        citation: z.string().trim().min(1),
        refId: z.coerce.number().int().positive().optional(),
        chunkId: z.string().trim().optional().default(''),
      })
    )
    .default([]),
  definitions: z
    .array(
      z.object({
        term: z.string().trim().min(1),
        definition: z.string().trim().min(1),
        citation: z.string().trim().min(1),
        refId: z.coerce.number().int().positive().optional(),
        chunkId: z.string().trim().optional().default(''),
      })
    )
    .default([]),
  highYieldPoints: z
    .array(
      z.object({
        point: z.string().trim().min(1),
        citation: z.string().trim().min(1),
        refId: z.coerce.number().int().positive().optional(),
        chunkId: z.string().trim().optional().default(''),
      })
    )
    .default([]),
});

const flashcardResponseSchema = z.object({
  cards: z
    .array(
      z.object({
        front: z.string().trim().min(1),
        back: z.string().trim().min(1),
        citation: z.string().trim().min(1),
        refId: z.coerce.number().int().positive().optional(),
        chunkId: z.string().trim().optional().default(''),
      })
    )
    .min(1),
});

function assertObjectId(id, label = 'ID') {
  if (!mongoose.Types.ObjectId.isValid(id)) {
    throw new AppError(`Invalid ${label}.`, 400, 'INVALID_ID');
  }
}

async function getGroundedChunks({ userId, notebookId, sourceId = null, maxChunks = MAX_CONTEXT_CHUNKS }) {
  assertObjectId(userId, 'user ID');
  assertObjectId(notebookId, 'notebook ID');

  const notebook = await Notebook.findOne({ _id: notebookId, userId }).lean();
  if (!notebook) {
    throw new AppError('Notebook not found.', 404, 'NOTEBOOK_NOT_FOUND');
  }

  const sourceFilter = { userId, notebookId, status: 'ready' };
  if (sourceId) {
    assertObjectId(sourceId, 'source ID');
    sourceFilter._id = sourceId;
  }

  const readySources = await Source.find(sourceFilter).sort({ createdAt: 1 }).lean();
  if (readySources.length === 0) {
    throw new AppError(
      sourceId
        ? 'Selected source is not ready or was not found.'
        : 'No ready sources in this notebook yet. Upload and index study material first.',
      400,
      'NO_READY_SOURCES'
    );
  }

  const hashInput = readySources
    .map((s) => `${s._id.toString()}:${s.charCount}:${new Date(s.updatedAt).getTime()}`)
    .join('|');
  const sourcesHash = crypto.createHash('sha256').update(hashInput).digest('hex');

  const sourceMetaMap = new Map(readySources.map((s) => [s._id.toString(), s]));
  const readySourceIds = readySources.map((s) => s._id);

  const allChunks = await Chunk.find({
    userId,
    notebookId,
    sourceId: { $in: readySourceIds },
  })
    .sort({ sourceId: 1, chunkIndex: 1 })
    .select('_id sourceId text citationLabel chunkIndex')
    .lean();

  if (allChunks.length === 0) {
    throw new AppError('No indexed chunks available for these sources.', 400, 'NO_CHUNKS');
  }

  // Evenly sample up to maxChunks across the material so long PDFs are well represented
  let selected = allChunks;
  if (allChunks.length > maxChunks) {
    selected = [];
    const step = allChunks.length / maxChunks;
    for (let i = 0; i < maxChunks; i += 1) {
      selected.push(allChunks[Math.floor(i * step)]);
    }
  }

  const { contextText, refMap, candidates } = buildRefContext(selected, sourceMetaMap);

  return { notebook, readySources, sourcesHash, contextText, refMap, candidates };
}

/**
 * Fetches cached cheat sheet if valid for current sources.
 */
export async function getCachedCheatSheet(userId, notebookId, sourceId = null) {
  assertObjectId(notebookId, 'notebook ID');
  const notebook = await Notebook.findOne({ _id: notebookId, userId }).lean();
  if (!notebook) {
    throw new AppError('Notebook not found.', 404, 'NOTEBOOK_NOT_FOUND');
  }

  const query = { userId, notebookId, sourceId: sourceId || null };
  const cached = await CheatSheet.findOne(query).lean();
  return cached || null;
}

/**
 * Extracts or returns cached Cheat Sheet (formulas, definitions, highYieldPoints) grounded in sources.
 */
export async function generateCheatSheet(userId, notebookId, { sourceId = null, regenerate = false } = {}) {
  const normalizedSourceId = sourceId || null;
  const { sourcesHash, contextText, refMap, candidates } = await getGroundedChunks({
    userId,
    notebookId,
    sourceId: normalizedSourceId,
  });

  if (!regenerate) {
    const existing = await CheatSheet.findOne({
      userId,
      notebookId,
      sourceId: normalizedSourceId,
      sourcesHash,
    }).lean();

    if (existing) {
      return { cheatSheet: existing, cached: true };
    }
  }

  await consumeQuota(userId, 'generation');

  const systemPrompt = `You are StudyMind, an academic exam-prep extractor.
Extract a structured cheat sheet ONLY from the provided student notes. Do NOT invent facts outside the material.
For mathematical or scientific formulas, write clean LaTeX expressions in the "formula" field (e.g. "T(n) = 2T(n/2) + O(n)" or "\\\\sum_{i=1}^n i = \\\\frac{n(n+1)}{2}"). If the material is non-mathematical (e.g. humanities/management/theory), "formulas" can be an empty array [].
Each passage is prefixed with "[Ref #N | Citation: Source Title • Label]".
Every extracted item MUST include:
- "refId": integer N of the passage it came from
- "citation": the exact "Source Title • Label" string (without "Citation:")

Return ONLY valid JSON matching this exact structure:
{
  "formulas": [{ "title": "string", "formula": "string", "description": "string", "refId": 1, "citation": "string" }],
  "definitions": [{ "term": "string", "definition": "string", "refId": 1, "citation": "string" }],
  "highYieldPoints": [{ "point": "string", "refId": 1, "citation": "string" }]
}`;

  const userPrompt = `Extract key formulas, definitions, and high-yield exam points from these study passages:\n\n${contextText}`;

  const parsedContent = await generateValidatedJson({
    systemPrompt,
    userPrompt,
    schema: cheatSheetContentSchema,
    temperature: 0.2,
    maxTokens: 2800,
  });

  const ctx = { refMap, candidates };
  const content = {
    formulas: parsedContent.formulas.map((f) => {
      const resolved = resolveItemCitation(
        { refId: f.refId, chunkId: f.chunkId, citation: f.citation, snippet: `${f.title} ${f.description}` },
        ctx
      );
      return {
        title: f.title,
        formula: f.formula,
        description: f.description,
        citation: resolved.citation,
        chunkId: resolved.chunkId,
      };
    }),
    definitions: parsedContent.definitions.map((d) => {
      const resolved = resolveItemCitation(
        { refId: d.refId, chunkId: d.chunkId, citation: d.citation, snippet: `${d.term} ${d.definition}` },
        ctx
      );
      return {
        term: d.term,
        definition: d.definition,
        citation: resolved.citation,
        chunkId: resolved.chunkId,
      };
    }),
    highYieldPoints: parsedContent.highYieldPoints.map((p) => {
      const resolved = resolveItemCitation(
        { refId: p.refId, chunkId: p.chunkId, citation: p.citation, snippet: p.point },
        ctx
      );
      return {
        point: p.point,
        citation: resolved.citation,
        chunkId: resolved.chunkId,
      };
    }),
  };

  const saved = await CheatSheet.findOneAndUpdate(
    { userId, notebookId, sourceId: normalizedSourceId },
    {
      $set: {
        content,
        sourcesHash,
      },
    },
    { upsert: true, new: true }
  ).lean();

  return { cheatSheet: saved, cached: false };
}

/**
 * Lists saved flashcard sets for a notebook.
 */
export async function listFlashcardSets(userId, notebookId) {
  assertObjectId(notebookId, 'notebook ID');
  const notebook = await Notebook.findOne({ _id: notebookId, userId }).lean();
  if (!notebook) {
    throw new AppError('Notebook not found.', 404, 'NOTEBOOK_NOT_FOUND');
  }
  return FlashcardSet.find({ userId, notebookId }).sort({ createdAt: -1 }).lean();
}

/**
 * Generates and stores a grounded set of study flashcards.
 */
export async function generateFlashcards(userId, notebookId, { sourceId = null, count = 10 } = {}) {
  const normalizedSourceId = sourceId || null;
  const targetCount = Math.min(Math.max(Number(count) || 10, 4), 20);

  const { readySources, contextText, refMap, candidates } = await getGroundedChunks({
    userId,
    notebookId,
    sourceId: normalizedSourceId,
  });

  await consumeQuota(userId, 'generation');

  const systemPrompt = `You are StudyMind, an academic flashcard generator.
Create ${targetCount} high-yield study flashcards grounded STRICTLY in the provided passages.
Each passage starts with "[Ref #N | Citation: Source Title • Label]".
- "front": concise question, term, or prompt.
- "back": clear, accurate answer from the notes.
- "refId": integer N of the passage this card comes from.
- "citation": exact "Source Title • Label" from that passage.

Return ONLY valid JSON:
{
  "cards": [{ "front": "string", "back": "string", "refId": 1, "citation": "string" }]
}`;

  const userPrompt = `Generate ${targetCount} flashcards from these passages:\n\n${contextText}`;

  const parsed = await generateValidatedJson({
    systemPrompt,
    userPrompt,
    schema: flashcardResponseSchema,
    temperature: 0.25,
    maxTokens: 2600,
  });

  const title = normalizedSourceId
    ? `${readySources[0]?.title || 'Source'} Flashcards`
    : 'Notebook Flashcards';

  const ctx = { refMap, candidates };
  const resolvedCards = parsed.cards.map((card) => {
    const resolved = resolveItemCitation(
      { refId: card.refId, chunkId: card.chunkId, citation: card.citation, snippet: `${card.front} ${card.back}` },
      ctx
    );
    return {
      front: card.front,
      back: card.back,
      citation: resolved.citation,
      chunkId: resolved.chunkId,
    };
  });

  const set = await FlashcardSet.create({
    userId,
    notebookId,
    sourceId: normalizedSourceId,
    title,
    cards: resolvedCards,
  });

  return set.toObject();
}
