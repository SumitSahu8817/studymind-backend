import * as chatService from '../services/chatService.js';

export async function getChatHistory(req, res, next) {
  try {
    const messages = await chatService.getChatHistory(req.user.id, req.params.id);
    res.status(200).json({ success: true, messages });
  } catch (err) {
    next(err);
  }
}

export async function clearChatHistory(req, res, next) {
  try {
    const result = await chatService.clearChatHistory(req.user.id, req.params.id);
    res.status(200).json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
}

/**
 * Streams an agentic RAG answer over Server-Sent Events (SSE).
 */
export async function streamChat(req, res, next) {
  const controller = new AbortController();
  let sseStarted = false;

  const writeSse = (event, data) => {
    if (res.writableEnded) return;
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  req.on('close', () => {
    controller.abort();
  });

  try {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    sseStarted = true;

    await chatService.askDoubtStream({
      userId: req.user.id,
      notebookId: req.params.id,
      question: req.body.question,
      signal: controller.signal,
      onEvent: (event, data) => writeSse(event, data),
    });

    if (!res.writableEnded) {
      res.end();
    }
  } catch (err) {
    if (!sseStarted) {
      return next(err);
    }
    writeSse('error', {
      code: err.code || 'CHAT_ERROR',
      message: err.message || 'Failed to generate response.',
    });
    if (!res.writableEnded) {
      res.end();
    }
  }
  return undefined;
}
