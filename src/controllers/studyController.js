import * as studyService from '../services/studyService.js';
import * as quizService from '../services/quizService.js';

export async function getCheatSheet(req, res, next) {
  try {
    const sourceId = req.query.sourceId || null;
    const cheatSheet = await studyService.getCachedCheatSheet(
      req.user.id,
      req.params.id,
      sourceId
    );
    res.status(200).json({ success: true, cheatSheet });
  } catch (err) {
    next(err);
  }
}

export async function generateCheatSheet(req, res, next) {
  try {
    const result = await studyService.generateCheatSheet(req.user.id, req.params.id, req.body);
    res.status(200).json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
}

export async function listFlashcards(req, res, next) {
  try {
    const sets = await studyService.listFlashcardSets(req.user.id, req.params.id);
    res.status(200).json({ success: true, sets });
  } catch (err) {
    next(err);
  }
}

export async function generateFlashcards(req, res, next) {
  try {
    const set = await studyService.generateFlashcards(req.user.id, req.params.id, req.body);
    res.status(201).json({ success: true, set });
  } catch (err) {
    next(err);
  }
}

export async function generateQuiz(req, res, next) {
  try {
    const quiz = await quizService.generateQuiz(req.user.id, req.params.id, req.body);
    res.status(200).json({ success: true, ...quiz });
  } catch (err) {
    next(err);
  }
}

export async function submitQuiz(req, res, next) {
  try {
    const result = await quizService.submitQuizAttempt(req.user.id, req.params.id, req.body);
    res.status(201).json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
}

export async function getQuizHistory(req, res, next) {
  try {
    const attempts = await quizService.getQuizHistory(req.user.id, req.params.id);
    res.status(200).json({ success: true, attempts });
  } catch (err) {
    next(err);
  }
}

export async function getQuizAttempt(req, res, next) {
  try {
    const attempt = await quizService.getQuizAttemptById(
      req.user.id,
      req.params.id,
      req.params.attemptId
    );
    res.status(200).json({ success: true, attempt });
  } catch (err) {
    next(err);
  }
}

export async function getWeakAreas(req, res, next) {
  try {
    const stats = await quizService.getTopicStats(req.user.id, req.params.id);
    res.status(200).json({ success: true, stats });
  } catch (err) {
    next(err);
  }
}
