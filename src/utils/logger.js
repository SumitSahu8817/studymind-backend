const SENSITIVE_KEYS = [
  'password',
  'passwordhash',
  'otp',
  'otphash',
  'token',
  'authorization',
  'apikey',
  'api_key',
  'secret',
  'jwt',
  'brevo',
  'groq',
  'gemini',
  'mongodb_uri',
];

/**
 * Redacts sensitive fields recursively before logging metadata.
 */
function sanitizeMeta(value, depth = 0) {
  if (depth > 4 || value === null || value === undefined) return value;
  if (typeof value !== 'object') return value;
  if (value instanceof Error) {
    return { name: value.name, message: value.message };
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeMeta(item, depth + 1));
  }

  const sanitized = {};
  for (const [key, val] of Object.entries(value)) {
    const lowerKey = key.toLowerCase();
    if (SENSITIVE_KEYS.some((sensitive) => lowerKey.includes(sensitive))) {
      sanitized[key] = '[REDACTED]';
    } else {
      sanitized[key] = sanitizeMeta(val, depth + 1);
    }
  }
  return sanitized;
}

function formatLog(level, message, meta) {
  const timestamp = new Date().toISOString();
  const base = `[${timestamp}] [${level.toUpperCase()}] ${message}`;
  if (meta === undefined) return base;
  return `${base} ${JSON.stringify(sanitizeMeta(meta))}`;
}

export const logger = {
  info(message, meta) {
    // MCP stdio transport reserves stdout exclusively for JSON-RPC frames.
    if (process.env.MCP_STDIO === 'true') {
      console.error(formatLog('info', message, meta));
      return;
    }
    console.log(formatLog('info', message, meta));
  },
  warn(message, meta) {
    console.warn(formatLog('warn', message, meta));
  },
  error(message, meta) {
    console.error(formatLog('error', message, meta));
  },
};
