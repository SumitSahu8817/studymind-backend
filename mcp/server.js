import './stdioEnv.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { connectDB, disconnectDB } from '../src/config/db.js';
import { requireEnv } from '../src/config/env.js';
import { User } from '../src/models/User.js';
import { queryKnowledgeBase, getWeakAreas } from '../src/services/retrievalService.js';
import { generateCheatSheet } from '../src/services/studyService.js';
import { generateQuiz } from '../src/services/quizService.js';
import { logger } from '../src/utils/logger.js';

const objectIdSchema = z
  .string()
  .trim()
  .regex(/^[a-f\d]{24}$/i, 'Must be a valid 24-character MongoDB ObjectId');

/**
 * Verifies MCP_USER_TOKEN (JWT) from env and returns the scoped authenticated userId.
 */
async function authenticateMcpUser() {
  const token = requireEnv('MCP_USER_TOKEN');
  const secret = requireEnv('JWT_SECRET');

  let payload;
  try {
    payload = jwt.verify(token, secret);
  } catch {
    throw new Error('MCP_USER_TOKEN is invalid or expired. Generate a fresh JWT via login.');
  }

  const user = await User.findById(payload.sub).select('_id email name isVerified').lean();
  if (!user || !user.isVerified) {
    throw new Error('Authenticated MCP user not found or unverified.');
  }

  return {
    userId: user._id.toString(),
    email: user.email,
    name: user.name,
  };
}

function toolJson(data) {
  return {
    content: [
      {
        type: 'text',
        text: JSON.stringify(data, null, 2),
      },
    ],
  };
}

function toolError(err) {
  return {
    isError: true,
    content: [
      {
        type: 'text',
        text: err instanceof Error ? err.message : String(err),
      },
    ],
  };
}

export function createStudyMindMcpServer(getUserId) {
  const server = new McpServer({
    name: 'studymind-mcp',
    version: '1.0.0',
  });

  server.registerTool(
    'query_knowledge_base',
    {
      title: 'Query Knowledge Base',
      description:
        "Semantic vector search across the authenticated user's uploaded study material in a notebook. Returns top matching chunks with citations.",
      inputSchema: {
        notebookId: objectIdSchema.describe('MongoDB ID of the target StudyMind notebook'),
        query: z.string().trim().min(1).max(1000).describe('Question or search query'),
      },
    },
    async (args) => {
      try {
        const userId = await getUserId();
        const chunks = await queryKnowledgeBase({
          userId,
          notebookId: args.notebookId,
          query: args.query,
          limit: 6,
        });
        return toolJson({
          notebookId: args.notebookId,
          query: args.query,
          count: chunks.length,
          results: chunks.map((c, idx) => ({
            index: idx + 1,
            chunkId: c.chunkId,
            sourceTitle: c.sourceTitle,
            sourceType: c.sourceType || 'text',
            citationLabel: c.citationLabel,
            pageNumber: c.pageNumber,
            score: c.score,
            text: c.text,
          })),
        });
      } catch (err) {
        return toolError(err);
      }
    }
  );

  server.registerTool(
    'extract_cheat_sheet',
    {
      title: 'Extract Cheat Sheet',
      description:
        'Extracts or retrieves cached formulas, definitions, and high-yield exam points with citations for a notebook (or optional sourceId).',
      inputSchema: {
        notebookId: objectIdSchema.describe('MongoDB ID of the target StudyMind notebook'),
        sourceId: objectIdSchema
          .optional()
          .describe('Optional MongoDB ID of a specific source inside the notebook'),
      },
    },
    async (args) => {
      try {
        const userId = await getUserId();
        const { cheatSheet, cached } = await generateCheatSheet(userId, args.notebookId, {
          sourceId: args.sourceId || null,
          regenerate: false,
        });
        return toolJson({
          notebookId: args.notebookId,
          sourceId: args.sourceId || null,
          cached,
          ...cheatSheet.content,
        });
      } catch (err) {
        return toolError(err);
      }
    }
  );

  server.registerTool(
    'get_weak_areas',
    {
      title: 'Get Weak Areas',
      description:
        'Lists weak quiz topics (>=40% error rate with at least 2 attempts) and accuracy stats for a notebook.',
      inputSchema: {
        notebookId: objectIdSchema.describe('MongoDB ID of the target StudyMind notebook'),
      },
    },
    async (args) => {
      try {
        const userId = await getUserId();
        const weakTopics = await getWeakAreas(userId, args.notebookId);
        return toolJson({
          notebookId: args.notebookId,
          count: weakTopics.length,
          weakTopics,
        });
      } catch (err) {
        return toolError(err);
      }
    }
  );

  server.registerTool(
    'generate_targeted_mcqs',
    {
      title: 'Generate Targeted MCQs',
      description:
        'Generates 1 to 10 multiple-choice questions on a specific topic grounded in retrieved chunks from the notebook.',
      inputSchema: {
        notebookId: objectIdSchema.describe('MongoDB ID of the target StudyMind notebook'),
        topic: z.string().trim().min(1).max(120).describe('Topic to generate practice MCQs for'),
        count: z
          .number()
          .int()
          .min(1)
          .max(10)
          .optional()
          .default(5)
          .describe('Number of MCQs to generate (1-10)'),
      },
    },
    async (args) => {
      try {
        const userId = await getUserId();
        const quiz = await generateQuiz(userId, args.notebookId, {
          mode: 'topic',
          topic: args.topic,
          count: args.count,
        });
        return toolJson({
          notebookId: args.notebookId,
          topic: args.topic,
          count: quiz.questions.length,
          questions: quiz.questions,
        });
      } catch (err) {
        return toolError(err);
      }
    }
  );

  return server;
}

async function main() {
  await connectDB();
  const auth = await authenticateMcpUser();
  logger.info('StudyMind MCP server authenticated', { email: auth.email });

  const server = createStudyMindMcpServer(async () => auth.userId);
  const transport = new StdioServerTransport();
  await server.connect(transport);
  logger.info('StudyMind MCP stdio transport ready');

  const shutdown = async () => {
    await server.close().catch(() => {});
    await disconnectDB().catch(() => {});
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

const isEntrypoint =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isEntrypoint) {
  main().catch(async (err) => {
    logger.error('StudyMind MCP fatal startup error', { error: err.message });
    await disconnectDB().catch(() => {});
    process.exit(1);
  });
}
