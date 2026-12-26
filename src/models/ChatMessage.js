import mongoose from 'mongoose';

const citationSchema = new mongoose.Schema(
  {
    index: { type: Number, required: true },
    chunkId: { type: mongoose.Schema.Types.ObjectId, ref: 'Chunk' },
    sourceId: { type: mongoose.Schema.Types.ObjectId, ref: 'Source' },
    sourceTitle: { type: String, required: true },
    sourceType: { type: String, default: '' },
    citationLabel: { type: String, required: true },
    pageNumber: { type: Number, default: null },
    text: { type: String, required: true },
    score: { type: Number, default: 0 },
  },
  { _id: false }
);

const chatMessageSchema = new mongoose.Schema(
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
    role: {
      type: String,
      enum: ['user', 'assistant'],
      required: true,
    },
    content: {
      type: String,
      required: true,
    },
    citations: {
      type: [citationSchema],
      default: [],
    },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
  }
);

chatMessageSchema.index({ userId: 1, notebookId: 1, createdAt: 1 });

export const ChatMessage = mongoose.model('ChatMessage', chatMessageSchema);
