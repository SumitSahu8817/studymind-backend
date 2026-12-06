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

const MAX_CONTEXT_CHUNKS = 24;

export const cheatSheetContentSchema = z.object({
  formulas: z
    .array(
      z.object({
        title: z.string().trim().min(1),
        formula: z.string().trim().min(1),
        description: z.string().trim().optional().default(''),
        citation: z.string().trim().min(1),
      })
    )
    .default([]),
  definitions: z
    .array(
      z.object({
        term: z.string().trim().min(1),
        definition: z.string().trim().min(1),
        citation: z.string().trim().min(1),
      })
    )
    .default([]),
  highYieldPoints: z
    .array(
      z.object({
        point: z.string().trim().min(1),
        citation: z.string().trim().min(1),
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

  const sourceTitleMap = new Map(readySources.map((s) => [s._id.toString(), s.title]));
  const readySourceIds = readySources.map((s) => s._id);

  const allChunks = await Chunk.find({
    userId,
    notebookId,
    sourceId: { $in: readySourceIds },
  })
    .sort({ sourceId: 1, chunkIndex: 1 })
    .select('sourceId text citationLabel chunkIndex')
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

  const contextText = selected
    .map((chunk) => {
      const title = sourceTitleMap.get(chunk.sourceId.toString()) || 'Uploaded Source';
      return `[Citation: ${title} • ${chunk.citationLabel}]\n${chunk.text}`;
    })
    .join('\n\n---\n\n');

  return { notebook, readySources, sourcesHash, contextText };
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
  const { sourcesHash, contextText } = await getGroundedChunks({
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
Every item MUST include an exact "citation" matching the "[Citation: ...]" label of the passage it came from.

Return ONLY valid JSON matching this exact structure:
{
  "formulas": [{ "title": "string", "formula": "string", "description": "string", "citation": "string" }],
  "definitions": [{ "term": "string", "definition": "string", "citation": "string" }],
  "highYieldPoints": [{ "point": "string", "citation": "string" }]
}`;

  const userPrompt = `Extract key formulas, definitions, and high-yield exam points from these study passages:\n\n${contextText}`;

  const content = await generateValidatedJson({
    systemPrompt,
    userPrompt,
    schema: cheatSheetContentSchema,
    temperature: 0.2,
    maxTokens: 2800,
  });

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

  const { readySources, contextText } = await getGroundedChunks({
    userId,
    notebookId,
    sourceId: normalizedSourceId,
  });

  await consumeQuota(userId, 'generation');

  const systemPrompt = `You are StudyMind, an academic flashcard generator.
Create ${targetCount} high-yield study flashcards grounded STRICTLY in the provided passages.
- "front": concise question, term, or prompt.
- "back": clear, accurate answer from the notes.
- "citation": exact "[Citation: ...]" label from the passage (without the word "Citation:").

Return ONLY valid JSON:
{
  "cards": [{ "front": "string", "back": "string", "citation": "string" }]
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

  const set = await FlashcardSet.create({
    userId,
    notebookId,
    sourceId: normalizedSourceId,
    title,
    cards: parsed.cards,
  });

  return set.toObject();
}
