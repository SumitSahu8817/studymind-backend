/**
 * Normalizes and matches generated study items to exact MongoDB Chunk IDs.
 * Keeps citations strictly aligned with Phase 1 formatting ("Source Title • Page X").
 */

const STOP_WORDS = new Set([
  'the', 'is', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'for', 'on', 'with',
  'by', 'as', 'at', 'from', 'that', 'this', 'are', 'be', 'it', 'its', 'when',
  'where', 'which', 'only', 'using', 'used', 'can', 'not', 'page', 'note',
]);

function tokenize(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
}

function overlapScore(tokens, candidateText) {
  if (tokens.length === 0) return 0;
  const hay = String(candidateText || '').toLowerCase();
  let hits = 0;
  for (const token of tokens) {
    if (hay.includes(token)) hits += 1;
  }
  return hits;
}

/**
 * Formats context chunks with deterministic reference numbers ([Ref #1 | ...])
 * so LLM JSON outputs can trace cleanly back to exact chunk ObjectIds.
 */
export function buildRefContext(chunks, metaMap = null) {
  const refMap = new Map();
  const candidates = [];
  const blocks = [];

  chunks.forEach((chunk, idx) => {
    const refId = idx + 1;
    const rawId = chunk._id ? chunk._id.toString() : chunk.chunkId;
    const meta = metaMap ? metaMap.get(chunk.sourceId?.toString?.() || '') : null;
    const sourceTitle = chunk.sourceTitle || meta?.title || 'Uploaded Source';
    const sourceType = chunk.sourceType || meta?.type || 'text';
    const citationLabel = chunk.citationLabel || 'Pasted Note';

    const entry = {
      refId,
      chunkId: rawId || '',
      sourceId: chunk.sourceId?.toString?.() || '',
      sourceTitle,
      sourceType,
      citationLabel,
      text: chunk.text || '',
    };

    refMap.set(refId, entry);
    candidates.push(entry);
    blocks.push(`[Ref #${refId} | Citation: ${sourceTitle} • ${citationLabel}]\n${entry.text}`);
  });

  return {
    contextText: blocks.join('\n\n---\n\n'),
    refMap,
    candidates,
  };
}

/**
 * Resolves the authoritative chunkId and Phase 1 citation label for an AI-extracted item.
 */
export function resolveItemCitation({ refId, chunkId, citation, snippet = '' }, { refMap, candidates }) {
  const numRef = Number(refId);
  if (Number.isInteger(numRef) && refMap?.has(numRef)) {
    const matched = refMap.get(numRef);
    return {
      chunkId: matched.chunkId,
      citation: `${matched.sourceTitle} • ${matched.citationLabel}`,
      sourceTitle: matched.sourceTitle,
      sourceType: matched.sourceType,
      citationLabel: matched.citationLabel,
    };
  }

  if (chunkId && Array.isArray(candidates)) {
    const byId = candidates.find((c) => c.chunkId === String(chunkId).trim());
    if (byId) {
      return {
        chunkId: byId.chunkId,
        citation: `${byId.sourceTitle} • ${byId.citationLabel}`,
        sourceTitle: byId.sourceTitle,
        sourceType: byId.sourceType,
        citationLabel: byId.citationLabel,
      };
    }
  }

  const rawCitation = String(citation || '').replace(/^citation:\s*/i, '').trim();
  const [partTitle, partLabel] = rawCitation.split('•').map((s) => s.trim());
  const queryTokens = tokenize(snippet);

  let bestCandidate = null;
  let bestScore = -1;

  for (const cand of candidates || []) {
    let score = overlapScore(queryTokens, cand.text);
    if (partTitle && cand.sourceTitle.toLowerCase().includes(partTitle.toLowerCase())) {
      score += 4;
    }
    if (partLabel && cand.citationLabel.toLowerCase() === partLabel.toLowerCase()) {
      score += 3;
    }
    if (score > bestScore) {
      bestScore = score;
      bestCandidate = cand;
    }
  }

  if (bestCandidate && bestScore > 0) {
    return {
      chunkId: bestCandidate.chunkId,
      citation: rawCitation || `${bestCandidate.sourceTitle} • ${bestCandidate.citationLabel}`,
      sourceTitle: bestCandidate.sourceTitle,
      sourceType: bestCandidate.sourceType,
      citationLabel: bestCandidate.citationLabel,
    };
  }

  const fallback = candidates?.[0] || null;
  return {
    chunkId: fallback?.chunkId || '',
    citation: rawCitation || (fallback ? `${fallback.sourceTitle} • ${fallback.citationLabel}` : 'Uploaded Material'),
    sourceTitle: fallback?.sourceTitle || partTitle || 'Uploaded Material',
    sourceType: fallback?.sourceType || 'text',
    citationLabel: fallback?.citationLabel || partLabel || 'Pasted Note',
  };
}
