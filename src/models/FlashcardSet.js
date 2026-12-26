import mongoose from 'mongoose';

const cardSchema = new mongoose.Schema(
  {
    front: { type: String, required: true, trim: true },
    back: { type: String, required: true, trim: true },
    citation: { type: String, required: true, trim: true },
    chunkId: { type: String, default: '', trim: true },
  },
  { _id: false }
);

const flashcardSetSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    notebookId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Notebook',
      required: true,
    },
    sourceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Source',
      default: null,
    },
    title: {
      type: String,
      default: 'Study Flashcards',
      trim: true,
    },
    cards: {
      type: [cardSchema],
      default: [],
    },
  },
  {
    timestamps: { createdAt: true, updatedAt: true },
  }
);

flashcardSetSchema.index({ userId: 1, notebookId: 1, createdAt: -1 });

export const FlashcardSet = mongoose.model('FlashcardSet', flashcardSetSchema);
