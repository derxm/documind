import api from './api.js';
import { mapBackendDocumentToUi } from '../utils/documentMapper.js';

const UPLOAD_TIMEOUT_MS = 60000;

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

    return {
      documents: Array.isArray(data.documents)
        ? data.documents.map(mapBackendDocumentToUi)
        : [],
      pagination: data.pagination ?? null,
      statistics: data.statistics ?? null,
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
    return mapBackendDocumentToUi(response.data?.data?.document);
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
    return mapBackendDocumentToUi(response.data?.data?.document);
  }

  /**
   * Request a short-lived signed download URL for an owned document.
   *
   * @param {string} documentId
   * @returns {Promise<{ url: string | null, expiresIn: number | null }>}
   */
  async function getDocumentDownloadUrl(documentId) {
    const response = await apiClient.get(`/documents/${documentId}/download`);
    const download = response.data?.data?.download ?? {};

    return {
      url: download.url ?? null,
      expiresIn: download.expiresIn ?? null,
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
    const result = response.data?.data ?? {};

    return {
      documentId: result.documentId ?? documentId,
      deleted: Boolean(result.deleted),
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
