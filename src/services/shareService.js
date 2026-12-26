import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { Notebook } from '../models/Notebook.js';
import { Source } from '../models/Source.js';
import { Chunk } from '../models/Chunk.js';
import { CheatSheet } from '../models/CheatSheet.js';
import { FlashcardSet } from '../models/FlashcardSet.js';
import { AppError } from '../middleware/errorHandler.js';
import { queryKnowledgeBase } from './retrievalService.js';
import { streamChatCompletion } from './llmService.js';

const NOT_FOUND_REPLY = "I couldn't find this in your uploaded material.";

function assertObjectId(id, label = 'ID') {
  if (!mongoose.Types.ObjectId.isValid(id)) {
    throw new AppError(`Invalid ${label}.`, 400, 'INVALID_ID');
  }
}

/**
 * Toggles a notebook's public sharing status (owner-only).
 */
export async function toggleNotebookSharing(userId, notebookId, isPublic) {
  assertObjectId(notebookId, 'notebook ID');

  const existing = await Notebook.findOne({ _id: notebookId, userId });
  if (!existing) {
    throw new AppError('Notebook not found.', 404, 'NOTEBOOK_NOT_FOUND');
  }

  existing.isPublic = Boolean(isPublic);
  if (!existing.shareToken) {
    existing.shareToken = crypto.randomBytes(16).toString('hex');
  }
  await existing.save();

  return existing.toObject();
}

/**
 * Loads read-only public notebook data (sources, cheatSheet, flashcards).
 * Never exposes owner email, userId, chat history, or quiz history.
 */
async function buildPublicNotebookPayload(notebook) {
  const [sources, cheatSheet, flashcardSets] = await Promise.all([
    Source.find({
      notebookId: notebook._id,
      userId: notebook.userId,
    })
      .sort({ createdAt: -1 })
      .select('_id type title pageCount charCount status createdAt')
      .lean(),
    CheatSheet.findOne({
      notebookId: notebook._id,
      userId: notebook.userId,
      sourceId: null,
    })
      .select('content createdAt updatedAt')
      .lean(),
    FlashcardSet.find({
      notebookId: notebook._id,
      userId: notebook.userId,
    })
      .sort({ createdAt: -1 })
      .limit(3)
      .select('_id title cards createdAt')
      .lean(),
  ]);

  return {
    notebook: {
      _id: notebook._id.toString(),
      title: notebook.title,
      description: notebook.description,
      isSample: Boolean(notebook.isSample),
      shareToken: notebook.shareToken,
      createdAt: notebook.createdAt,
    },
    sources,
    cheatSheet: cheatSheet?.content || null,
    flashcardSets,
  };
}

/**
 * Retrieves a publicly shared notebook by shareToken.
 */
export async function getSharedNotebook(shareToken) {
  const token = String(shareToken || '').trim();
  if (!token) {
    throw new AppError('Share token is required.', 400, 'INVALID_TOKEN');
  }

  const notebook = await Notebook.findOne({ shareToken: token, isPublic: true }).lean();
  if (!notebook) {
    throw new AppError('Shared notebook not found or is private.', 404, 'SHARE_NOT_FOUND');
  }

  return buildPublicNotebookPayload(notebook);
}

/**
 * Copies a public shared notebook (including sources, precomputed chunks, cheat sheet, flashcards)
 * into a logged-in user's own workspace.
 */
export async function copySharedNotebookToUser(targetUserId, shareToken) {
  const sourceNotebook = await Notebook.findOne({
    shareToken: String(shareToken || '').trim(),
    isPublic: true,
  }).lean();

  if (!sourceNotebook) {
    throw new AppError('Shared notebook not found or is private.', 404, 'SHARE_NOT_FOUND');
  }

  const copiedNotebook = await Notebook.create({
    userId: targetUserId,
    title: `${sourceNotebook.title} (Copy)`,
    description: sourceNotebook.description || '',
    isPublic: false,
    isSample: false,
  });

  const [origSources, origCheatSheets, origFlashcardSets] = await Promise.all([
    Source.find({ notebookId: sourceNotebook._id, userId: sourceNotebook.userId }).lean(),
    CheatSheet.find({ notebookId: sourceNotebook._id, userId: sourceNotebook.userId }).lean(),
    FlashcardSet.find({ notebookId: sourceNotebook._id, userId: sourceNotebook.userId }).lean(),
  ]);

  const sourceIdMap = new Map();

  for (const src of origSources) {
    const newSrc = await Source.create({
      userId: targetUserId,
      notebookId: copiedNotebook._id,
      type: src.type,
      title: src.title,
      originalFileName: src.originalFileName || '',
      pageCount: src.pageCount || 0,
      status: src.status,
      errorMessage: src.errorMessage || '',
      charCount: src.charCount || 0,
    });
    sourceIdMap.set(src._id.toString(), newSrc._id);
  }

  const origChunks = await Chunk.find({
    notebookId: sourceNotebook._id,
    userId: sourceNotebook.userId,
  }).lean();

  if (origChunks.length > 0) {
    const clonedChunks = origChunks
      .map((chunk) => {
        const mappedSourceId = sourceIdMap.get(chunk.sourceId.toString());
        if (!mappedSourceId) return null;
        return {
          userId: targetUserId,
          notebookId: copiedNotebook._id,
          sourceId: mappedSourceId,
          text: chunk.text,
          embedding: chunk.embedding,
          citationLabel: chunk.citationLabel,
          pageNumber: chunk.pageNumber ?? null,
          chunkIndex: chunk.chunkIndex,
        };
      })
      .filter(Boolean);

    if (clonedChunks.length > 0) {
      await Chunk.insertMany(clonedChunks);
    }
  }

  const cheatSheetCreates = origCheatSheets.map((cs) =>
    CheatSheet.create({
      userId: targetUserId,
      notebookId: copiedNotebook._id,
      sourceId: cs.sourceId ? sourceIdMap.get(cs.sourceId.toString()) || null : null,
      content: cs.content,
      sourcesHash: cs.sourcesHash,
    })
  );

  const flashcardCreates = origFlashcardSets.map((fs) =>
    FlashcardSet.create({
      userId: targetUserId,
      notebookId: copiedNotebook._id,
      sourceId: fs.sourceId ? sourceIdMap.get(fs.sourceId.toString()) || null : null,
      title: fs.title,
      cards: fs.cards,
    })
  );

  await Promise.all([...cheatSheetCreates, ...flashcardCreates]);

  return {
    notebook: copiedNotebook.toObject(),
    copiedSources: origSources.length,
  };
}

/**
 * Fetches the seeded sample workspace for unauthenticated recruiters ("Try demo").
 */
export async function getDemoWorkspace() {
  const sample = await Notebook.findOne({ isSample: true, isPublic: true })
    .sort({ createdAt: -1 })
    .lean();
  if (!sample) {
    throw new AppError(
      'Demo workspace is not seeded yet. Run "npm run seed" in the server directory.',
      404,
      'DEMO_NOT_SEEDED'
    );
  }
  return buildPublicNotebookPayload(sample);
}

/**
 * Streams a stateless, citations-only RAG answer strictly against the sample notebook.
 */
export async function askDemoDoubtStream({ question, history = [], onEvent, signal }) {
  const sample = await Notebook.findOne({ isSample: true, isPublic: true })
    .sort({ createdAt: -1 })
    .lean();
  if (!sample) {
    throw new AppError('Demo workspace is not seeded yet.', 404, 'DEMO_NOT_SEEDED');
  }

  const trimmedQuestion = String(question || '').trim();
  if (!trimmedQuestion) {
    throw new AppError('Question cannot be empty.', 400, 'VALIDATION_ERROR');
  }

  onEvent('status', { message: 'Searching sample notes...' });

  const chunks = await queryKnowledgeBase({
    userId: sample.userId.toString(),
    notebookId: sample._id.toString(),
    query: trimmedQuestion,
    limit: 6,
  });

  const citations = chunks.map((chunk, idx) => ({
    index: idx + 1,
    chunkId: chunk.chunkId,
    sourceId: chunk.sourceId,
    sourceTitle: chunk.sourceTitle,
    sourceType: chunk.sourceType || 'text',
    citationLabel: chunk.citationLabel,
    pageNumber: chunk.pageNumber,
    text: chunk.text,
    score: chunk.score,
  }));

  if (citations.length === 0) {
    onEvent('token', { token: NOT_FOUND_REPLY });
    onEvent('citations', { citations: [] });
    onEvent('done', { demo: true });
    return;
  }

  const passagesText = citations
    .map((c) => `[${c.index}] (${c.sourceTitle} — ${c.citationLabel})\n${c.text}`)
    .join('\n\n---\n\n');

  const safeHistory = (Array.isArray(history) ? history : [])
    .slice(-4)
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .map((m) => ({ role: m.role, content: m.content.slice(0, 1200) }));

  onEvent('status', { message: 'Writing cited answer...' });

  const finalContent = await streamChatCompletion({
    messages: [
      {
        role: 'system',
        content: `You are StudyMind Demo Assistant. Answer ONLY using the provided sample study passages. Cite every factual claim inline with [1], [2], etc. Use clean headings and bullet points. If the answer is not in the passages, say: "${NOT_FOUND_REPLY}"`,
      },
      ...safeHistory,
      {
        role: 'user',
        content: `Passages:\n\n${passagesText}\n\nQuestion: ${trimmedQuestion}`,
      },
    ],
    temperature: 0.15,
    onToken: (token) => onEvent('token', { token }),
    signal,
  });

  const referencedIndices = new Set(
    [...finalContent.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1]))
  );
  const usedCitations =
    referencedIndices.size > 0
      ? citations.filter((c) => referencedIndices.has(c.index))
      : [];

  onEvent('citations', { citations: usedCitations });
  onEvent('done', { demo: true });
}
