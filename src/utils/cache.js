const DEFAULT_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_CACHE_ENTRIES = 500;

/**
 * Bounded in-memory TTL cache for identical recent notebook chat questions.
 */
class TtlCache {
  constructor(ttlMs = DEFAULT_TTL_MS, maxEntries = MAX_CACHE_ENTRIES) {
    this.ttlMs = ttlMs;
    this.maxEntries = maxEntries;
    this.store = new Map();
  }

  get(key) {
    const entry = this.store.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return null;
    }
    return entry.value;
  }

  set(key, value) {
    if (this.store.size >= this.maxEntries) {
      // Evict oldest key (FIFO via Map insertion order)
      const firstKey = this.store.keys().next().value;
      if (firstKey !== undefined) this.store.delete(firstKey);
    }
    this.store.set(key, {
      value,
      expiresAt: Date.now() + this.ttlMs,
    });
  }

  invalidatePrefix(prefix) {
    for (const key of this.store.keys()) {
      if (key.startsWith(prefix)) {
        this.store.delete(key);
      }
    }
  }
}

export const questionCache = new TtlCache();

export function buildQuestionCacheKey(userId, notebookId, question) {
  const normalized = String(question || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
  return `${userId}:${notebookId}:${normalized}`;
}

export function invalidateNotebookQuestionCache(userId, notebookId) {
  questionCache.invalidatePrefix(`${userId}:${notebookId}:`);
}
