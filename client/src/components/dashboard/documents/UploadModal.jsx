import React, { useState, useRef, useEffect } from 'react';
import {
  UploadCloud,
  FileText,
  X,
  AlertCircle,
  CheckCircle2,
  Info,
} from 'lucide-react';
import { Button, LoadingSpinner } from '../../index';
import { useDocumentContext } from '../../../context/DocumentContext';
import { useDialogAccessibility } from '../../../hooks/useDialogAccessibility';

const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024;
const PDF_MIME_TYPE = 'application/pdf';
const DOCX_MIME_TYPE =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

function validateUploadFile(file) {
  if (!file || !Number.isFinite(file.size) || file.size <= 0) {
    return 'This file is empty. Choose a non-empty PDF or DOCX file.';
  }
  if (file.size > MAX_FILE_SIZE_BYTES) {
    return 'This file exceeds the 10 MB maximum size.';
  }

  const fileName = typeof file.name === 'string' ? file.name.toLowerCase() : '';
  const expectedMimeType = fileName.endsWith('.pdf')
    ? PDF_MIME_TYPE
    : fileName.endsWith('.docx')
      ? DOCX_MIME_TYPE
      : null;

  if (!expectedMimeType) {
    return 'Unsupported file type. Choose a PDF (.pdf) or Word (.docx) file.';
  }

  const mimeType =
    typeof file.type === 'string'
      ? file.type.trim().toLowerCase().split(';')[0].trim()
      : '';
  if (
    mimeType &&
    mimeType !== expectedMimeType &&
    mimeType !== 'application/octet-stream'
  ) {
    return 'The file type does not match its extension. Choose a valid PDF or DOCX file.';
  }

  return null;
}

function getUploadErrorMessage(error) {
  const status = error?.response?.status;
  if (status === 401) {
    return 'Your session may have expired. Sign in again and retry the upload.';
  }
  if (status === 403) {
    return 'You do not have permission to upload this file.';
  }
  if (status === 413) {
    return 'This file exceeds the 10 MB maximum size.';
  }
  if (status === 400 || status === 415) {
    return 'The server rejected this file. Check that it is a valid PDF or DOCX and try again.';
  }
  if (!error?.response) {
    return 'Unable to reach the server. Check your connection and try again.';
  }
  return 'The upload could not be completed. Please try again.';
}

function isCancellationError(error, signal) {
  return (
    signal.aborted ||
    error?.code === 'ERR_CANCELED' ||
    error?.name === 'AbortError' ||
    error?.name === 'CanceledError'
  );
}

/**
 * Upload Document Dialog with drag-and-drop, validation, and transfer progress.
 *
 * @param {Object} props
 * @param {boolean} props.isOpen
 * @param {Function} props.onClose
 * @param {Function} props.onUploadSuccess Called with the uploaded document on success
 */
export function UploadModal({ isOpen, onClose, onUploadSuccess }) {
  const { uploadDocument } = useDocumentContext();
  const [file, setFile] = useState(null);
  const [error, setError] = useState(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(null);
  const [uploadBytesSent, setUploadBytesSent] = useState(0);
  const [uploadSucceeded, setUploadSucceeded] = useState(false);

  const fileInputRef = useRef(null);
  const removeFileButtonRef = useRef(null);
  const uploadControllerRef = useRef(null);
  const uploadAttemptRef = useRef(0);
  const uploadInProgressRef = useRef(false);
  const isOpenRef = useRef(isOpen);
  const isMountedRef = useRef(false);
  isOpenRef.current = isOpen;

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      uploadAttemptRef.current += 1;
      uploadControllerRef.current?.abort();
      uploadControllerRef.current = null;
      uploadInProgressRef.current = false;
    };
  }, []);

  useEffect(() => {
    isOpenRef.current = isOpen;
    if (isOpen) return;

    uploadAttemptRef.current += 1;
    uploadControllerRef.current?.abort();
    uploadControllerRef.current = null;
    uploadInProgressRef.current = false;
    setFile(null);
    setError(null);
    setIsDragging(false);
    setIsUploading(false);
    setUploadProgress(null);
    setUploadBytesSent(0);
    setUploadSucceeded(false);
  }, [isOpen]);

  const handleClose = () => {
    uploadAttemptRef.current += 1;
    uploadControllerRef.current?.abort();
    uploadControllerRef.current = null;
    uploadInProgressRef.current = false;
    setFile(null);
    setError(null);
    setIsDragging(false);
    setIsUploading(false);
    setUploadProgress(null);
    setUploadBytesSent(0);
    setUploadSucceeded(false);
    onClose();
  };

  const dialogRef = useDialogAccessibility({ isOpen, onClose: handleClose });

  useEffect(() => {
    if (file) removeFileButtonRef.current?.focus();
    else if (isOpen && !uploadSucceeded) fileInputRef.current?.focus();
  }, [file, isOpen, uploadSucceeded]);

  const validateAndSetFile = (selectedFile) => {
    if (uploadInProgressRef.current) return;

    setError(null);
    setUploadSucceeded(false);
    const validationError = validateUploadFile(selectedFile);
    if (validationError) {
      setError(validationError);
      return;
    }

    setFile(selectedFile);
    setUploadProgress(null);
    setUploadBytesSent(0);
  };

  const handleDragOver = (event) => {
    event.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = (event) => {
    event.preventDefault();
    setIsDragging(false);
  };

  const handleDrop = (event) => {
    event.preventDefault();
    setIsDragging(false);
    if (event.dataTransfer.files?.length > 0) {
      validateAndSetFile(event.dataTransfer.files[0]);
    }
  };

  const handleFileSelect = (event) => {
    const selectedFile = event.target.files?.[0];
    event.target.value = '';
    if (selectedFile) validateAndSetFile(selectedFile);
  };

  const formatFileSize = (bytes) => {
    if (bytes < 1024) return `${bytes} B`;
    const mb = bytes / (1024 * 1024);
    if (mb >= 1) return `${mb.toFixed(1)} MB`;
    return `${(bytes / 1024).toFixed(0)} KB`;
  };

  const handleStartUpload = async () => {
    if (!file || uploadInProgressRef.current) return;

    const controller = new AbortController();
    const attempt = ++uploadAttemptRef.current;
    uploadControllerRef.current = controller;
    uploadInProgressRef.current = true;
    setError(null);
    setIsUploading(true);
    setUploadProgress(null);
    setUploadBytesSent(0);

    let uploadedDocument;
    try {
      uploadedDocument = await uploadDocument(file, {
        signal: controller.signal,
        onUploadProgress: (event) => {
          if (
            !isMountedRef.current ||
            !isOpenRef.current ||
            uploadAttemptRef.current !== attempt ||
            controller.signal.aborted
          ) {
            return;
          }

          if (Number.isFinite(event.loaded) && event.loaded >= 0) {
            setUploadBytesSent(event.loaded);
          }
          if (Number.isFinite(event.total) && event.total > 0) {
            const loaded = Number.isFinite(event.loaded) ? event.loaded : 0;
            setUploadProgress(Math.min(100, Math.floor((loaded / event.total) * 100)));
          } else {
            setUploadProgress(null);
          }
        },
      });
    } catch (uploadError) {
      if (
        !isCancellationError(uploadError, controller.signal) &&
        isMountedRef.current &&
        isOpenRef.current &&
        uploadAttemptRef.current === attempt
      ) {
        setError(getUploadErrorMessage(uploadError));
      }

      if (uploadControllerRef.current === controller) {
        uploadControllerRef.current = null;
        uploadInProgressRef.current = false;
      }
      if (isMountedRef.current && uploadAttemptRef.current === attempt) {
        setIsUploading(false);
      }
      return;
    }

    if (uploadControllerRef.current === controller) {
      uploadControllerRef.current = null;
      uploadInProgressRef.current = false;
    }
    if (
      !isMountedRef.current ||
      !isOpenRef.current ||
      uploadAttemptRef.current !== attempt ||
      controller.signal.aborted
    ) {
      return;
    }

    setIsUploading(false);
    setUploadProgress(100);
    setUploadSucceeded(true);
    setFile(null);
    setError(null);
    onUploadSuccess?.(uploadedDocument);
  };

  if (!isOpen) return null;

  return (
    <div data-dialog-root className="fixed inset-0 z-50 flex items-center justify-center p-4 overflow-y-auto">
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-primary/40 backdrop-blur-sm transition-opacity"
        onClick={handleClose}
        aria-hidden="true"
      />

      {/* Modal Dialog */}
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="upload-modal-title"
        tabIndex={-1}
        className="relative w-full max-w-lg bg-surface rounded-2xl border border-border shadow-2xl p-6 z-10 animate-in fade-in zoom-in-95 duration-150 my-8"
      >
        {/* Header */}
        <div className="flex items-center justify-between pb-4 border-b border-border-subtle">
          <div className="flex items-center gap-2.5">
            <div className="h-9 w-9 rounded-xl bg-accent-secondary flex items-center justify-center text-accent">
              <UploadCloud className="h-5 w-5" />
            </div>
            <div>
              <h3
                id="upload-modal-title"
                className="text-base font-bold text-primary tracking-tight"
              >
                Upload Document
              </h3>
              <p className="text-xs text-text-secondary">
                Supported formats: PDF and DOCX (Max 10 MB)
              </p>
            </div>
          </div>

          <button
            onClick={handleClose}
            aria-label="Close dialog and cancel upload"
            data-dialog-initial-focus
            className="p-1.5 text-text-secondary hover:text-primary hover:bg-background rounded-lg transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Content Body */}
        <div className="py-5 space-y-4">
          {!file && !uploadSucceeded && (
            <label
              htmlFor="file-upload-input"
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              className={`border-2 border-dashed rounded-2xl p-8 text-center transition-all duration-200 cursor-pointer ${
                isDragging
                  ? 'border-accent bg-accent-secondary/30 scale-[0.99]'
                  : 'border-border hover:border-accent/50 hover:bg-background-subtle/50'
              } focus-within:outline-none focus-within:ring-2 focus-within:ring-accent focus-within:ring-offset-2`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                onChange={handleFileSelect}
                aria-label="Choose a PDF or DOCX file to upload"
                aria-describedby={error ? 'upload-error' : 'upload-format-hint'}
                aria-invalid={Boolean(error)}
                className="sr-only"
                id="file-upload-input"
              />

              <div className="h-14 w-14 rounded-2xl bg-accent-secondary text-accent flex items-center justify-center mx-auto mb-3 shadow-subtle">
                <UploadCloud className="h-7 w-7" />
              </div>

              <p className="text-sm font-semibold text-primary mb-1">
                Drop your file here, or{' '}
                <span className="text-accent underline underline-offset-2">browse files</span>
              </p>
              <p id="upload-format-hint" className="text-xs text-text-secondary">
                PDF (.pdf) or Microsoft Word (.docx) up to 10 MB
              </p>
            </label>
          )}

          {error && (
            <div id="upload-error" role="alert" className="flex items-start gap-2.5 p-3 rounded-xl bg-red-50 border border-red-200/70 text-xs text-red-700">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-red-600" />
              <div className="flex-1">
                <p className="font-semibold">Upload failed</p>
                <p className="text-red-600 mt-0.5">{error}</p>
              </div>
            </div>
          )}

          {file && (
            <div className="space-y-3">
              <div className="flex items-center justify-between p-3.5 rounded-xl bg-background border border-border">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="h-10 w-10 rounded-xl bg-surface border border-border flex items-center justify-center text-accent shrink-0 shadow-subtle">
                    <FileText className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-primary truncate max-w-[260px]">
                      {file.name}
                    </p>
                    <p className="text-[11px] text-text-secondary">
                      {formatFileSize(file.size)} · {file.name.toLowerCase().endsWith('.docx') ? 'Word Document' : 'PDF Document'}
                    </p>
                  </div>
                </div>

                {!isUploading && (
                  <button
                    ref={removeFileButtonRef}
                    onClick={() => {
                      setFile(null);
                      setError(null);
                      setUploadProgress(null);
                      setUploadBytesSent(0);
                    }}
                    aria-label="Remove selected file"
                    className="p-1.5 text-text-secondary hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>

              {isUploading && (
                <div role="status" aria-live="polite" aria-atomic="true" className="space-y-1.5 p-3 rounded-xl bg-accent-secondary/30 border border-accent/20">
                  <div className="flex items-center justify-between text-xs font-semibold text-accent">
                    <span className="flex items-center gap-1.5">
                      <LoadingSpinner size="sm" variant="accent" />
                      {uploadProgress === null ? 'Uploading file...' : `Uploading file... ${uploadProgress}%`}
                    </span>
                    {uploadProgress === null && uploadBytesSent > 0 && (
                      <span>{formatFileSize(uploadBytesSent)} sent</span>
                    )}
                  </div>
                  {uploadProgress !== null && (
                    <div
                      className="h-2 w-full bg-accent-secondary rounded-full overflow-hidden"
                      role="progressbar"
                      aria-label="Upload transfer progress"
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={uploadProgress}
                    >
                      <div
                        className="h-full bg-accent rounded-full transition-all duration-150"
                        style={{ width: `${uploadProgress}%` }}
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {uploadSucceeded && (
            <div role="status" aria-live="polite" className="flex items-start gap-2.5 p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-sm text-emerald-800">
              <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" />
              <div>
                <p className="font-semibold">Document uploaded successfully</p>
                <p className="mt-0.5 text-xs text-emerald-700">
                  The document is now available in your library. Processing continues after upload.
                </p>
              </div>
            </div>
          )}

          <div className="flex items-start gap-2 p-3 rounded-xl bg-background-subtle border border-border-subtle text-[11px] text-text-secondary">
            <Info className="h-4 w-4 shrink-0 text-accent mt-0.5" />
            <p className="leading-relaxed">
              Upload progress reflects file transfer only. Document processing begins after the upload completes.
            </p>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-end gap-3 pt-4 border-t border-border-subtle">
          <Button
            variant="outline"
            size="md"
            onClick={handleClose}
          >
            {uploadSucceeded ? 'Done' : 'Cancel'}
          </Button>

          {!uploadSucceeded && (
            <Button
              variant="primary"
              size="md"
              onClick={handleStartUpload}
              disabled={!file || isUploading}
              isLoading={isUploading}
              leftIcon={<UploadCloud className="h-4 w-4" />}
            >
              Upload Document
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

export default UploadModal;
