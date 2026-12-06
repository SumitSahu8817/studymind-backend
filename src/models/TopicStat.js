import mongoose from 'mongoose';

const topicStatSchema = new mongoose.Schema(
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
    topic: {
      type: String,
      required: true,
      trim: true,
      maxlength: 160,
    },
    attempts: {
      type: Number,
      default: 0,
      min: 0,
    },
    wrongCount: {
      type: Number,
      default: 0,
      min: 0,
    },
  },
  {
    timestamps: { createdAt: true, updatedAt: true },
  }
);

topicStatSchema.index({ userId: 1, notebookId: 1, topic: 1 }, { unique: true });

export const TopicStat = mongoose.model('TopicStat', topicStatSchema);
