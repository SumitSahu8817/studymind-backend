import * as shareService from '../services/shareService.js';

export async function toggleShare(req, res, next) {
  try {
    const notebook = await shareService.toggleNotebookSharing(
      req.user.id,
      req.params.id,
      req.body.isPublic
    );
    res.status(200).json({ success: true, notebook });
  } catch (err) {
    next(err);
  }
}

export async function getSharedNotebook(req, res, next) {
  try {
    const data = await shareService.getSharedNotebook(req.params.shareToken);
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

export async function copySharedNotebook(req, res, next) {
  try {
    const result = await shareService.copySharedNotebookToUser(
      req.user.id,
      req.params.shareToken
    );
    res.status(201).json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
}

export async function getDemoWorkspace(_req, res, next) {
  try {
    const data = await shareService.getDemoWorkspace();
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

export async function streamDemoChat(req, res, next) {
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

    await shareService.askDemoDoubtStream({
      question: req.body.question,
      history: req.body.history,
      signal: controller.signal,
      onEvent: (event, data) => writeSse(event, data),
    });

    if (!res.writableEnded) {
      res.end();
    }
  } catch (err) {
    if (!sseStarted) return next(err);
    writeSse('error', {
      code: err.code || 'CHAT_ERROR',
      message: err.message || 'Failed to generate demo response.',
    });
    if (!res.writableEnded) res.end();
  }
  return undefined;
}
