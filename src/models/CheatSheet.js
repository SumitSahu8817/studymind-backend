import mongoose from 'mongoose';

const cheatSheetSchema = new mongoose.Schema(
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
    content: {
      type: mongoose.Schema.Types.Mixed,
      required: true,
    },
    sourcesHash: {
      type: String,
      required: true,
    },
  },
  {
    timestamps: { createdAt: true, updatedAt: true },
  }
);

cheatSheetSchema.index({ userId: 1, notebookId: 1, sourceId: 1 });

export const CheatSheet = mongoose.model('CheatSheet', cheatSheetSchema);
