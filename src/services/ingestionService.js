import mongoose from 'mongoose';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import Tesseract from 'tesseract.js';
import { Notebook } from '../models/Notebook.js';
import { Source } from '../models/Source.js';
import { Chunk } from '../models/Chunk.js';
import { CheatSheet } from '../models/CheatSheet.js';
import { env } from '../config/env.js';
import { AppError } from '../middleware/errorHandler.js';
import { chunkPages, chunkPlainText, normalizeText } from '../utils/chunker.js';
import { embedDocuments } from './embeddingService.js';
import { invalidateNotebookQuestionCache } from '../utils/cache.js';
import { consumeQuota } from './quotaService.js';
import { logger } from '../utils/logger.js';

export const MAX_SOURCES_PER_NOTEBOOK = 20;

function assertObjectId(id, label = 'ID') {
  if (!mongoose.Types.ObjectId.isValid(id)) {
    throw new AppError(`Invalid ${label}.`, 400, 'INVALID_ID');
  }
}

async function assertNotebookOwnershipAndQuota(userId, notebookId) {
  assertObjectId(notebookId, 'notebook ID');
  const notebook = await Notebook.findOne({ _id: notebookId, userId }).lean();
  if (!notebook) {
    throw new AppError('Notebook not found.', 404, 'NOTEBOOK_NOT_FOUND');
  }

  const count = await Source.countDocuments({ userId, notebookId });
  if (count >= MAX_SOURCES_PER_NOTEBOOK) {
    throw new AppError(
      `Source limit reached (max ${MAX_SOURCES_PER_NOTEBOOK} sources per notebook). Delete an existing source first.`,
      400,
      'SOURCE_LIMIT_REACHED'
    );
  }

  return notebook;
}

/**
 * Extracts text per page from a PDF buffer using pdfjs-dist.
 */
async function extractPdfPages(buffer) {
  const uint8Array = new Uint8Array(buffer);
  const loadingTask = pdfjsLib.getDocument({
    data: uint8Array,
    useSystemFonts: true,
    disableFontFace: true,
    verbosity: 0,
  });

  const pdfDoc = await loadingTask.promise;
  const pages = [];

  for (let pageNum = 1; pageNum <= pdfDoc.numPages; pageNum += 1) {
    const page = await pdfDoc.getPage(pageNum);
    const textContent = await page.getTextContent();
    const pageText = textContent.items
      .map((item) => (typeof item.str === 'string' ? item.str : ''))
      .join(' ');
    const normalized = normalizeText(pageText);
    if (normalized) {
      pages.push({ pageNumber: pageNum, text: normalized });
    }
  }

  return {
    pageCount: pdfDoc.numPages,
    pages,
  };
}

/**
 * Persists chunks + Gemini embeddings, marks source ready/failed, and invalidates cheat sheets.
 */
async function processChunksAndMarkStatus({ userId, notebookId, sourceId, chunks, charCount, pageCount = 0 }) {
  try {
    if (chunks.length === 0) {
      throw new AppError('No usable text content found to index.', 422, 'EMPTY_CONTENT');
    }

    const texts = chunks.map((c) => c.text);
    const embeddings = await embedDocuments(texts);

    const chunkDocs = chunks.map((chunk, idx) => ({
      userId,
      notebookId,
      sourceId,
      text: chunk.text,
      embedding: embeddings[idx],
      citationLabel: chunk.citationLabel,
      pageNumber: chunk.pageNumber,
      chunkIndex: chunk.chunkIndex,
    }));

    await Chunk.insertMany(chunkDocs);

    await Promise.all([
      Source.updateOne(
        { _id: sourceId, userId },
        {
          $set: {
            status: 'ready',
            charCount,
            pageCount,
            errorMessage: '',
          },
        }
      ),
      CheatSheet.deleteMany({ userId, notebookId }),
    ]);
    invalidateNotebookQuestionCache(userId.toString(), notebookId.toString());
  } catch (err) {
    logger.error('Source ingestion failed', {
      sourceId: sourceId.toString(),
      error: err.message,
    });
    await Chunk.deleteMany({ userId, notebookId, sourceId }).catch(() => {});
    await Source.updateOne(
      { _id: sourceId, userId },
      {
        $set: {
          status: 'failed',
          errorMessage: err.message || 'Failed to process source.',
        },
      }
    ).catch(() => {});
  }
}

/**
 * Runs OCR on an uploaded image buffer without saving anything to MongoDB.
 */
export async function runImageOcr(file) {
  if (!file || !file.buffer) {
    throw new AppError('Image file is required.', 400, 'FILE_REQUIRED');
  }

  const allowedTypes = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp'];
  if (!allowedTypes.includes(file.mimetype)) {
    throw new AppError('Only PNG, JPG, and WEBP images are supported.', 400, 'INVALID_FILE_TYPE');
  }

  const result = await Tesseract.recognize(file.buffer, 'eng');
  const text = normalizeText(result?.data?.text || '');
  const confidence = Math.round(result?.data?.confidence || 0);

  return { text, confidence };
}

/**
 * Ingests an uploaded PDF file asynchronously after validating text extractability.
 */
export async function ingestPdfSource(userId, notebookId, file, customTitle) {
  await assertNotebookOwnershipAndQuota(userId, notebookId);

  if (!file || !file.buffer) {
    throw new AppError('PDF file is required.', 400, 'FILE_REQUIRED');
  }
  if (file.mimetype !== 'application/pdf') {
    throw new AppError('Only PDF files are allowed.', 400, 'INVALID_FILE_TYPE');
  }

  await consumeQuota(userId, 'upload');

  const title = (customTitle || file.originalname || 'Untitled PDF').replace(/\.pdf$/i, '').trim();
  const source = await Source.create({
    userId,
    notebookId,
    type: 'pdf',
    title: title || 'Untitled PDF',
    originalFileName: file.originalname || '',
    status: 'processing',
  });

  // Process extraction, chunking, and embeddings in the background so polling tracks progress
  setImmediate(async () => {
    try {
      const { pageCount, pages } = await extractPdfPages(file.buffer);
      const totalChars = pages.reduce((sum, p) => sum + p.text.replace(/\s+/g, '').length, 0);

      if (pages.length === 0 || totalChars < 40) {
        throw new AppError(
          'This PDF appears to be scanned or image-based with little selectable text. Please upload photos/screenshots via Image OCR instead.',
          422,
          'SCANNED_PDF_DETECTED'
        );
      }

      const chunks = chunkPages(pages);
      const charCount = pages.reduce((sum, p) => sum + p.text.length, 0);

      await processChunksAndMarkStatus({
        userId,
        notebookId,
        sourceId: source._id,
        chunks,
        charCount,
        pageCount,
      });
    } catch (err) {
      logger.error('PDF extraction failed', { sourceId: source._id.toString(), error: err.message });
      await Source.updateOne(
        { _id: source._id, userId },
        {
          $set: {
            status: 'failed',
            errorMessage: err.message || 'Could not extract text from PDF.',
          },
        }
      ).catch(() => {});
    }
  });

  return source.toObject();
}

/**
 * Ingests user-reviewed OCR text or pasted text into chunks + embeddings.
 */
export async function ingestTextSource(userId, notebookId, { title, text, type = 'text', originalFileName = '' }) {
  await assertNotebookOwnershipAndQuota(userId, notebookId);

  const normalized = normalizeText(text);
  if (normalized.length < 10) {
    throw new AppError('Text must be at least 10 characters long.', 400, 'TEXT_TOO_SHORT');
  }
  if (normalized.length > env.MAX_TEXT_CHARS) {
    throw new AppError(
      `Text exceeds the maximum limit of ${env.MAX_TEXT_CHARS.toLocaleString()} characters.`,
      400,
      'TEXT_TOO_LONG'
    );
  }

  const sourceType = type === 'image' ? 'image' : 'text';
  const citationLabel = sourceType === 'image' ? 'Image' : 'Pasted Note';

  await consumeQuota(userId, 'upload');

  const source = await Source.create({
    userId,
    notebookId,
    type: sourceType,
    title: title.trim(),
    originalFileName: originalFileName.trim(),
    status: 'processing',
    charCount: normalized.length,
    pageCount: 1,
  });

  const chunks = chunkPlainText(normalized, citationLabel);

  setImmediate(async () => {
    await processChunksAndMarkStatus({
      userId,
      notebookId,
      sourceId: source._id,
      chunks,
      charCount: normalized.length,
      pageCount: 1,
    });
  });

  return source.toObject();
}

/**
 * Lists all sources in a notebook for the authenticated user.
 */
export async function listSources(userId, notebookId) {
  assertObjectId(notebookId, 'notebook ID');
  const notebook = await Notebook.findOne({ _id: notebookId, userId }).lean();
  if (!notebook) {
    throw new AppError('Notebook not found.', 404, 'NOTEBOOK_NOT_FOUND');
  }
  return Source.find({ userId, notebookId }).sort({ createdAt: -1 }).lean();
}

/**
 * Gets a single source's status & metadata (used for polling).
 */
export async function getSourceById(userId, notebookId, sourceId) {
  assertObjectId(notebookId, 'notebook ID');
  assertObjectId(sourceId, 'source ID');
  const source = await Source.findOne({ _id: sourceId, notebookId, userId }).lean();
  if (!source) {
    throw new AppError('Source not found.', 404, 'SOURCE_NOT_FOUND');
  }
  return source;
}

/**
 * Deletes a source, all of its chunks, and invalidates cached cheat sheets.
 */
export async function deleteSource(userId, notebookId, sourceId) {
  assertObjectId(notebookId, 'notebook ID');
  assertObjectId(sourceId, 'source ID');

  const source = await Source.findOneAndDelete({ _id: sourceId, notebookId, userId });
  if (!source) {
    throw new AppError('Source not found.', 404, 'SOURCE_NOT_FOUND');
  }

  await Promise.all([
    Chunk.deleteMany({ userId, notebookId, sourceId }),
    CheatSheet.deleteMany({ userId, notebookId }),
  ]);
  invalidateNotebookQuestionCache(userId.toString(), notebookId.toString());

  return { deletedId: sourceId };
}
