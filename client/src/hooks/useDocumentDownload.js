import { useCallback, useEffect, useRef, useState } from 'react';
import { getDocumentDownloadUrl } from '../services/documentService';

function getDownloadErrorMessage(error) {
  const status = error?.response?.status;
  if (status === 401) {
    return 'Your session may have expired. Sign in again and retry the download.';
  }
  if (status === 403) {
    return 'You do not have permission to download this document.';
  }
  if (status === 404) {
    return 'This document or its file is no longer available. Refresh the list and try again.';
  }
  if (status === 502) {
    return 'Unable to prepare the download right now. Please try again.';
  }
  if (!error?.response) {
    return 'Unable to reach the server. Check your connection and retry.';
  }
  return 'Unable to start the download. Please retry.';
}

function isValidDownloadUrl(url) {
  if (typeof url !== 'string' || url.trim() === '') return false;

  try {
    const parsedUrl = new URL(url);
    return parsedUrl.protocol === 'https:' || parsedUrl.protocol === 'http:';
  } catch {
    return false;
  }
}

export function useDocumentDownload(showToast) {
  const [downloadingDocumentIds, setDownloadingDocumentIds] = useState(() => new Set());
  const activeDownloadsRef = useRef(new Set());
  const isMountedRef = useRef(false);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const downloadDocument = useCallback(async (documentItem) => {
    const documentId = documentItem?.id;
    if (
      typeof documentId !== 'string' ||
      documentId.trim() === '' ||
      activeDownloadsRef.current.has(documentId)
    ) {
      return;
    }

    activeDownloadsRef.current.add(documentId);
    if (isMountedRef.current) {
      setDownloadingDocumentIds((current) => new Set(current).add(documentId));
    }

    try {
      const { url, expiresIn } = await getDocumentDownloadUrl(documentId);
      if (
        !isValidDownloadUrl(url) ||
        !Number.isSafeInteger(expiresIn) ||
        expiresIn <= 0
      ) {
        throw new Error('Invalid document download response');
      }
      if (!isMountedRef.current) return;

      const link = document.createElement('a');
      link.href = url;
      link.download = documentItem.fileName || documentItem.name || 'document';
      link.rel = 'noopener noreferrer';
      link.style.display = 'none';
      document.body.appendChild(link);
      try {
        link.click();
      } finally {
        link.remove();
      }

      showToast("Download requested. Check your browser's download controls.");
    } catch (error) {
      if (isMountedRef.current) {
        showToast(getDownloadErrorMessage(error));
      }
    } finally {
      activeDownloadsRef.current.delete(documentId);
      if (isMountedRef.current) {
        setDownloadingDocumentIds((current) => {
          const next = new Set(current);
          next.delete(documentId);
          return next;
        });
      }
    }
  }, [showToast]);

  return { downloadingDocumentIds, downloadDocument };
}

export default useDocumentDownload;
