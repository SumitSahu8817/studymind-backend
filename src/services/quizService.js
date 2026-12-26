import mongoose from 'mongoose';
import { z } from 'zod';
import { Notebook } from '../models/Notebook.js';
import { Source } from '../models/Source.js';
import { Chunk } from '../models/Chunk.js';
import { QuizAttempt } from '../models/QuizAttempt.js';
import { TopicStat } from '../models/TopicStat.js';
import { AppError } from '../middleware/errorHandler.js';
import { generateValidatedJson } from './llmService.js';
import { queryKnowledgeBase, getWeakAreas } from './retrievalService.js';
import { consumeQuota } from './quotaService.js';
import { invalidateNotebookQuestionCache } from '../utils/cache.js';
import { buildRefContext, resolveItemCitation } from '../utils/chunkMatcher.js';

const mcqSchema = z.object({
  question: z.string().trim().min(5),
  options: z.array(z.string().trim().min(1)).length(4),
  correctIndex: z.number().int().min(0).max(3),
  topic: z.string().trim().min(2).max(120),
  citation: z.string().trim().min(1),
  refId: z.coerce.number().int().positive().optional(),
  chunkId: z.string().trim().optional().default(''),
  explanation: z.string().trim().min(5),
  wrongOptionReasons: z.array(z.string().trim()).length(4),
});

const quizPayloadSchema = z.object({
  questions: z.array(mcqSchema).min(1),
});

function assertObjectId(id, label = 'ID') {
  if (!mongoose.Types.ObjectId.isValid(id)) {
    throw new AppError(`Invalid ${label}.`, 400, 'INVALID_ID');
  }
}

async function getNotebookOrThrow(userId, notebookId) {
  assertObjectId(notebookId, 'notebook ID');
  const notebook = await Notebook.findOne({ _id: notebookId, userId }).lean();
  if (!notebook) {
    throw new AppError('Notebook not found.', 404, 'NOTEBOOK_NOT_FOUND');
  }
  return notebook;
}

/**
 * Generates MCQs grounded in retrieved chunks (general, weak_topics, or topic mode).
 */
export async function generateQuiz(
  userId,
  notebookId,
  { mode = 'general', topic = '', count = 5 } = {}
) {
  await getNotebookOrThrow(userId, notebookId);
  const minCount = mode === 'topic' ? 1 : 3;
  const targetCount = Math.min(Math.max(Number(count) || 5, minCount), 10);

  const readySources = await Source.find({ userId, notebookId, status: 'ready' }).lean();
  if (readySources.length === 0) {
    throw new AppError(
      'Upload and index at least one Ready source before generating a quiz.',
      400,
      'NO_READY_SOURCES'
    );
  }
  const sourceMetaMap = new Map(readySources.map((s) => [s._id.toString(), s]));

  let selectedChunks = [];
  let focusTopics = [];

  if (mode === 'topic' || (mode === 'weak_topics' && topic.trim())) {
    focusTopics = [topic.trim()];
    if (!focusTopics[0]) {
      throw new AppError('Topic is required for targeted MCQ generation.', 400, 'VALIDATION_ERROR');
    }
    selectedChunks = await queryKnowledgeBase({
      userId,
      notebookId,
      query: focusTopics[0],
      limit: 10,
    });
  } else if (mode === 'weak_topics') {
    const weakAreas = await getWeakAreas(userId, notebookId);
    if (weakAreas.length > 0) {
      focusTopics = weakAreas.slice(0, 4).map((w) => w.topic);
    } else {
      throw new AppError(
        'No weak topics identified yet. Complete a general quiz first (weak topics have >=40% error rate with at least 2 attempts).',
        400,
        'NO_WEAK_TOPICS'
      );
    }

    const queryStr = focusTopics.join(', ');
    selectedChunks = await queryKnowledgeBase({
      userId,
      notebookId,
      query: queryStr,
      limit: 10,
    });
  } else {
    const allChunks = await Chunk.find({
      userId,
      notebookId,
      sourceId: { $in: readySources.map((s) => s._id) },
    })
      .sort({ sourceId: 1, chunkIndex: 1 })
      .select('_id sourceId text citationLabel')
      .lean();

    const maxChunks = 16;
    if (allChunks.length <= maxChunks) {
      selectedChunks = allChunks;
    } else {
      const step = allChunks.length / maxChunks;
      for (let i = 0; i < maxChunks; i += 1) {
        selectedChunks.push(allChunks[Math.floor(i * step)]);
      }
    }
  }

  if (selectedChunks.length === 0) {
    throw new AppError('No indexed chunks found to generate quiz questions.', 400, 'NO_CHUNKS');
  }

  await consumeQuota(userId, 'generation');

  const { contextText, refMap, candidates } = buildRefContext(selectedChunks, sourceMetaMap);

  const focusDirective =
    mode === 'weak_topics' || mode === 'topic'
      ? `Generate questions ONLY about these topic(s): ${focusTopics.join(', ')}.`
      : 'Cover diverse key topics from the provided passages.';

  const systemPrompt = `You are StudyMind, a college exam & placement MCQ generator.
Create exactly ${targetCount} multiple-choice questions grounded STRICTLY in the provided passages.
${focusDirective}

Each passage begins with "[Ref #N | Citation: Source Title • Page/Label]".
Rules for each question:
- "question": clear exam-style question.
- "options": array of exactly 4 distinct answer choices.
- "correctIndex": integer 0, 1, 2, or 3 indicating the single correct option.
- "topic": short 2-4 word topic tag (e.g. "Normalization", "Deadlock Avoidance").
- "refId": integer N of the passage supporting the answer.
- "citation": exact "Source Title • Page/Label" from the passage supporting the answer.
- "explanation": clear explanation of why the correct option is right based on the notes.
- "wrongOptionReasons": array of 4 strings (index 0..3). For the correct index put "Correct answer."; for each wrong option index explain concisely why that specific option is wrong or misleading according to the notes.

Return ONLY valid JSON:
{
  "questions": [
    {
      "question": "string",
      "options": ["A", "B", "C", "D"],
      "correctIndex": 0,
      "topic": "string",
      "refId": 1,
      "citation": "string",
      "explanation": "string",
      "wrongOptionReasons": ["Correct answer.", "why B is wrong", "why C is wrong", "why D is wrong"]
    }
  ]
}`;

  const parsed = await generateValidatedJson({
    systemPrompt,
    userPrompt: `Study passages:\n\n${contextText}`,
    schema: quizPayloadSchema,
    temperature: 0.25,
    maxTokens: 3200,
  });

  const ctx = { refMap, candidates };
  const resolvedQuestions = parsed.questions.slice(0, targetCount).map((q) => {
    const resolved = resolveItemCitation(
      {
        refId: q.refId,
        chunkId: q.chunkId,
        citation: q.citation,
        snippet: `${q.question} ${q.explanation}`,
      },
      ctx
    );
    return {
      question: q.question,
      options: q.options,
      correctIndex: q.correctIndex,
      topic: q.topic,
      citation: resolved.citation,
      chunkId: resolved.chunkId,
      explanation: q.explanation,
      wrongOptionReasons: q.wrongOptionReasons,
    };
  });

  return {
    mode,
    focusTopics,
    questions: resolvedQuestions,
  };
}

function buildGradedResults(questions, answers) {
  let score = 0;
  const wrongTopicsSet = new Set();

  const results = questions.map((q, idx) => {
    const chosenIndex = answers[idx];
    const isCorrect = chosenIndex === q.correctIndex;
    if (isCorrect) {
      score += 1;
    } else {
      wrongTopicsSet.add(q.topic);
    }

    const whyWrong =
      !isCorrect && chosenIndex >= 0 && chosenIndex <= 3
        ? q.wrongOptionReasons?.[chosenIndex] || 'This option does not match the source material.'
        : '';

    return {
      index: idx,
      question: q.question,
      options: q.options,
      topic: q.topic,
      citation: q.citation,
      chunkId: q.chunkId || '',
      chosenIndex,
      correctIndex: q.correctIndex,
      isCorrect,
      whyWrong,
      whyRight: q.explanation,
    };
  });

  return {
    score,
    totalQuestions: questions.length,
    percentage: Math.round((score / questions.length) * 100),
    wrongTopics: [...wrongTopicsSet],
    results,
  };
}

/**
 * Grades a submitted quiz, updates TopicStat per topic, and persists QuizAttempt.
 */
export async function submitQuizAttempt(userId, notebookId, { questions, answers, mode = 'general' }) {
  await getNotebookOrThrow(userId, notebookId);

  if (answers.length !== questions.length) {
    throw new AppError(
      'Answers count must match questions count.',
      400,
      'VALIDATION_ERROR'
    );
  }

  const graded = buildGradedResults(questions, answers);
  const topicUpdates = new Map(); // topic -> { attempts, wrongCount }

  graded.results.forEach((item) => {
    const prev = topicUpdates.get(item.topic) || { attempts: 0, wrongCount: 0 };
    prev.attempts += 1;
    if (!item.isCorrect) prev.wrongCount += 1;
    topicUpdates.set(item.topic, prev);
  });

  // Persist QuizAttempt and update TopicStat concurrently
  const statOps = [...topicUpdates.entries()].map(([topicName, counts]) =>
    TopicStat.findOneAndUpdate(
      { userId, notebookId, topic: topicName },
      {
        $inc: {
          attempts: counts.attempts,
          wrongCount: counts.wrongCount,
        },
      },
      { upsert: true, new: true }
    )
  );

  const [attempt] = await Promise.all([
    QuizAttempt.create({
      userId,
      notebookId,
      mode,
      questions,
      answers,
      score: graded.score,
      totalQuestions: graded.totalQuestions,
      wrongTopics: graded.wrongTopics,
    }),
    ...statOps,
  ]);

  const weakAreas = await getTopicStats(userId, notebookId);
  invalidateNotebookQuestionCache(userId.toString(), notebookId.toString());

  return {
    attemptId: attempt._id.toString(),
    ...graded,
    topicStats: weakAreas,
  };
}

/**
 * Returns all topic stats for a notebook, flagging weak topics (>= 40% error with >= 2 attempts).
 */
export async function getTopicStats(userId, notebookId) {
  await getNotebookOrThrow(userId, notebookId);

  const stats = await TopicStat.find({ userId, notebookId }).lean();
  return stats
    .map((item) => {
      const errorRate = item.attempts > 0 ? item.wrongCount / item.attempts : 0;
      return {
        _id: item._id.toString(),
        topic: item.topic,
        attempts: item.attempts,
        wrongCount: item.wrongCount,
        correctCount: Math.max(0, item.attempts - item.wrongCount),
        accuracy:
          item.attempts > 0
            ? Math.round(((item.attempts - item.wrongCount) / item.attempts) * 100)
            : 0,
        errorRate: Number(errorRate.toFixed(2)),
        isWeak: item.attempts >= 2 && errorRate >= 0.4,
      };
    })
    .sort((a, b) => Number(b.isWeak) - Number(a.isWeak) || b.errorRate - a.errorRate || b.attempts - a.attempts);
}

/**
 * Returns past quiz attempts for a notebook.
 */
export async function getQuizHistory(userId, notebookId) {
  await getNotebookOrThrow(userId, notebookId);

  return QuizAttempt.find({ userId, notebookId })
    .sort({ createdAt: -1 })
    .limit(20)
    .select('mode score totalQuestions wrongTopics createdAt')
    .lean();
}

/**
 * Fetches a single graded quiz attempt with full explanations & citations (owner-only).
 */
export async function getQuizAttemptById(userId, notebookId, attemptId) {
  await getNotebookOrThrow(userId, notebookId);
  assertObjectId(attemptId, 'attempt ID');

  const attempt = await QuizAttempt.findOne({ _id: attemptId, notebookId, userId }).lean();
  if (!attempt) {
    throw new AppError('Quiz attempt not found.', 404, 'QUIZ_ATTEMPT_NOT_FOUND');
  }

  const graded = buildGradedResults(attempt.questions || [], attempt.answers || []);
  return {
    attemptId: attempt._id.toString(),
    mode: attempt.mode,
    createdAt: attempt.createdAt,
    questions: attempt.questions || [],
    ...graded,
  };
}
