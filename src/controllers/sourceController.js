import * as ingestionService from '../services/ingestionService.js';
import * as chunkService from '../services/chunkService.js';

export async function runOcr(req, res, next) {
  try {
    const result = await ingestionService.runImageOcr(req.file);
    res.status(200).json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
}

export async function listSources(req, res, next) {
  try {
    const sources = await ingestionService.listSources(req.user.id, req.params.id);
    res.status(200).json({ success: true, sources });
  } catch (err) {
    next(err);
  }
}

export async function getSource(req, res, next) {
  try {
    const source = await ingestionService.getSourceById(
      req.user.id,
      req.params.id,
      req.params.sourceId
    );
    res.status(200).json({ success: true, source });
  } catch (err) {
    next(err);
  }
}

export async function uploadPdfSource(req, res, next) {
  try {
    const source = await ingestionService.ingestPdfSource(
      req.user.id,
      req.params.id,
      req.file,
      req.body?.title
    );
    res.status(202).json({ success: true, source });
  } catch (err) {
    next(err);
  }
}

export async function createTextSource(req, res, next) {
  try {
    const source = await ingestionService.ingestTextSource(req.user.id, req.params.id, req.body);
    res.status(202).json({ success: true, source });
  } catch (err) {
    next(err);
  }
}

export async function deleteSource(req, res, next) {
  try {
    const result = await ingestionService.deleteSource(
      req.user.id,
      req.params.id,
      req.params.sourceId
    );
    res.status(200).json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
}

export async function getChunkDetail(req, res, next) {
  try {
    const chunk = await chunkService.getChunkDetail(
      req.user.id,
      req.params.id,
      req.params.chunkId
    );
    res.status(200).json({ success: true, chunk });
  } catch (err) {
    next(err);
  }
}

export async function resolveChunk(req, res, next) {
  try {
    const chunk = await chunkService.resolveChunkForCitation(req.user.id, req.params.id, {
      citation: req.query.citation || '',
      snippet: req.query.snippet || '',
    });
    res.status(200).json({ success: true, chunk });
  } catch (err) {
    next(err);
  }
}
