/**
 * Normalizes extracted text while preserving paragraph breaks.
 */
export function normalizeText(rawText) {
  if (!rawText) return '';
  return String(rawText)
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Finds the cleanest split index near the end of [minIdx, maxIdx].
 */
function findBoundary(text, minIdx, maxIdx) {
  const slice = text.slice(minIdx, maxIdx + 1);

  const paraIdx = slice.lastIndexOf('\n\n');
  if (paraIdx !== -1) return minIdx + paraIdx + 2;

  const lineIdx = slice.lastIndexOf('\n');
  if (lineIdx !== -1) return minIdx + lineIdx + 1;

  // Look for sentence endings followed by whitespace
  const sentenceMatches = [...slice.matchAll(/[.!?]\s/g)];
  if (sentenceMatches.length > 0) {
    const last = sentenceMatches[sentenceMatches.length - 1];
    return minIdx + last.index + 2;
  }

  const spaceIdx = slice.lastIndexOf(' ');
  if (spaceIdx !== -1) return minIdx + spaceIdx + 1;

  return maxIdx;
}

/**
 * Splits normalized text into overlapping ~800-char chunks (~150-char overlap).
 */
export function chunkText(rawText, { chunkSize = 800, overlap = 150 } = {}) {
  const text = normalizeText(rawText);
  if (!text) return [];
  if (text.length <= chunkSize) return [text];

  const chunks = [];
  let start = 0;

  while (start < text.length) {
    if (start + chunkSize >= text.length) {
      const tail = text.slice(start).trim();
      if (tail) chunks.push(tail);
      break;
    }

    const minBoundary = start + Math.floor(chunkSize * 0.55);
    const maxBoundary = start + chunkSize;
    const end = findBoundary(text, minBoundary, maxBoundary);

    const piece = text.slice(start, end).trim();
    if (piece) {
      chunks.push(piece);
    }

    let nextStart = Math.max(start + 1, end - overlap);
    // Snap forward to next whitespace so chunks don't start mid-word
    if (nextStart > start && nextStart < text.length && !/\s/.test(text[nextStart - 1])) {
      const nextSpace = text.indexOf(' ', nextStart);
      if (nextSpace !== -1 && nextSpace < end) {
        nextStart = nextSpace + 1;
      }
    }

    start = nextStart;
  }

  return chunks;
}

/**
 * Chunks an array of PDF pages so every chunk preserves its exact pageNumber and citationLabel.
 */
export function chunkPages(pages, options = {}) {
  const result = [];
  let chunkIndex = 0;

  for (const page of pages) {
    const pieces = chunkText(page.text, options);
    for (const text of pieces) {
      result.push({
        text,
        citationLabel: `Page ${page.pageNumber}`,
        pageNumber: page.pageNumber,
        chunkIndex,
      });
      chunkIndex += 1;
    }
  }

  return result;
}

/**
 * Chunks non-paged text (OCR image or pasted note) with a single citation label.
 */
export function chunkPlainText(rawText, citationLabel, options = {}) {
  const pieces = chunkText(rawText, options);
  return pieces.map((text, chunkIndex) => ({
    text,
    citationLabel,
    pageNumber: null,
    chunkIndex,
  }));
}
