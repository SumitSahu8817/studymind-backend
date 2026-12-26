import mongoose from 'mongoose';
import { ChatMessage } from '../models/ChatMessage.js';
import { Notebook } from '../models/Notebook.js';
import { Source } from '../models/Source.js';
import { AppError } from '../middleware/errorHandler.js';
import { queryKnowledgeBase, getWeakAreas } from './retrievalService.js';
import { createChatCompletion, streamChatCompletion } from './llmService.js';
import { consumeQuota } from './quotaService.js';
import { buildQuestionCacheKey, questionCache } from '../utils/cache.js';
import { logger } from '../utils/logger.js';

const MAX_TOOL_CALL_ROUNDS = 3;
const CONTEXT_MESSAGE_LIMIT = 6;
const NOT_FOUND_REPLY = "I couldn't find this in your uploaded material.";

const RAG_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'query_knowledge_base',
      description:
        "Search the student's uploaded study material (PDFs, OCR notes, pasted notes) in this notebook for relevant passages.",
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: 'Focused search query to retrieve relevant passages from the notebook.',
          },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_weak_areas',
      description:
        "Fetch the student's weak quiz topics and accuracy statistics in this notebook.",
      parameters: {
        type: 'object',
        properties: {},
      },
    },
  },
];

function buildSystemPrompt() {
  return `You are StudyMind, a strict academic study assistant for college students.

CRITICAL GROUNDING RULES:
1. For any subject-matter or study question, ALWAYS call \`query_knowledge_base\` first to inspect the student's uploaded material.
2. Answer ONLY from the chunks returned by \`query_knowledge_base\` (and \`get_weak_areas\` when asked about weak topics or what to practice). NEVER use outside knowledge, prior training memory, or assumptions.
3. Every factual claim from the material MUST include inline numeric citations like [1] or [1][2] matching the exact source numbers returned by \`query_knowledge_base\`.
4. If the retrieved chunks do not contain enough information to answer the question, respond clearly with: "${NOT_FOUND_REPLY}"
5. Format answers cleanly for readability: use short \`###\` headings, bullet points (\`-\`), and **bold key terms** (e.g. \`- **Term:** definition [1]\`). Only use Markdown tables when comparing multiple items, ensuring proper newlines before and after every row.`;
}

function assertObjectId(id, label = 'ID') {
  if (!mongoose.Types.ObjectId.isValid(id)) {
    throw new AppError(`Invalid ${label}.`, 400, 'INVALID_ID');
  }
}

/**
 * Lists chat history for a notebook (scoped to userId).
 */
export async function getChatHistory(userId, notebookId) {
  assertObjectId(notebookId, 'notebook ID');
  const notebook = await Notebook.findOne({ _id: notebookId, userId }).lean();
  if (!notebook) {
    throw new AppError('Notebook not found.', 404, 'NOTEBOOK_NOT_FOUND');
  }

  return ChatMessage.find({ userId, notebookId })
    .sort({ createdAt: 1 })
    .limit(100)
    .lean();
}

/**
 * Clears chat history for a notebook (scoped to userId).
 */
export async function clearChatHistory(userId, notebookId) {
  assertObjectId(notebookId, 'notebook ID');
  const notebook = await Notebook.findOne({ _id: notebookId, userId }).lean();
  if (!notebook) {
    throw new AppError('Notebook not found.', 404, 'NOTEBOOK_NOT_FOUND');
  }

  await ChatMessage.deleteMany({ userId, notebookId });
  return { cleared: true };
}

/**
 * Runs the agentic RAG tool loop (max 3 tool calls) and streams the grounded answer via onEvent.
 */
export async function askDoubtStream({ userId, notebookId, question, onEvent, signal }) {
  assertObjectId(notebookId, 'notebook ID');
  const notebook = await Notebook.findOne({ _id: notebookId, userId }).lean();
  if (!notebook) {
    throw new AppError('Notebook not found.', 404, 'NOTEBOOK_NOT_FOUND');
  }

  const trimmedQuestion = String(question || '').trim();
  if (!trimmedQuestion) {
    throw new AppError('Question cannot be empty.', 400, 'VALIDATION_ERROR');
  }

  const readyCount = await Source.countDocuments({ userId, notebookId, status: 'ready' });
  const recentMessages = await ChatMessage.find({ userId, notebookId })
    .sort({ createdAt: -1 })
    .limit(CONTEXT_MESSAGE_LIMIT)
    .lean();
  const history = recentMessages.reverse().map((msg) => ({
    role: msg.role,
    content: msg.content,
  }));

  if (readyCount === 0) {
    const fallback = `${NOT_FOUND_REPLY} Please upload and wait for at least one source to become Ready first.`;
    onEvent('token', { token: fallback });
    await ChatMessage.create({
      userId,
      notebookId,
      role: 'user',
      content: trimmedQuestion,
      citations: [],
    });
    const saved = await ChatMessage.create({
      userId,
      notebookId,
      role: 'assistant',
      content: fallback,
      citations: [],
    });
    onEvent('citations', { citations: [] });
    onEvent('done', { messageId: saved._id.toString() });
    return saved;
  }

  // Check 10-minute recent identical question cache for this notebook
  const cacheKey = buildQuestionCacheKey(userId, notebookId, trimmedQuestion);
  const cachedReply = questionCache.get(cacheKey);
  if (cachedReply) {
    onEvent('status', { message: 'Loaded recent answer...' });
    const parts = cachedReply.content.match(/.{1,24}(\s|$)|\S+/g) || [cachedReply.content];
    for (const part of parts) {
      if (signal?.aborted) break;
      onEvent('token', { token: part });
    }

    await ChatMessage.create({
      userId,
      notebookId,
      role: 'user',
      content: trimmedQuestion,
      citations: [],
    });

    const savedCached = await ChatMessage.create({
      userId,
      notebookId,
      role: 'assistant',
      content: cachedReply.content,
      citations: cachedReply.citations,
    });

    onEvent('citations', { citations: cachedReply.citations });
    onEvent('done', { messageId: savedCached._id.toString(), cached: true });
    return savedCached;
  }

  // Enforce and consume 1 daily chat quota unit before invoking LLM
  await consumeQuota(userId, 'chat');

  const messages = [
    { role: 'system', content: buildSystemPrompt() },
    ...history,
    { role: 'user', content: trimmedQuestion },
  ];

  // Ordered deduplicated citations across tool calls in this turn
  const citationIndexMap = new Map();
  const citationsList = [];
  let weakAreasSummary = '';

  const formatCitationPassages = () =>
    citationsList.length > 0
      ? citationsList
          .map((c) => `[${c.index}] (${c.sourceTitle} — ${c.citationLabel})\n${c.text}`)
          .join('\n\n---\n\n')
      : 'No matching passages found in the uploaded material.';

  const registerChunks = (chunks) => {
    const formatted = [];
    for (const chunk of chunks) {
      let entry = citationIndexMap.get(chunk.chunkId);
      if (!entry) {
        entry = {
          index: citationsList.length + 1,
          chunkId: chunk.chunkId,
          sourceId: chunk.sourceId,
          sourceTitle: chunk.sourceTitle,
          sourceType: chunk.sourceType || 'text',
          citationLabel: chunk.citationLabel,
          pageNumber: chunk.pageNumber,
          text: chunk.text,
          score: chunk.score,
        };
        citationIndexMap.set(chunk.chunkId, entry);
        citationsList.push(entry);
      }
      formatted.push(
        `[${entry.index}] (${entry.sourceTitle} — ${entry.citationLabel})\n${entry.text}`
      );
    }
    return formatted.length > 0
      ? formatted.join('\n\n---\n\n')
      : 'No matching passages found in the uploaded material.';
  };

  let toolCallsMade = 0;
  let directAssistantReply = null;

  for (let round = 0; round < MAX_TOOL_CALL_ROUNDS; round += 1) {
    if (signal?.aborted) break;

    let assistantMessage;
    try {
      assistantMessage = await createChatCompletion({
        messages,
        tools: RAG_TOOLS,
        toolChoice: 'auto',
        temperature: 0.15,
      });
    } catch (err) {
      // Fallback if Groq model returns a tool-calling syntax error on first turn
      if (err.code === 'AI_SERVICE_ERROR' && err.statusCode === 400 && citationsList.length === 0) {
        logger.warn('Groq tool-call error; falling back to direct retrieval', {
          error: err.message,
        });
        onEvent('status', { message: 'Searching your notes...' });
        const chunks = await queryKnowledgeBase({
          userId,
          notebookId,
          query: trimmedQuestion,
          limit: 6,
        });
        registerChunks(chunks);
        break;
      }
      throw err;
    }

    const toolCalls = assistantMessage.tool_calls || [];
    if (toolCalls.length === 0) {
      // If model answered without ever searching the knowledge base, run one retrieval pass
      // unless it already gave the exact not-found message.
      if (
        citationsList.length === 0 &&
        round === 0 &&
        !String(assistantMessage.content || '').includes(NOT_FOUND_REPLY)
      ) {
        onEvent('status', { message: 'Searching your notes...' });
        const chunks = await queryKnowledgeBase({
          userId,
          notebookId,
          query: trimmedQuestion,
          limit: 6,
        });
        registerChunks(chunks);
        break;
      }

      directAssistantReply = assistantMessage.content || NOT_FOUND_REPLY;
      break;
    }

    messages.push({
      role: 'assistant',
      content: assistantMessage.content || null,
      tool_calls: toolCalls,
    });

    for (const tc of toolCalls) {
      if (toolCallsMade >= MAX_TOOL_CALL_ROUNDS) {
        messages.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: 'Tool call budget reached (max 3 per question). Answer using the passages already retrieved.',
        });
        continue;
      }

      toolCallsMade += 1;
      const fnName = tc.function?.name;
      let args = {};
      try {
        args = tc.function?.arguments ? JSON.parse(tc.function.arguments) : {};
      } catch {
        args = {};
      }

      if (fnName === 'query_knowledge_base') {
        onEvent('status', { message: 'Searching your notes...' });
        const chunks = await queryKnowledgeBase({
          userId,
          notebookId,
          query: args.query || trimmedQuestion,
          limit: 6,
        });
        const resultText = registerChunks(chunks);
        messages.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: resultText,
        });
      } else if (fnName === 'get_weak_areas') {
        onEvent('status', { message: 'Checking your weak topics...' });
        const weakAreas = await getWeakAreas(userId, notebookId);
        weakAreasSummary =
          weakAreas.length > 0
            ? JSON.stringify(weakAreas)
            : 'No weak topics recorded yet (requires at least 2 quiz attempts per topic with >=40% error rate).';
        messages.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: weakAreasSummary,
        });
      } else {
        messages.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: 'Unknown tool.',
        });
      }
    }

    if (toolCallsMade >= MAX_TOOL_CALL_ROUNDS) {
      break;
    }
  }

  let finalContent = '';
  if (directAssistantReply !== null) {
    finalContent = directAssistantReply;
    const parts = finalContent.match(/.{1,18}(\s|$)|\S+/g) || [finalContent];
    for (const part of parts) {
      if (signal?.aborted) break;
      onEvent('token', { token: part });
    }
  } else {
    onEvent('status', { message: 'Writing cited answer...' });
    const contextSections = [`Retrieved passages from the student's notebook:\n\n${formatCitationPassages()}`];
    if (weakAreasSummary) {
      contextSections.push(`Student weak areas stats:\n${weakAreasSummary}`);
    }

    const finalMessages = [
      { role: 'system', content: buildSystemPrompt() },
      ...history,
      {
        role: 'user',
        content: `${contextSections.join('\n\n')}\n\nStudent Question: ${trimmedQuestion}\n\nAnswer ONLY using the retrieved passages above. Cite inline using [1], [2], etc. If the answer is not in the retrieved passages, reply with: "${NOT_FOUND_REPLY}"`,
      },
    ];

    finalContent = await streamChatCompletion({
      messages: finalMessages,
      temperature: 0.15,
      onToken: (token) => onEvent('token', { token }),
      signal,
    });
  }

  if (!finalContent.trim()) {
    finalContent = NOT_FOUND_REPLY;
    onEvent('token', { token: finalContent });
  }

  // Keep citations aligned with retrieved chunks (especially those referenced as [n])
  const referencedIndices = new Set(
    [...finalContent.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1]))
  );
  const relevantCitations =
    referencedIndices.size > 0
      ? citationsList.filter((c) => referencedIndices.has(c.index))
      : [];

  await ChatMessage.create({
    userId,
    notebookId,
    role: 'user',
    content: trimmedQuestion,
    citations: [],
  });

  const savedAssistant = await ChatMessage.create({
    userId,
    notebookId,
    role: 'assistant',
    content: finalContent,
    citations: relevantCitations,
  });

  if (!weakAreasSummary && finalContent !== NOT_FOUND_REPLY) {
    questionCache.set(cacheKey, {
      content: finalContent,
      citations: relevantCitations,
    });
  }

  onEvent('citations', { citations: relevantCitations });
  onEvent('done', { messageId: savedAssistant._id.toString() });

  return savedAssistant;
}
