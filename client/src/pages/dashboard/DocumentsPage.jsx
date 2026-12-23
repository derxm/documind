import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  UploadCloud,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import { Button, Badge, LoadingSpinner } from '../../components';
import {
  DocumentStats,
  DocumentToolbar,
  DocumentTable,
  DocumentEmptyState,
  UploadModal,
  DeleteModal,
  SummaryModal,
} from '../../components/dashboard/documents';
import { useDocumentContext } from '../../context/DocumentContext';
import { useDocumentDownload } from '../../hooks/useDocumentDownload';

function getSortSelection(sortBy, sortOrder) {
  if (sortBy === 'originalName') {
    return sortOrder === 'asc' ? 'name-asc' : 'name-desc';
  }
  return sortOrder === 'asc' ? 'oldest' : 'newest';
}

function getStatusSelection(status) {
  if (status === 'COMPLETED') return 'Processed';
  if (status === 'FAILED') return 'Failed';
  return 'ALL';
}

function buildDocumentQuery({
  page = 1,
  searchQuery = '',
  fileTypeFilter = 'ALL',
  statusFilter = 'ALL',
  sortBy = 'newest',
}) {
  const sort = {
    newest: { sortBy: 'createdAt', sortOrder: 'desc' },
    oldest: { sortBy: 'createdAt', sortOrder: 'asc' },
    'name-asc': { sortBy: 'originalName', sortOrder: 'asc' },
    'name-desc': { sortBy: 'originalName', sortOrder: 'desc' },
  }[sortBy] ?? { sortBy: 'createdAt', sortOrder: 'desc' };

  return {
    page,
    limit: 10,
    search: searchQuery.trim(),
    type: fileTypeFilter === 'PDF' || fileTypeFilter === 'DOCX' ? fileTypeFilter : '',
    status: {
      Processed: 'COMPLETED',
      Failed: 'FAILED',
    }[statusFilter] ?? '',
    ...sort,
  };
}

function getQueryKey(params) {
  return JSON.stringify([
    params.page,
    params.limit,
    params.search,
    params.type,
    params.status,
    params.sortBy,
    params.sortOrder,
  ]);
}

function getDeleteErrorDetails(error) {
  const status = error?.response?.status;
  if (status === 401) {
    return {
      message: 'Your session may have expired. Sign in again before retrying.',
      canRefresh: false,
    };
  }
  if (status === 404) {
    return {
      message: 'This document is no longer available. Refresh the list before trying again.',
      canRefresh: true,
    };
  }
  if (status === 502) {
    return {
      message: 'The file could not be removed from storage, so deletion was not completed. You can retry.',
      canRefresh: false,
    };
  }
  if (
    error?.message === 'Unable to delete document.' ||
    error?.message === 'Document deletion was not confirmed'
  ) {
    return {
      message: 'The document could not be deleted. Refresh the list or retry.',
      canRefresh: false,
    };
  }
  if (!error?.response) {
    return {
      message: 'Unable to reach the server. Check your connection and retry.',
      canRefresh: false,
    };
  }
  return {
    message: 'The document could not be deleted. Refresh the list or retry.',
    canRefresh: false,
  };
}

export function DocumentsPage() {
  const navigate = useNavigate();
  const {
    documents,
    pagination,
    queryParams,
    isLoading,
    isRefreshing,
    error,
    totalDocuments,
    processedDocuments,
    processingDocuments,
    fetchDocuments,
    deleteDocument,
  } = useDocumentContext();

  const [searchQuery, setSearchQuery] = useState(queryParams.search);
  const [fileTypeFilter, setFileTypeFilter] = useState(queryParams.type || 'ALL');
  const [statusFilter, setStatusFilter] = useState(getStatusSelection(queryParams.status));
  const [sortBy, setSortBy] = useState(getSortSelection(queryParams.sortBy, queryParams.sortOrder));
  const [loadedQueryKey, setLoadedQueryKey] = useState(() => getQueryKey(queryParams));

  // Modal states
  const [isUploadOpen, setIsUploadOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleteError, setDeleteError] = useState(null);
  const [deleteErrorCanRefresh, setDeleteErrorCanRefresh] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [summaryTarget, setSummaryTarget] = useState(null);
  const [toastMessage, setToastMessage] = useState(null);
  const deletionInProgressRef = useRef(false);

  const currentQuery = buildDocumentQuery({
    page: queryParams.page,
    searchQuery,
    fileTypeFilter,
    statusFilter,
    sortBy,
  });
  const activeQueryKey = getQueryKey(currentQuery);
  const contextQueryKey = getQueryKey(queryParams);
  const resultsMatchQuery = loadedQueryKey === activeQueryKey;
  const errorMatchesQuery = Boolean(error && contextQueryKey === activeQueryKey);
  const hasActiveFilters =
    searchQuery.trim() !== '' ||
    fileTypeFilter !== 'ALL' ||
    statusFilter !== 'ALL' ||
    sortBy !== 'newest';

  const runQuery = async (params) => {
    const result = await fetchDocuments(params);
    if (result) {
      setLoadedQueryKey(getQueryKey(params));
    }
    return result;
  };

  useEffect(() => {
    const normalizedSearch = searchQuery.trim();
    if (normalizedSearch === queryParams.search) {
      return undefined;
    }

    const timeoutId = window.setTimeout(() => {
      runQuery(buildDocumentQuery({
        page: 1,
        searchQuery: normalizedSearch,
        fileTypeFilter,
        statusFilter,
        sortBy,
      }));
    }, 400);

    return () => window.clearTimeout(timeoutId);
  }, [
    searchQuery,
    queryParams.search,
    fileTypeFilter,
    statusFilter,
    sortBy,
    fetchDocuments,
  ]);

  const showToast = (message) => {
    setToastMessage(message);
    setTimeout(() => {
      setToastMessage(null);
    }, 3500);
  };
  const { downloadingDocumentIds, downloadDocument } = useDocumentDownload(showToast);

  const requestFilters = (nextFilters) => {
    const params = buildDocumentQuery({
      page: 1,
      searchQuery,
      fileTypeFilter,
      statusFilter,
      sortBy,
      ...nextFilters,
    });
    runQuery(params);
  };

  const handleResetFilters = () => {
    setSearchQuery('');
    setFileTypeFilter('ALL');
    setStatusFilter('ALL');
    setSortBy('newest');
    runQuery(buildDocumentQuery({
      page: 1,
      searchQuery: '',
      fileTypeFilter: 'ALL',
      statusFilter: 'ALL',
      sortBy: 'newest',
    }));
  };

  const handleOpenAssistant = () => {
    navigate('/assistant');
  };

  const handleViewSummary = (doc) => {
    setSummaryTarget(doc);
  };

  const handleDeleteClick = (doc) => {
    setDeleteError(null);
    setDeleteErrorCanRefresh(false);
    setDeleteTarget(doc);
  };

  const handleConfirmDelete = async (id) => {
    if (deletionInProgressRef.current || deleteTarget?.id !== id) return;

    const deletedName = deleteTarget.name;
    deletionInProgressRef.current = true;
    setIsDeleting(true);
    setDeleteError(null);
    setDeleteErrorCanRefresh(false);

    try {
      const result = await deleteDocument(id);
      if (!result?.deleted) {
        throw new Error('Document deletion was not confirmed');
      }

      setDeleteTarget(null);
      setDeleteError(null);
      setDeleteErrorCanRefresh(false);
      showToast(`Deleted "${deletedName}" successfully.`);
    } catch (deleteError) {
      const details = getDeleteErrorDetails(deleteError);
      setDeleteError(details.message);
      setDeleteErrorCanRefresh(details.canRefresh);
    } finally {
      deletionInProgressRef.current = false;
      setIsDeleting(false);
    }
  };

  const handleUploadSuccess = (newDoc) => {
    showToast(`Uploaded "${newDoc.name}" successfully.`);
  };

  const handleRetry = () => {
    const page = contextQueryKey === activeQueryKey ? queryParams.page : 1;
    runQuery(buildDocumentQuery({
      page,
      searchQuery,
      fileTypeFilter,
      statusFilter,
      sortBy,
    }));
  };

  const handlePageChange = (page) => {
    runQuery(buildDocumentQuery({
      page,
      searchQuery,
      fileTypeFilter,
      statusFilter,
      sortBy,
    }));
  };

  const showBlockingLoading =
    isLoading ||
    (!resultsMatchQuery && !errorMatchesQuery);
  const showResults =
    resultsMatchQuery && (!isLoading || documents.length > 0);

  return (
    <div className="space-y-8 pb-12">
      {/* Toast Notification Banner */}
      {toastMessage && (
        <div className="fixed bottom-6 right-6 z-50 flex items-center gap-2.5 px-4 py-3 rounded-xl bg-primary text-white shadow-2xl border border-primary/20 text-xs font-medium animate-in slide-in-from-bottom-5 duration-200">
          <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
          <span>{toastMessage}</span>
        </div>
      )}

      {/* 1. Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-2xl sm:text-3xl font-bold text-primary tracking-tight">
              My Documents
            </h1>
            <Badge variant="accent" size="sm">
              {totalDocuments} Files
            </Badge>
          </div>
          <p className="text-xs sm:text-sm text-text-secondary mt-1">
            Manage your documents and turn them into useful insights.
          </p>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <Button
            variant="primary"
            size="md"
            leftIcon={<UploadCloud className="h-4 w-4" />}
            onClick={() => setIsUploadOpen(true)}
            className="shadow-subtle"
          >
            Upload Document
          </Button>
        </div>
      </div>

      {/* 2. Document Statistics */}
      <DocumentStats
        total={totalDocuments}
        processed={processedDocuments}
        processing={processingDocuments}
      />

      {/* 3. Search, Filter and Sort Toolbar */}
      <DocumentToolbar
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        fileTypeFilter={fileTypeFilter}
        onFileTypeChange={(value) => {
          setFileTypeFilter(value);
          requestFilters({ fileTypeFilter: value });
        }}
        statusFilter={statusFilter}
        onStatusChange={(value) => {
          if (value === 'Processing') return;
          setStatusFilter(value);
          requestFilters({ statusFilter: value });
        }}
        sortBy={sortBy}
        onSortChange={(value) => {
          setSortBy(value);
          requestFilters({ sortBy: value });
        }}
        onResetFilters={handleResetFilters}
        hasActiveFilters={hasActiveFilters}
        totalCount={resultsMatchQuery ? pagination?.totalCount ?? 0 : 0}
      />

      {errorMatchesQuery && (
        <div role="alert" className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          <p>{error}</p>
          <Button variant="outline" size="sm" onClick={handleRetry}>
            Retry
          </Button>
        </div>
      )}

      {/* 4. Document Library & Empty State */}
      {showBlockingLoading && (
        <div className="flex items-center justify-center gap-3 rounded-2xl border border-border bg-surface py-12 text-sm text-text-secondary" role="status">
          <LoadingSpinner size="md" />
          <span>Loading documents...</span>
        </div>
      )}

      {!showBlockingLoading && showResults && documents.length === 0 && totalDocuments === 0 && (
        <DocumentEmptyState
          type="no-documents"
          onUploadClick={() => setIsUploadOpen(true)}
        />
      )}

      {!showBlockingLoading && showResults && documents.length === 0 && totalDocuments > 0 && (
        <DocumentEmptyState
          type="no-results"
          onResetFilters={handleResetFilters}
        />
      )}

      {!showBlockingLoading && showResults && documents.length > 0 && (
        <div className="space-y-2">
          {isRefreshing && (
            <p className="text-xs text-text-muted px-1" role="status">
              Refreshing documents...
            </p>
          )}
          <p className="text-xs text-text-muted px-1">
            Showing {documents.length} document{documents.length !== 1 ? 's' : ''} on this page.
          </p>
          <DocumentTable
            documents={documents}
            onOpenAssistant={handleOpenAssistant}
            onViewSummary={handleViewSummary}
            onDownload={downloadDocument}
            downloadingDocumentIds={downloadingDocumentIds}
            onDeleteClick={handleDeleteClick}
          />
        </div>
      )}

      {!showBlockingLoading && showResults && pagination && (
        <nav
          className="flex items-center justify-center gap-4"
          aria-label="Document pages"
        >
          <button
            type="button"
            onClick={() => handlePageChange(pagination.page - 1)}
            disabled={!pagination.hasPreviousPage}
            aria-label="Previous page"
            className="inline-flex items-center gap-1 rounded-lg border border-border bg-surface px-3 py-2 text-sm font-medium text-text-primary transition-colors hover:bg-background-subtle disabled:cursor-not-allowed disabled:opacity-50"
          >
            <ChevronLeft className="h-4 w-4" />
            Previous
          </button>
          <span className="text-sm text-text-secondary" aria-live="polite">
            Page {pagination.page} of {pagination.totalPages}
          </span>
          <button
            type="button"
            onClick={() => handlePageChange(pagination.page + 1)}
            disabled={!pagination.hasNextPage}
            aria-label="Next page"
            className="inline-flex items-center gap-1 rounded-lg border border-border bg-surface px-3 py-2 text-sm font-medium text-text-primary transition-colors hover:bg-background-subtle disabled:cursor-not-allowed disabled:opacity-50"
          >
            Next
            <ChevronRight className="h-4 w-4" />
          </button>
        </nav>
      )}

      {/* 5. Modals & Dialogs */}
      <UploadModal
        isOpen={isUploadOpen}
        onClose={() => setIsUploadOpen(false)}
        onUploadSuccess={handleUploadSuccess}
      />

      <DeleteModal
        isOpen={!!deleteTarget}
        document={deleteTarget}
        onClose={() => {
          if (deletionInProgressRef.current) return;
          setDeleteTarget(null);
          setDeleteError(null);
          setDeleteErrorCanRefresh(false);
        }}
        onConfirm={handleConfirmDelete}
        isDeleting={isDeleting}
        error={deleteError}
        onRefresh={
          deleteErrorCanRefresh
            ? () => fetchDocuments(queryParams)
            : undefined
        }
        isRefreshing={isRefreshing}
      />

      <SummaryModal
        isOpen={!!summaryTarget}
        document={summaryTarget}
        onClose={() => setSummaryTarget(null)}
      />
    </div>
  );
}

export default DocumentsPage;
