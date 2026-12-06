import multer from 'multer';
import { env } from '../config/env.js';
import { AppError } from './errorHandler.js';

const storage = multer.memoryStorage();

function createUploadMiddleware({ maxMb, allowedMimes, fieldName, invalidTypeMessage }) {
  const upload = multer({
    storage,
    limits: {
      fileSize: maxMb * 1024 * 1024,
      files: 1,
    },
    fileFilter: (_req, file, cb) => {
      if (!allowedMimes.includes(file.mimetype)) {
        return cb(new AppError(invalidTypeMessage, 400, 'INVALID_FILE_TYPE'));
      }
      return cb(null, true);
    },
  }).single(fieldName);

  return (req, res, next) => {
    upload(req, res, (err) => {
      if (!err) return next();
      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          return next(
            new AppError(`File exceeds maximum allowed size of ${maxMb} MB.`, 400, 'FILE_TOO_LARGE')
          );
        }
        return next(new AppError(err.message, 400, 'UPLOAD_ERROR'));
      }
      return next(err);
    });
  };
}

export const uploadPdfMiddleware = createUploadMiddleware({
  maxMb: env.MAX_PDF_MB,
  allowedMimes: ['application/pdf'],
  fieldName: 'file',
  invalidTypeMessage: 'Only PDF files are allowed.',
});

export const uploadImageMiddleware = createUploadMiddleware({
  maxMb: env.MAX_IMAGE_MB,
  allowedMimes: ['image/png', 'image/jpeg', 'image/jpg', 'image/webp'],
  fieldName: 'image',
  invalidTypeMessage: 'Only PNG, JPG, and WEBP images are supported.',
});
