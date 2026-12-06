import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dotenvResult = dotenv.config({ path: path.resolve(__dirname, '../../.env') });
if (dotenvResult.parsed) {
  for (const [key, val] of Object.entries(dotenvResult.parsed)) {
    if (!process.env[key]) {
      process.env[key] = val;
    }
  }
}

/**
 * Helper to coerce numeric environment variables cleanly.
 */
const positiveInt = (defaultVal) =>
  z.coerce.number().int().positive().default(defaultVal);

/**
 * Environment validation schema.
 * Core Phase 1 vars (PORT, NODE_ENV, MONGODB_URI, CLIENT_URL, limits) are validated strictly now.
 * Phase-specific API keys (JWT, Brevo, Groq, Gemini) are parsed safely here and enforced
 * by their respective services/phases so Phase 1 setup can be verified immediately.
 */
const envSchema = z.object({
  PORT: positiveInt(5000),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  MONGODB_URI: z
    .string()
    .trim()
    .min(1, 'MONGODB_URI is required in server/.env'),
  CLIENT_URL: z
    .string()
    .trim()
    .default('http://localhost:5173')
    .refine(
      (val) =>
        val
          .split(',')
          .map((u) => u.trim())
          .filter(Boolean)
          .every((u) => z.string().url().safeParse(u).success),
      'CLIENT_URL must contain one or more valid comma-separated URLs'
    ),

  // Auth & Email (enforced in Phase 2)
  JWT_SECRET: z.string().trim().optional().default(''),
  JWT_EXPIRES_IN: z.string().trim().default('7d'),
  BREVO_API_KEY: z.string().trim().optional().default(''),
  BREVO_SENDER_EMAIL: z.string().trim().optional().default(''),
  BREVO_SENDER_NAME: z.string().trim().default('StudyMind'),
  ADMIN_EMAILS: z.string().trim().optional().default(''),

  // AI & Embeddings (enforced in Phase 3 & 4)
  GROQ_API_KEY: z.string().trim().optional().default(''),
  GROQ_MODEL: z.string().trim().default('openai/gpt-oss-120b'),
  GEMINI_API_KEY: z.string().trim().optional().default(''),
  EMBEDDING_MODEL: z.string().trim().default('gemini-embedding-001'),
  EMBEDDING_DIMENSIONS: positiveInt(768),

  // MCP (enforced in Phase 6)
  MCP_USER_TOKEN: z.string().trim().optional().default(''),

  // Ingestion & Quota Limits
  MAX_PDF_MB: positiveInt(10),
  MAX_IMAGE_MB: positiveInt(5),
  MAX_TEXT_CHARS: positiveInt(50000),
  DAILY_CHAT_LIMIT: positiveInt(50),
  DAILY_UPLOAD_LIMIT: positiveInt(10),
  DAILY_GENERATION_LIMIT: positiveInt(10),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  const formatted = parsed.error.issues
    .map((issue) => `  - ${issue.path.join('.') || 'env'}: ${issue.message}`)
    .join('\n');
  console.error(`\n[StudyMind] Invalid environment configuration:\n${formatted}\n`);
  process.exit(1);
}

export const env = {
  ...parsed.data,
  isProduction: parsed.data.NODE_ENV === 'production',
  adminEmails: parsed.data.ADMIN_EMAILS
    .split(',')
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean),
};

/**
 * Ensures a specific phase-dependent environment variable is configured before use.
 */
export function requireEnv(key) {
  const value = env[key];
  if (!value) {
    throw new Error(`Missing required environment variable: ${key}`);
  }
  return value;
}
