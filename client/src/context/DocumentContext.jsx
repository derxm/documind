import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useAuth } from './AuthContext';
import {
  listDocuments as listDocumentsService,
  uploadDocument as uploadDocumentService,
  deleteDocument as deleteDocumentService,
} from '../services/documentService';

const DEFAULT_QUERY_PARAMS = Object.freeze({
  page: 1,
  limit: 10,
  search: '',
  type: '',
  status: '',
  sortBy: 'createdAt',
  sortOrder: 'desc',
});

const DEFAULT_STATISTICS = Object.freeze({
  total: 0,
  processed: 0,
  processing: 0,
  failed: 0,
});

const DocumentContext = createContext(null);

export function documentReducer(state, action) {
  switch (action.type) {
    case 'ADD_DOCUMENT':
      return [action.document, ...state.filter((document) => document.id !== action.document.id)];
    case 'UPDATE_DOCUMENT':
      return state.map((document) =>
        document.id === action.id
          ? { ...document, ...action.updates }
          : document
      );
    case 'DELETE_DOCUMENT':
      return state.filter((document) => document.id !== action.id);
    case 'SET_DOCUMENTS':
      return action.documents;
    default:
      return state;
  }
}

function normalizeQueryParams(params) {
  const normalized = { ...DEFAULT_QUERY_PARAMS };

  if (Number.isSafeInteger(params.page) && params.page >= 1) {
    normalized.page = params.page;
  }
  if (Number.isSafeInteger(params.limit) && params.limit >= 1 && params.limit <= 50) {
    normalized.limit = params.limit;
  }
  if (typeof params.search === 'string') {
    normalized.search = params.search.trim();
  }

  if (typeof params.type === 'string') {
    const type = params.type.trim().toUpperCase();
    normalized.type = type === 'PDF' || type === 'DOCX' ? type : '';
  }

  if (typeof params.status === 'string') {
    const status = params.status.trim().toUpperCase();
    const statusMap = {
      PROCESSED: 'COMPLETED',
      PROCESSING: 'PROCESSING',
      FAILED: 'FAILED',
      PENDING: 'PENDING',
      COMPLETED: 'COMPLETED',
    };
    normalized.status = statusMap[status] ?? '';
  }

  const sortBy = params.sortBy;
  if (sortBy === 'newest') {
    normalized.sortBy = 'createdAt';
    normalized.sortOrder = 'desc';
  } else if (sortBy === 'oldest') {
    normalized.sortBy = 'createdAt';
    normalized.sortOrder = 'asc';
  } else if (sortBy === 'name-asc') {
    normalized.sortBy = 'originalName';
    normalized.sortOrder = 'asc';
  } else if (sortBy === 'name-desc') {
    normalized.sortBy = 'originalName';
    normalized.sortOrder = 'desc';
  } else if (['createdAt', 'originalName', 'fileSizeBytes'].includes(sortBy)) {
    normalized.sortBy = sortBy;
  }

  if (params.sortOrder === 'asc' || params.sortOrder === 'desc') {
    normalized.sortOrder = params.sortOrder;
  }

  return normalized;
}

function isCancellationError(error) {
  return (
    error?.code === 'ERR_CANCELED' ||
    error?.name === 'AbortError' ||
    error?.name === 'CanceledError'
  );
}

export function DocumentProvider({ children }) {
  const { user, isAuthenticated, isInitializing } = useAuth();
  const [documents, dispatch] = useReducer(documentReducer, []);
  const [conversationDocumentContexts, setConversationDocumentContexts] = useState({});
  const [pagination, setPagination] = useState(null);
  const [statistics, setStatistics] = useState({ ...DEFAULT_STATISTICS });
  const [queryParams, setQueryParams] = useState({ ...DEFAULT_QUERY_PARAMS });
  const [isLoading, setIsLoading] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState(null);

  const documentsRef = useRef(documents);
  const queryParamsRef = useRef(queryParams);
  const paginationRef = useRef(pagination);
  const statisticsRef = useRef(statistics);
  const listControllerRef = useRef(null);
  const requestIdRef = useRef(0);
  const sessionUserIdRef = useRef(null);
  const deletingIdsRef = useRef(new Set());
  const deletePromisesRef = useRef(new Map());
  const pollingInFlightRef = useRef(false);

  useEffect(() => {
    documentsRef.current = documents;
  }, [documents]);
  useEffect(() => {
    queryParamsRef.current = queryParams;
  }, [queryParams]);
  useEffect(() => {
    paginationRef.current = pagination;
  }, [pagination]);
  useEffect(() => {
    statisticsRef.current = statistics;
  }, [statistics]);

  const clearDocumentState = useCallback(() => {
    requestIdRef.current += 1;
    if (listControllerRef.current) {
      listControllerRef.current.abort();
      listControllerRef.current = null;
    }
    dispatch({ type: 'SET_DOCUMENTS', documents: [] });
    setPagination(null);
    setStatistics({ ...DEFAULT_STATISTICS });
    setQueryParams({ ...DEFAULT_QUERY_PARAMS });
    setIsLoading(false);
    setIsRefreshing(false);
    setError(null);
  }, []);

  const fetchDocuments = useCallback(async (params = {}, options = {}) => {
    if (!isAuthenticated) {
      return { documents: [], pagination: null, statistics: { ...DEFAULT_STATISTICS } };
    }

    const overrides = params && typeof params === 'object' ? params : {};
    const resetPage =
      !Object.prototype.hasOwnProperty.call(overrides, 'page') &&
      (
        Object.prototype.hasOwnProperty.call(overrides, 'search') ||
        Object.prototype.hasOwnProperty.call(overrides, 'type') ||
        Object.prototype.hasOwnProperty.call(overrides, 'status') ||
        Object.prototype.hasOwnProperty.call(overrides, 'sortBy') ||
        Object.prototype.hasOwnProperty.call(overrides, 'sortOrder')
      );

    const merged = {
      ...queryParamsRef.current,
      ...overrides,
      ...(resetPage ? { page: 1 } : {}),
    };
    const nextParams = normalizeQueryParams(merged);
    queryParamsRef.current = nextParams;
    setQueryParams(nextParams);

    if (listControllerRef.current) {
      listControllerRef.current.abort();
    }

    const controller = new AbortController();
    listControllerRef.current = controller;
    const requestId = ++requestIdRef.current;
    const sessionUserId = sessionUserIdRef.current;

    let removeExternalAbortListener = null;
    if (options.signal) {
      const abortFromExternalSignal = () => controller.abort();
      if (options.signal.aborted) {
        abortFromExternalSignal();
      } else {
        options.signal.addEventListener('abort', abortFromExternalSignal, { once: true });
        removeExternalAbortListener = () =>
          options.signal.removeEventListener('abort', abortFromExternalSignal);
      }
    }

    const hasExistingDocuments = documentsRef.current.length > 0;
    if (options.silent || options.isRefreshing || hasExistingDocuments) {
      setIsRefreshing(true);
    } else {
      setIsLoading(true);
    }
    setError(null);

    try {
      const requestParams = { ...nextParams };
      ['search', 'type', 'status'].forEach((key) => {
        if (requestParams[key] === '') {
          delete requestParams[key];
        }
      });

      const result = await listDocumentsService(requestParams, { signal: controller.signal });
      if (
        requestId !== requestIdRef.current ||
        sessionUserId !== sessionUserIdRef.current ||
        controller.signal.aborted
      ) {
        return null;
      }

      dispatch({ type: 'SET_DOCUMENTS', documents: result.documents });
      setPagination(result.pagination);
      setStatistics({ ...DEFAULT_STATISTICS, ...result.statistics });
      setError(null);
      return result;
    } catch (fetchError) {
      if (isCancellationError(fetchError) || controller.signal.aborted) {
        return null;
      }
      if (
        requestId === requestIdRef.current &&
        sessionUserId === sessionUserIdRef.current
      ) {
        setError('Unable to load documents. Please try again.');
      }
      return null;
    } finally {
      removeExternalAbortListener?.();
      if (requestId === requestIdRef.current) {
        setIsLoading(false);
        setIsRefreshing(false);
        if (listControllerRef.current === controller) {
          listControllerRef.current = null;
        }
      }
    }
  }, [isAuthenticated]);

  useEffect(() => {
    if (isInitializing) return undefined;

    const nextUserId = isAuthenticated && user?.id ? user.id : null;
    if (!nextUserId) {
      sessionUserIdRef.current = null;
      clearDocumentState();
      setConversationDocumentContexts({});
      return undefined;
    }

    if (sessionUserIdRef.current !== nextUserId) {
      clearDocumentState();
      setConversationDocumentContexts({});
      sessionUserIdRef.current = nextUserId;
      fetchDocuments({ ...DEFAULT_QUERY_PARAMS });
    }

    return undefined;
  }, [isAuthenticated, isInitializing, user?.id, clearDocumentState, fetchDocuments]);

  const addDocument = useCallback((document) => {
    if (!document || typeof document !== 'object') return;
    dispatch({ type: 'ADD_DOCUMENT', document });
    // Transitional compatibility for existing UI: refresh immediately from the backend.
    fetchDocuments({}, { silent: true });
  }, [fetchDocuments]);

  const updateDocument = useCallback((id, updates) => {
    dispatch({ type: 'UPDATE_DOCUMENT', id, updates });
  }, []);

  const setDocuments = useCallback((nextDocuments) => {
    dispatch({
      type: 'SET_DOCUMENTS',
      documents: Array.isArray(nextDocuments) ? nextDocuments : [],
    });
  }, []);

  const uploadDocument = useCallback(async (file, options = {}) => {
    const mappedDocument = await uploadDocumentService(file, options);

    dispatch({ type: 'ADD_DOCUMENT', document: mappedDocument });

    await fetchDocuments({}, { silent: true });
    return mappedDocument;
  }, [fetchDocuments]);

  const deleteDocument = useCallback(async (documentId) => {
    if (typeof documentId !== 'string' || documentId.trim().length === 0) {
      throw new Error('A document identifier is required.');
    }
    if (deletePromisesRef.current.has(documentId)) {
      return deletePromisesRef.current.get(documentId);
    }
    if (deletingIdsRef.current.has(documentId)) {
      return { documentId, deleted: false };
    }

    deletingIdsRef.current.add(documentId);
    const operation = (async () => {
      try {
        const result = await deleteDocumentService(documentId);
        if (!result.deleted) {
          throw new Error('Unable to delete document.');
        }

        dispatch({ type: 'DELETE_DOCUMENT', id: documentId });
        setConversationDocumentContexts((current) => {
          let changed = false;
          const next = {};

          Object.entries(current).forEach(([conversationId, selectedDocumentId]) => {
            if (selectedDocumentId === documentId) {
              next[conversationId] = null;
              changed = true;
            } else {
              next[conversationId] = selectedDocumentId;
            }
          });

          return changed ? next : current;
        });

        const remainingOnPage =
          documentsRef.current.filter((document) => document.id !== documentId).length;
        const currentPagination = paginationRef.current;
        const pageToFetch =
          remainingOnPage === 0 &&
          currentPagination &&
          currentPagination.page > 1
            ? currentPagination.page - 1
            : currentPagination?.page ?? queryParamsRef.current.page;

        await fetchDocuments({ page: pageToFetch }, { silent: true });
        return result;
      } finally {
        deletingIdsRef.current.delete(documentId);
        deletePromisesRef.current.delete(documentId);
      }
    })();

    deletePromisesRef.current.set(documentId, operation);
    return operation;
  }, [fetchDocuments]);

  useEffect(() => {
    if (
      !isAuthenticated ||
      statistics.processing <= 0 ||
      typeof document === 'undefined'
    ) {
      return undefined;
    }

    let intervalId = null;

    const poll = () => {
      if (
        document.visibilityState === 'hidden' ||
        pollingInFlightRef.current ||
        listControllerRef.current
      ) {
        return;
      }
      pollingInFlightRef.current = true;
      Promise.resolve(fetchDocuments({}, { silent: true })).finally(() => {
        pollingInFlightRef.current = false;
      });
    };

    const startPolling = () => {
      if (document.visibilityState === 'hidden' || intervalId !== null) return;
      poll();
      intervalId = window.setInterval(poll, 5000);
    };

    const stopPolling = () => {
      if (intervalId !== null) {
        window.clearInterval(intervalId);
        intervalId = null;
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        stopPolling();
      } else {
        startPolling();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    startPolling();

    return () => {
      stopPolling();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [statistics.processing, isAuthenticated, fetchDocuments]);

  useEffect(() => {
    return () => {
      requestIdRef.current += 1;
      if (listControllerRef.current) {
        listControllerRef.current.abort();
        listControllerRef.current = null;
      }
      pollingInFlightRef.current = false;
    };
  }, []);

  const getDocumentById = useCallback(
    (id) => documents.find((document) => document.id === id) ?? null,
    [documents]
  );

  const getDocumentsByStatus = useCallback(
    (status) => documents.filter((document) => document.status === status),
    [documents]
  );

  const value = useMemo(() => ({
    documents,
    pagination,
    statistics,
    queryParams,
    isLoading,
    isRefreshing,
    error,
    totalDocuments: statistics.total,
    processedDocuments: statistics.processed,
    processingDocuments: statistics.processing,
    failedDocuments: statistics.failed,
    conversationDocumentContexts,
    setConversationDocumentContexts,
    fetchDocuments,
    uploadDocument,
    deleteDocument,
    addDocument,
    updateDocument,
    setDocuments,
    getDocumentById,
    getDocumentsByStatus,
  }), [
    documents,
    pagination,
    statistics,
    queryParams,
    isLoading,
    isRefreshing,
    error,
    conversationDocumentContexts,
    setConversationDocumentContexts,
    fetchDocuments,
    uploadDocument,
    deleteDocument,
    addDocument,
    updateDocument,
    setDocuments,
    getDocumentById,
    getDocumentsByStatus,
  ]);

  return (
    <DocumentContext.Provider value={value}>
      {children}
    </DocumentContext.Provider>
  );
}

export function useDocumentContext() {
  const context = useContext(DocumentContext);
  if (!context) {
    throw new Error('useDocumentContext must be used within a DocumentProvider.');
  }
  return context;
}
