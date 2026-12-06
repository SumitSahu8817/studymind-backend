import mongoose from 'mongoose';

const chunkSchema = new mongoose.Schema(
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
      required: true,
    },
    text: {
      type: String,
      required: true,
    },
    embedding: {
      type: [Number],
      required: true,
    },
    citationLabel: {
      type: String,
      required: true,
      trim: true,
    },
    pageNumber: {
      type: Number,
      default: null,
    },
    chunkIndex: {
      type: Number,
      required: true,
    },
  },
  {
    timestamps: { createdAt: true, updatedAt: true },
  }
);

chunkSchema.index({ userId: 1, notebookId: 1, sourceId: 1, chunkIndex: 1 });

export const Chunk = mongoose.model('Chunk', chunkSchema);
