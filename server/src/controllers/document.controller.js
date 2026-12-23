import { asyncHandler } from '../utils/asyncHandler.js';
import {
  uploadDocument as defaultUploadDocument,
  listDocuments as defaultListDocuments,
  getDocument as defaultGetDocument,
  createDocumentDownloadUrl as defaultCreateDocumentDownloadUrl,
  deleteDocument as defaultDeleteDocument,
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

/**
 * Factory for the individual document retrieval controller.
 *
 * @param {Function} [getDocumentFn=defaultGetDocument]
 * @returns {import('express').RequestHandler}
 */
export function createGetDocumentController(getDocumentFn = defaultGetDocument) {
  return asyncHandler(async (req, res) => {
    const document = await getDocumentFn({
      userId: req.user?.id,
      documentId: req.params.id,
    });

    res.status(200).json({
      status: 'success',
      data: {
        document,
      },
    });
  });
}

/**
 * Factory for the signed document download controller.
 *
 * @param {Function} [createDocumentDownloadUrlFn=defaultCreateDocumentDownloadUrl]
 * @returns {import('express').RequestHandler}
 */
export function createDownloadDocumentController(
  createDocumentDownloadUrlFn = defaultCreateDocumentDownloadUrl
) {
  return asyncHandler(async (req, res) => {
    const download = await createDocumentDownloadUrlFn({
      userId: req.user?.id,
      documentId: req.params.id,
    });

    res.set('Cache-Control', 'no-store');
    res.status(200).json({
      status: 'success',
      data: {
        download,
      },
    });
  });
}

/**
 * Factory for the document deletion controller.
 *
 * @param {Function} [deleteDocumentFn=defaultDeleteDocument]
 * @returns {import('express').RequestHandler}
 */
export function createDeleteDocumentController(deleteDocumentFn = defaultDeleteDocument) {
  return asyncHandler(async (req, res) => {
    const result = await deleteDocumentFn({
      userId: req.user?.id,
      documentId: req.params.id,
    });

    res.status(200).json({
      status: 'success',
      data: result,
    });
  });
}

export const uploadDocumentController = createUploadDocumentController();
export const listDocumentsController = createListDocumentsController();
export const getDocumentController = createGetDocumentController();
export const createDocumentDownloadController = createDownloadDocumentController();
export const deleteDocumentController = createDeleteDocumentController();
