import mongoose from 'mongoose';
import { Notebook } from '../models/Notebook.js';
import { Source } from '../models/Source.js';
import { Chunk } from '../models/Chunk.js';
import { CheatSheet } from '../models/CheatSheet.js';
import { ChatMessage } from '../models/ChatMessage.js';
import { TopicStat } from '../models/TopicStat.js';
import { FlashcardSet } from '../models/FlashcardSet.js';
import { QuizAttempt } from '../models/QuizAttempt.js';
import { AppError } from '../middleware/errorHandler.js';

function assertObjectId(id, label = 'ID') {
  if (!mongoose.Types.ObjectId.isValid(id)) {
    throw new AppError(`Invalid ${label}.`, 400, 'INVALID_ID');
  }
}

/**
 * Lists all notebooks owned by the user along with source counts.
 */
export async function listNotebooks(userId) {
  const notebooks = await Notebook.find({ userId }).sort({ createdAt: -1 }).lean();
  if (notebooks.length === 0) return [];

  const notebookIds = notebooks.map((nb) => nb._id);
  const counts = await Source.aggregate([
    { $match: { userId: new mongoose.Types.ObjectId(userId), notebookId: { $in: notebookIds } } },
    { $group: { _id: '$notebookId', count: { $sum: 1 } } },
  ]);

  const countMap = new Map(counts.map((c) => [c._id.toString(), c.count]));
  return notebooks.map((nb) => ({
    ...nb,
    sourceCount: countMap.get(nb._id.toString()) || 0,
  }));
}

/**
 * Creates a new notebook scoped to the authenticated user.
 */
export async function createNotebook(userId, { title, description = '' }) {
  const notebook = await Notebook.create({
    userId,
    title: title.trim(),
    description: description.trim(),
  });
  return { ...notebook.toObject(), sourceCount: 0 };
}

/**
 * Fetches a single notebook verifying userId ownership.
 */
export async function getNotebookById(userId, notebookId) {
  assertObjectId(notebookId, 'notebook ID');
  const notebook = await Notebook.findOne({ _id: notebookId, userId }).lean();
  if (!notebook) {
    throw new AppError('Notebook not found.', 404, 'NOTEBOOK_NOT_FOUND');
  }
  const sourceCount = await Source.countDocuments({ userId, notebookId });
  return { ...notebook, sourceCount };
}

/**
 * Updates notebook title/description verifying userId ownership.
 */
export async function updateNotebook(userId, notebookId, updates) {
  assertObjectId(notebookId, 'notebook ID');
  const payload = {};
  if (updates.title !== undefined) payload.title = updates.title.trim();
  if (updates.description !== undefined) payload.description = updates.description.trim();

  const notebook = await Notebook.findOneAndUpdate(
    { _id: notebookId, userId },
    { $set: payload },
    { new: true, runValidators: true }
  ).lean();

  if (!notebook) {
    throw new AppError('Notebook not found.', 404, 'NOTEBOOK_NOT_FOUND');
  }

  const sourceCount = await Source.countDocuments({ userId, notebookId });
  return { ...notebook, sourceCount };
}

/**
 * Deletes a notebook and cascades cleanup of its sources, chunks, and cached cheat sheets.
 */
export async function deleteNotebook(userId, notebookId) {
  assertObjectId(notebookId, 'notebook ID');
  const notebook = await Notebook.findOneAndDelete({ _id: notebookId, userId });
  if (!notebook) {
    throw new AppError('Notebook not found.', 404, 'NOTEBOOK_NOT_FOUND');
  }

  await Promise.all([
    Chunk.deleteMany({ userId, notebookId }),
    Source.deleteMany({ userId, notebookId }),
    CheatSheet.deleteMany({ userId, notebookId }),
    ChatMessage.deleteMany({ userId, notebookId }),
    TopicStat.deleteMany({ userId, notebookId }),
    FlashcardSet.deleteMany({ userId, notebookId }),
    QuizAttempt.deleteMany({ userId, notebookId }),
  ]);

  return { deletedId: notebookId };
}
