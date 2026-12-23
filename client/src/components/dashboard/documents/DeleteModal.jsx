import React from 'react';
import { AlertTriangle, Trash2, X } from 'lucide-react';
import { Button, LoadingSpinner } from '../../index';
import { useDialogAccessibility } from '../../../hooks/useDialogAccessibility';

/**
 * Confirmation dialog before removing a document record.
 *
 * @param {Object} props
 * @param {boolean} props.isOpen
 * @param {Object} props.document
 * @param {Function} props.onConfirm
 * @param {Function} props.onClose
 * @param {boolean} [props.isDeleting]
 * @param {string|null} [props.error]
 * @param {Function} [props.onRefresh]
 * @param {boolean} [props.isRefreshing]
 */
export function DeleteModal({
  isOpen,
  document,
  onConfirm,
  onClose,
  isDeleting = false,
  error = null,
  onRefresh,
  isRefreshing = false,
}) {
  const handleClose = () => {
    if (!isDeleting) onClose();
  };
  const dialogRef = useDialogAccessibility({
    isOpen: isOpen && Boolean(document),
    onClose: handleClose,
  });

  if (!isOpen || !document) return null;

  return (
    <div data-dialog-root className="fixed inset-0 z-50 flex items-center justify-center p-4">
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-primary/40 backdrop-blur-sm transition-opacity"
        aria-hidden="true"
      />

      {/* Modal Card */}
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="delete-dialog-title"
        tabIndex={-1}
        className="relative w-full max-w-md bg-surface rounded-2xl border border-border shadow-2xl p-6 z-10 animate-in fade-in zoom-in-95 duration-150"
      >
        <button
          onClick={handleClose}
          disabled={isDeleting}
          aria-label="Close dialog"
          className="absolute top-4 right-4 p-1.5 text-text-secondary hover:text-primary hover:bg-background rounded-lg transition-colors disabled:cursor-not-allowed disabled:opacity-50"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="flex items-start gap-4 mb-4">
          <div className="h-11 w-11 rounded-xl bg-red-100 text-red-600 flex items-center justify-center shrink-0 border border-red-200/50">
            <AlertTriangle className="h-5 w-5" />
          </div>
          <div>
            <h3
              id="delete-dialog-title"
              className="text-lg font-bold text-primary tracking-tight"
            >
              Delete Document?
            </h3>
            <p className="text-xs text-text-secondary mt-1">
              This removes the document from your library and cannot be undone from this screen.
            </p>
          </div>
        </div>

        <div className="bg-background-subtle rounded-xl p-3 border border-border mb-6">
          <p className="text-xs font-semibold text-primary truncate">
            {document.name}
          </p>
          <p className="text-[11px] text-text-muted mt-0.5">
            {document.fileName} • {document.size}
          </p>
        </div>

        {error && (
          <div role="alert" className="mb-5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-3 text-xs text-red-700">
            <p>{error}</p>
            {onRefresh && (
              <Button
                variant="outline"
                size="sm"
                className="mt-2"
                onClick={onRefresh}
                disabled={isDeleting}
                isLoading={isRefreshing}
              >
                Refresh list
              </Button>
            )}
          </div>
        )}

        <div className="flex items-center justify-end gap-3">
          <Button
            variant="outline"
            size="md"
            onClick={handleClose}
            disabled={isDeleting}
            data-dialog-initial-focus
          >
            Cancel
          </Button>
          <button
            type="button"
            onClick={() => onConfirm(document.id)}
            disabled={isDeleting}
            aria-busy={isDeleting}
            className="inline-flex items-center justify-center font-medium transition-all duration-200 ease-in-out px-4 py-2 text-sm rounded-xl gap-2 bg-red-600 hover:bg-red-700 text-white shadow-subtle focus:outline-none focus:ring-2 focus:ring-red-500 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isDeleting ? (
              <>
                <LoadingSpinner size="sm" variant="white" />
                <span>Deleting...</span>
              </>
            ) : (
              <>
                <Trash2 className="h-4 w-4" />
                <span>Confirm Delete</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}

export default DeleteModal;
