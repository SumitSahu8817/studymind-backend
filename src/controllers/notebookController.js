import * as notebookService from '../services/notebookService.js';
import * as sampleNotebookService from '../services/sampleNotebookService.js';

export async function listNotebooks(req, res, next) {
  try {
    const notebooks = await notebookService.listNotebooks(req.user.id);
    res.status(200).json({ success: true, notebooks });
  } catch (err) {
    next(err);
  }
}

export async function createNotebook(req, res, next) {
  try {
    const notebook = await notebookService.createNotebook(req.user.id, req.body);
    res.status(201).json({ success: true, notebook });
  } catch (err) {
    next(err);
  }
}

export async function getNotebook(req, res, next) {
  try {
    const notebook = await notebookService.getNotebookById(req.user.id, req.params.id);
    res.status(200).json({ success: true, notebook });
  } catch (err) {
    next(err);
  }
}

export async function updateNotebook(req, res, next) {
  try {
    const notebook = await notebookService.updateNotebook(req.user.id, req.params.id, req.body);
    res.status(200).json({ success: true, notebook });
  } catch (err) {
    next(err);
  }
}

export async function deleteNotebook(req, res, next) {
  try {
    const result = await notebookService.deleteNotebook(req.user.id, req.params.id);
    res.status(200).json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
}

export async function loadSampleNotebook(req, res, next) {
  try {
    const result = await sampleNotebookService.createOrGetSampleNotebook(req.user.id);
    res.status(result.created ? 201 : 200).json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
}
