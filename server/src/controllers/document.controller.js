import { asyncHandler } from '../utils/asyncHandler.js';
import { uploadDocument as defaultUploadDocument } from '../services/document.service.js';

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

export const uploadDocumentController = createUploadDocumentController();
