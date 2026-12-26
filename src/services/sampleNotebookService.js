import crypto from 'node:crypto';
import { Notebook } from '../models/Notebook.js';
import { Source } from '../models/Source.js';
import { Chunk } from '../models/Chunk.js';
import { CheatSheet } from '../models/CheatSheet.js';
import { FlashcardSet } from '../models/FlashcardSet.js';
import { QuizAttempt } from '../models/QuizAttempt.js';
import { chunkPlainText } from '../utils/chunker.js';
import { embedDocuments } from './embeddingService.js';
import {
  SAMPLE_NOTEBOOK_META,
  SAMPLE_NOTEBOOK_SOURCES,
  buildSampleCheatSheet,
  buildSampleFlashcards,
  buildSampleQuizAttempt,
} from '../../seed/sampleNotebook.js';

const inFlightByUser = new Map();

async function createSampleNotebookInternal(userId) {
  const existing = await Notebook.findOne({ userId, isSample: true }).lean();
  if (existing) {
    const sourceCount = await Source.countDocuments({ userId, notebookId: existing._id });
    return {
      notebook: { ...existing, sourceCount },
      created: false,
    };
  }

  const notebook = await Notebook.create({
    userId,
    title: SAMPLE_NOTEBOOK_META.title,
    description: SAMPLE_NOTEBOOK_META.description,
    isPublic: false,
    isSample: true,
  });

  try {
    // Prepare chunks across all sample sources so embeddings run in one batched call
    const preparedSources = SAMPLE_NOTEBOOK_SOURCES.map((item) => ({
      ...item,
      chunks: chunkPlainText(item.text, 'Pasted Note'),
    }));

    const allTexts = preparedSources.flatMap((src) => src.chunks.map((c) => c.text));
    const allEmbeddings = await embedDocuments(allTexts);

    let embedOffset = 0;
    const createdSources = [];
    const chunksByKey = new Map();

    for (const item of preparedSources) {
      const source = await Source.create({
        userId,
        notebookId: notebook._id,
        type: 'text',
        title: item.title,
        pageCount: 1,
        status: 'ready',
        charCount: item.text.length,
      });

      const chunkDocs = item.chunks.map((chunk, idx) => ({
        userId,
        notebookId: notebook._id,
        sourceId: source._id,
        text: chunk.text,
        embedding: allEmbeddings[embedOffset + idx],
        citationLabel: chunk.citationLabel,
        pageNumber: null,
        chunkIndex: chunk.chunkIndex,
      }));
      embedOffset += item.chunks.length;

      const insertedChunks = await Chunk.insertMany(chunkDocs);
      chunksByKey.set(
        item.key,
        insertedChunks.map((doc) => ({
          ...doc.toObject(),
          sourceTitle: source.title,
        }))
      );
      createdSources.push(source);
    }

    const hashInput = createdSources
      .map((s) => `${s._id.toString()}:${s.charCount}:${new Date(s.updatedAt).getTime()}`)
      .join('|');
    const sourcesHash = crypto.createHash('sha256').update(hashInput).digest('hex');

    const sampleCheatSheet = buildSampleCheatSheet(chunksByKey);
    const sampleCards = buildSampleFlashcards(chunksByKey);
    const sampleQuiz = buildSampleQuizAttempt(chunksByKey);

    await Promise.all([
      CheatSheet.create({
        userId,
        notebookId: notebook._id,
        sourceId: null,
        content: sampleCheatSheet,
        sourcesHash,
      }),
      FlashcardSet.create({
        userId,
        notebookId: notebook._id,
        sourceId: null,
        title: 'Core CS & Placement Prep Flashcards',
        cards: sampleCards,
      }),
      QuizAttempt.create({
        userId,
        notebookId: notebook._id,
        ...sampleQuiz,
      }),
    ]);

    return {
      notebook: { ...notebook.toObject(), sourceCount: createdSources.length },
      created: true,
    };
  } catch (err) {
    // Roll back partial sample notebook if chunking/embedding fails
    await Promise.all([
      Chunk.deleteMany({ userId, notebookId: notebook._id }).catch(() => {}),
      Source.deleteMany({ userId, notebookId: notebook._id }).catch(() => {}),
      CheatSheet.deleteMany({ userId, notebookId: notebook._id }).catch(() => {}),
      FlashcardSet.deleteMany({ userId, notebookId: notebook._id }).catch(() => {}),
      QuizAttempt.deleteMany({ userId, notebookId: notebook._id }).catch(() => {}),
      Notebook.deleteOne({ _id: notebook._id, userId }).catch(() => {}),
    ]);
    throw err;
  }
}

/**
 * Idempotently creates (or returns existing) pre-loaded sample notebook for the authenticated user.
 * Never consumes the user's daily AI or upload quota.
 */
export async function createOrGetSampleNotebook(userId) {
  const key = userId.toString();
  if (inFlightByUser.has(key)) {
    return inFlightByUser.get(key);
  }

  const promise = createSampleNotebookInternal(userId).finally(() => {
    inFlightByUser.delete(key);
  });

  inFlightByUser.set(key, promise);
  return promise;
}
