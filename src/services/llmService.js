import { env, requireEnv } from '../config/env.js';
import { AppError } from '../middleware/errorHandler.js';
import { logger } from '../utils/logger.js';

const GROQ_ENDPOINT = 'https://api.groq.com/openai/v1/chat/completions';
const MAX_RETRIES = 3;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function callGroqWithRetry(payload, { stream = false } = {}) {
  const apiKey = requireEnv('GROQ_API_KEY');
  const model = env.GROQ_MODEL || 'openai/gpt-oss-120b';

  const body = {
    ...payload,
    model,
    stream,
  };

  for (let attempt = 0; attempt < MAX_RETRIES; attempt += 1) {
    let response;
    try {
      response = await fetch(GROQ_ENDPOINT, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      });
    } catch (err) {
      if (attempt === MAX_RETRIES - 1) {
        logger.error('Groq network error', { error: err.message });
        throw new AppError('Could not reach AI service. Please try again.', 502, 'AI_NETWORK_ERROR');
      }
      await sleep(800 * 2 ** attempt);
      continue;
    }

    if (response.ok) {
      return response;
    }

    const errText = await response.text().catch(() => '');
    const retryable = response.status === 429 || response.status >= 500;

    if (!retryable || attempt === MAX_RETRIES - 1) {
      logger.error('Groq API error', {
        status: response.status,
        body: errText.slice(0, 300),
      });

      if (response.status === 429) {
        throw new AppError(
          'AI is busy, try again in a few seconds.',
          429,
          'AI_RATE_LIMITED'
        );
      }

      let groqMessage = '';
      try {
        groqMessage = JSON.parse(errText)?.error?.message || '';
      } catch {
        groqMessage = '';
      }

      let userMessage = 'AI service encountered an error. Please try again.';
      if (response.status === 401) {
        userMessage = 'Invalid GROQ_API_KEY. Please check server/.env and restart the server.';
      } else if (response.status === 404) {
        userMessage = `Groq model "${model}" was not found. Check GROQ_MODEL in server/.env.`;
      } else if (!env.isProduction && groqMessage) {
        userMessage = `AI error (${response.status}): ${groqMessage}`;
      }

      const error = new AppError(
        userMessage,
        response.status >= 400 && response.status < 500 ? response.status : 502,
        'AI_SERVICE_ERROR'
      );
      error.rawBody = errText;
      throw error;
    }

    const retryAfterSec = Number(response.headers.get('retry-after'));
    const delayMs =
      Number.isFinite(retryAfterSec) && retryAfterSec > 0
        ? Math.min(retryAfterSec * 1000, 6000)
        : 1000 * 2 ** attempt + Math.floor(Math.random() * 300);

    await sleep(delayMs);
  }

  throw new AppError('AI is busy, try again in a few seconds.', 429, 'AI_RATE_LIMITED');
}

/**
 * Executes a non-streaming Groq chat completion (supports tool calling and JSON responses).
 */
export async function createChatCompletion({
  messages,
  tools,
  toolChoice,
  temperature = 0.2,
  maxTokens = 1400,
  responseFormat,
}) {
  const payload = {
    messages,
    temperature,
    max_tokens: maxTokens,
  };
  if (tools && tools.length > 0) {
    payload.tools = tools;
    if (toolChoice) payload.tool_choice = toolChoice;
  }
  if (responseFormat) {
    payload.response_format = responseFormat;
  }

  const response = await callGroqWithRetry(payload, { stream: false });
  const data = await response.json();
  const message = data?.choices?.[0]?.message;
  if (!message) {
    throw new AppError('Empty response from AI model.', 502, 'AI_EMPTY_RESPONSE');
  }
  return message;
}

/**
 * Streams token deltas from Groq SSE chat completions.
 */
export async function streamChatCompletion({
  messages,
  temperature = 0.2,
  maxTokens = 1400,
  onToken,
  signal,
}) {
  const response = await callGroqWithRetry(
    {
      messages,
      temperature,
      max_tokens: maxTokens,
    },
    { stream: true }
  );

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let fullContent = '';

  try {
    while (true) {
      if (signal?.aborted) break;
      const { value, done } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line || !line.startsWith('data:')) continue;
        const dataStr = line.slice(5).trim();
        if (dataStr === '[DONE]') return fullContent;

        try {
          const parsed = JSON.parse(dataStr);
          const delta = parsed?.choices?.[0]?.delta?.content;
          if (delta) {
            fullContent += delta;
            if (onToken) onToken(delta);
          }
        } catch {
          // Ignore partial or heartbeat JSON chunks
        }
      }
    }
  } finally {
    reader.releaseLock();
  }

  return fullContent;
}

function extractJsonText(raw) {
  const trimmed = String(raw || '').trim();
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fenceMatch) return fenceMatch[1].trim();
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }
  return trimmed;
}

/**
 * Generates strict JSON from the LLM validated against a Zod schema,
 * retrying once if the output is malformed or fails schema validation.
 */
export async function generateValidatedJson({
  systemPrompt,
  userPrompt,
  schema,
  temperature = 0.2,
  maxTokens = 2600,
}) {
  const messages = [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userPrompt },
  ];

  let lastReason = 'Invalid JSON';

  for (let attempt = 0; attempt < 2; attempt += 1) {
    let assistantMessage;
    try {
      assistantMessage = await createChatCompletion({
        messages,
        temperature,
        maxTokens,
        responseFormat: { type: 'json_object' },
      });
    } catch (err) {
      // Some models reject response_format=json_object on certain prompts; retry without it
      if (err.statusCode === 400) {
        assistantMessage = await createChatCompletion({
          messages,
          temperature,
          maxTokens,
        });
      } else {
        throw err;
      }
    }

    const rawText = assistantMessage.content || '';
    try {
      const jsonText = extractJsonText(rawText);
      const parsed = JSON.parse(jsonText);
      const validated = schema.safeParse(parsed);

      if (validated.success) {
        return validated.data;
      }

      lastReason = validated.error.issues
        .slice(0, 4)
        .map((i) => `${i.path.join('.') || 'root'}: ${i.message}`)
        .join('; ');
    } catch (parseErr) {
      lastReason = parseErr.message;
    }

    if (attempt === 0) {
      logger.warn('LLM JSON validation failed; retrying once', { reason: lastReason });
      messages.push({ role: 'assistant', content: rawText });
      messages.push({
        role: 'user',
        content: `Your previous response failed JSON/schema validation (${lastReason}). Return ONLY a valid JSON object matching the exact schema requested, with no markdown fences or extra text.`,
      });
    }
  }

  throw new AppError(
    'AI returned an unexpected format. Please try generating again.',
    502,
    'AI_INVALID_JSON'
  );
}
