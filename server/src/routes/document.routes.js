import { Router } from 'express';
import { authenticate } from '../middleware/authenticate.js';
import {
  uploadMiddleware,
  handleMulterError,
  validateUploadedFile,
} from '../middleware/upload.js';
import { validateDocument } from '../utils/documentValidation.js';
import {
  uploadDocumentController,
  listDocumentsController,
} from '../controllers/document.controller.js';

/**
 * Express middleware wrapper around validateDocument(req.file).
 */
export function validateDocumentMiddleware(req, _res, next) {
  try {
    validateDocument(req.file);
    next();
  } catch (error) {
    next(error);
  }
}

/**
 * Factory for the document router, allowing middleware/controller injection in tests.
 */
export function createDocumentRouter({
  authenticateMiddleware = authenticate,
  listController = listDocumentsController,
  uploadController = uploadDocumentController,
} = {}) {
  const router = Router();

  router.get('/', authenticateMiddleware, listController);

  router.post(
    '/',
    authenticateMiddleware,
    uploadMiddleware,
    handleMulterError,
    validateUploadedFile,
    validateDocumentMiddleware,
    uploadController
  );

  return router;
}

export default createDocumentRouter();
