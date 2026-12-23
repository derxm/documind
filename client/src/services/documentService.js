import api from './api.js';
import { mapBackendDocumentToUi } from '../utils/documentMapper.js';

const UPLOAD_TIMEOUT_MS = 60000;

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function isSafeNonNegativeInteger(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function isValidDocumentDto(dto) {
  return (
    dto !== null &&
    typeof dto === 'object' &&
    isNonEmptyString(dto.id) &&
    isNonEmptyString(dto.originalName)
  );
}

function requireValidDocumentDto(dto, operation) {
  if (!isValidDocumentDto(dto)) {
    throw new Error(`Invalid ${operation} document response`);
  }
  return dto;
}

function isValidPagination(pagination) {
  return (
    pagination !== null &&
    typeof pagination === 'object' &&
    Number.isSafeInteger(pagination.page) &&
    pagination.page >= 1 &&
    Number.isSafeInteger(pagination.limit) &&
    pagination.limit >= 1 &&
    isSafeNonNegativeInteger(pagination.totalCount) &&
    isSafeNonNegativeInteger(pagination.totalPages) &&
    typeof pagination.hasNextPage === 'boolean' &&
    typeof pagination.hasPreviousPage === 'boolean'
  );
}

function isValidStatistics(statistics) {
  if (
    statistics === null ||
    typeof statistics !== 'object' ||
    !isSafeNonNegativeInteger(statistics.total) ||
    !isSafeNonNegativeInteger(statistics.processed) ||
    !isSafeNonNegativeInteger(statistics.processing) ||
    !isSafeNonNegativeInteger(statistics.failed)
  ) {
    return false;
  }
  return statistics.processed + statistics.processing + statistics.failed === statistics.total;
}

function requireValidDownloadUrl(url) {
  if (!isNonEmptyString(url)) {
    throw new Error('Invalid document download response');
  }

  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error();
    }
  } catch {
    throw new Error('Invalid document download response');
  }
}

/**
 * Factory for the document API service, allowing Axios client injection in tests
 * while reusing the shared `api` instance in production.
 *
 * @param {import('axios').AxiosInstance} [apiClient=api]
 */
export function createDocumentService(apiClient = api) {
  /**
   * Fetch paginated documents, pagination metadata, and aggregate user statistics.
   *
   * @param {Object} [params={}]
   * @param {{ signal?: AbortSignal }} [options={}]
   */
  async function listDocuments(params = {}, options = {}) {
    const config = { params };
    if (options.signal) {
      config.signal = options.signal;
    }

    const response = await apiClient.get('/documents', config);
    const data = response.data?.data ?? {};

    if (!Array.isArray(data.documents)) {
      throw new Error('Invalid document list response');
    }
    if (!isValidPagination(data.pagination)) {
      throw new Error('Invalid document list pagination');
    }
    if (!isValidStatistics(data.statistics)) {
      throw new Error('Invalid document list statistics');
    }
    if (!data.documents.every((dto) => isValidDocumentDto(dto))) {
      throw new Error('Invalid document list response');
    }

    return {
      documents: data.documents.map(mapBackendDocumentToUi),
      pagination: data.pagination,
      statistics: data.statistics,
    };
  }

  /**
   * Upload a single PDF or DOCX file via multipart/form-data.
   *
   * @param {File | Blob} file
   * @param {{ onUploadProgress?: Function, signal?: AbortSignal }} [options={}]
   */
  async function uploadDocument(file, options = {}) {
    const formData = new FormData();
    formData.append('file', file);

    // Override the shared api instance's default application/json header so Axios/browser
    // sets multipart/form-data with the generated boundary automatically.
    const config = {
      timeout: UPLOAD_TIMEOUT_MS,
      headers: {
        'Content-Type': undefined,
      },
    };

    if (options.onUploadProgress) {
      config.onUploadProgress = options.onUploadProgress;
    }
    if (options.signal) {
      config.signal = options.signal;
    }

    const response = await apiClient.post('/documents', formData, config);
    const document = requireValidDocumentDto(
      response.data?.data?.document,
      'upload'
    );
    return mapBackendDocumentToUi(document);
  }

  /**
   * Retrieve a single active document by ID.
   *
   * @param {string} documentId
   * @param {{ signal?: AbortSignal }} [options={}]
   */
  async function getDocument(documentId, options = {}) {
    const config = {};
    if (options.signal) {
      config.signal = options.signal;
    }

    const response = await apiClient.get(`/documents/${documentId}`, config);
    const document = requireValidDocumentDto(
      response.data?.data?.document,
      'retrieved'
    );
    return mapBackendDocumentToUi(document);
  }

  /**
   * Request a short-lived signed download URL for an owned document.
   *
   * @param {string} documentId
   * @returns {Promise<{ url: string | null, expiresIn: number | null }>}
   */
  async function getDocumentDownloadUrl(documentId) {
    const response = await apiClient.get(`/documents/${documentId}/download`);
    const download = response.data?.data?.download;

    if (!download || typeof download !== 'object') {
      throw new Error('Invalid document download response');
    }
    requireValidDownloadUrl(download.url);
    if (!Number.isSafeInteger(download.expiresIn) || download.expiresIn <= 0) {
      throw new Error('Invalid document download response');
    }

    return {
      url: download.url,
      expiresIn: download.expiresIn,
    };
  }

  /**
   * Delete an owned document.
   *
   * @param {string} documentId
   * @returns {Promise<{ documentId: string, deleted: boolean }>}
   */
  async function deleteDocument(documentId) {
    const response = await apiClient.delete(`/documents/${documentId}`);
    const result = response.data?.data;

    if (
      !result ||
      typeof result !== 'object' ||
      !isNonEmptyString(result.documentId) ||
      typeof result.deleted !== 'boolean'
    ) {
      throw new Error('Invalid document delete response');
    }

    return {
      documentId: result.documentId,
      deleted: result.deleted,
    };
  }

  return {
    listDocuments,
    uploadDocument,
    getDocument,
    getDocumentDownloadUrl,
    deleteDocument,
  };
}

const documentService = createDocumentService(api);

export const {
  listDocuments,
  uploadDocument,
  getDocument,
  getDocumentDownloadUrl,
  deleteDocument,
} = documentService;

export default documentService;
