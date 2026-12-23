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
  getDocumentController,
  createDocumentDownloadController,
  deleteDocumentController,
} from '../controllers/document.controller.js';
import { documentIdParamsSchema } from '../validators/document.validator.js';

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

export function validateDocumentIdParam(req, _res, next) {
  try {
    req.params = documentIdParamsSchema.parse(req.params);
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
  getController = getDocumentController,
  downloadController = createDocumentDownloadController,
  deleteController = deleteDocumentController,
} = {}) {
  const router = Router();

  router.get('/', authenticateMiddleware, listController);
  router.get('/:id/download', authenticateMiddleware, validateDocumentIdParam, downloadController);
  router.get('/:id', authenticateMiddleware, validateDocumentIdParam, getController);
  router.delete('/:id', authenticateMiddleware, validateDocumentIdParam, deleteController);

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
