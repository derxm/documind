import { asyncHandler } from '../utils/asyncHandler.js';
import {
  uploadDocument as defaultUploadDocument,
  listDocuments as defaultListDocuments,
} from '../services/document.service.js';
import { listDocumentsQuerySchema } from '../validators/document.validator.js';

/**
 * Factory for the document upload controller, allowing service injection in tests.
 *
 * @param {Function} [uploadDocumentFn=defaultUploadDocument]
 * @returns {import('express').RequestHandler}
 */
export function createUploadDocumentController(uploadDocumentFn = defaultUploadDocument) {
  return asyncHandler(async (req, res) => {
    const document = await uploadDocumentFn({
      userId: req.user?.id,
      file: req.file,
    });

    res.status(201).json({
      status: 'success',
      data: {
        document,
      },
    });
  });
}

/**
 * Factory for the document listing controller, allowing service injection in tests.
 *
 * @param {Function} [listDocumentsFn=defaultListDocuments]
 * @returns {import('express').RequestHandler}
 */
export function createListDocumentsController(listDocumentsFn = defaultListDocuments) {
  return asyncHandler(async (req, res) => {
    const query = listDocumentsQuerySchema.parse(req.query);
    const result = await listDocumentsFn({
      userId: req.user?.id,
      query,
    });

    res.status(200).json({
      status: 'success',
      data: result,
    });
  });
}

export const uploadDocumentController = createUploadDocumentController();
export const listDocumentsController = createListDocumentsController();
