import { User } from '../models/User.js';
import { env } from '../config/env.js';
import { AppError } from '../middleware/errorHandler.js';

const QUOTA_CONFIG = {
  chat: {
    field: 'chatCount',
    limitKey: 'DAILY_CHAT_LIMIT',
    label: 'chat questions',
  },
  upload: {
    field: 'uploadCount',
    limitKey: 'DAILY_UPLOAD_LIMIT',
    label: 'uploads',
  },
  generation: {
    field: 'generationCount',
    limitKey: 'DAILY_GENERATION_LIMIT',
    label: 'AI generations (cheat sheets, flashcards, quizzes)',
  },
};

export function getTodayUtcDate() {
  return new Date().toISOString().slice(0, 10);
}

/**
 * Computes formatted remaining daily quotas for a user object.
 */
export function formatUserQuotas(user) {
  const today = getTodayUtcDate();
  const counters = user?.usageCounters?.date === today
    ? user.usageCounters
    : { chatCount: 0, uploadCount: 0, generationCount: 0 };

  const buildEntry = (used, limit) => ({
    used,
    limit,
    remaining: Math.max(0, limit - used),
  });

  return {
    date: today,
    chat: buildEntry(counters.chatCount || 0, env.DAILY_CHAT_LIMIT),
    upload: buildEntry(counters.uploadCount || 0, env.DAILY_UPLOAD_LIMIT),
    generation: buildEntry(counters.generationCount || 0, env.DAILY_GENERATION_LIMIT),
  };
}

/**
 * Ensures daily counters are initialized for today (UTC).
 */
async function ensureTodayQuotaWindow(userId) {
  const today = getTodayUtcDate();
  await User.updateOne(
    { _id: userId, 'usageCounters.date': { $ne: today } },
    {
      $set: {
        usageCounters: {
          date: today,
          chatCount: 0,
          uploadCount: 0,
          generationCount: 0,
        },
      },
    }
  );
}

/**
 * Checks whether the user still has remaining daily quota without consuming it.
 */
export async function assertQuotaAvailable(userId, type) {
  const cfg = QUOTA_CONFIG[type];
  if (!cfg) throw new Error(`Unknown quota type: ${type}`);
  const limit = env[cfg.limitKey];

  await ensureTodayQuotaWindow(userId);
  const user = await User.findById(userId).select('usageCounters').lean();
  const used = user?.usageCounters?.[cfg.field] || 0;

  if (used >= limit) {
    throw new AppError(
      `Daily limit reached for ${cfg.label} (${used}/${limit} used today). Your quota resets at midnight UTC.`,
      429,
      'DAILY_QUOTA_EXCEEDED'
    );
  }
}

/**
 * Atomically checks and consumes 1 unit of daily quota for the given type.
 */
export async function consumeQuota(userId, type) {
  const cfg = QUOTA_CONFIG[type];
  if (!cfg) throw new Error(`Unknown quota type: ${type}`);
  const limit = env[cfg.limitKey];

  await ensureTodayQuotaWindow(userId);

  const updated = await User.findOneAndUpdate(
    {
      _id: userId,
      [`usageCounters.${cfg.field}`]: { $lt: limit },
    },
    {
      $inc: { [`usageCounters.${cfg.field}`]: 1 },
    },
    { new: true }
  ).lean();

  if (!updated) {
    throw new AppError(
      `Daily limit reached for ${cfg.label} (${limit}/${limit} used today). Your quota resets at midnight UTC.`,
      429,
      'DAILY_QUOTA_EXCEEDED'
    );
  }

  return formatUserQuotas(updated);
}
