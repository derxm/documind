import { useEffect, useRef } from 'react';

const activeDialogs = [];
const inertedElements = new Map();
let originalBodyOverflow = null;

const getFocusableElements = (dialog) =>
  Array.from(
    dialog.querySelectorAll(
      'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )
  ).filter((element) =>
    !element.closest('[inert]') &&
    !element.hasAttribute('hidden') &&
    element.getAttribute('aria-disabled') !== 'true' &&
    element.getAttribute('aria-hidden') !== 'true' &&
    element.getClientRects().length > 0
  );

function syncModalEnvironment() {
  const topDialog = activeDialogs[activeDialogs.length - 1];
  const shouldBeInert = new Set();

  if (topDialog) {
    activeDialogs.slice(0, -1).forEach(({ root }) => {
      if (!root.contains(topDialog.root)) shouldBeInert.add(root);
    });

    let branch = topDialog.root;
    while (branch.parentElement) {
      const parent = branch.parentElement;
      Array.from(parent.children).forEach((sibling) => {
        if (sibling !== branch) shouldBeInert.add(sibling);
      });
      branch = parent;
    }

    if (originalBodyOverflow === null) {
      originalBodyOverflow = document.body.style.overflow;
    }
    document.body.style.overflow = 'hidden';
  } else if (originalBodyOverflow !== null) {
    document.body.style.overflow = originalBodyOverflow;
    originalBodyOverflow = null;
  }

  inertedElements.forEach((previous, element) => {
    if (shouldBeInert.has(element)) return;
    element.inert = previous.inert;
    if (previous.ariaHidden === null) {
      element.removeAttribute('aria-hidden');
    } else {
      element.setAttribute('aria-hidden', previous.ariaHidden);
    }
    inertedElements.delete(element);
  });

  shouldBeInert.forEach((element) => {
    if (!inertedElements.has(element)) {
      inertedElements.set(element, {
        inert: element.inert,
        ariaHidden: element.getAttribute('aria-hidden'),
      });
    }
    element.inert = true;
    element.setAttribute('aria-hidden', 'true');
  });
}

export function useDialogAccessibility({
  isOpen = true,
  onClose,
  closeOnEscape = true,
} = {}) {
  const dialogRef = useRef(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!isOpen || !dialog) return undefined;

    const root = dialog.closest('[data-dialog-root]') || dialog;
    const previouslyFocused = document.activeElement;
    const entry = { dialog, root };
    activeDialogs.push(entry);

    const initialFocus =
      dialog.querySelector('[data-dialog-initial-focus]') ||
      dialog.querySelector('[autofocus]') ||
      getFocusableElements(dialog)[0] ||
      dialog;
    initialFocus.focus();
    syncModalEnvironment();

    const handleKeyDown = (event) => {
      if (activeDialogs[activeDialogs.length - 1] !== entry) return;

      if (event.key === 'Escape' && closeOnEscape) {
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current?.();
        return;
      }

      if (event.key !== 'Tab') return;

      const focusableElements = getFocusableElements(dialog);
      if (focusableElements.length === 0) {
        event.preventDefault();
        dialog.focus();
        return;
      }

      const first = focusableElements[0];
      const last = focusableElements[focusableElements.length - 1];
      const activeElement = document.activeElement;

      if (event.shiftKey && (activeElement === first || !dialog.contains(activeElement))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (activeElement === last || !dialog.contains(activeElement))) {
        event.preventDefault();
        first.focus();
      }
    };

    dialog.addEventListener('keydown', handleKeyDown);

    return () => {
      dialog.removeEventListener('keydown', handleKeyDown);
      const entryIndex = activeDialogs.indexOf(entry);
      if (entryIndex >= 0) activeDialogs.splice(entryIndex, 1);
      syncModalEnvironment();

      const isAvailableForFocus = (element) =>
        element instanceof HTMLElement &&
        element.isConnected &&
        element !== document.body &&
        !element.closest('[inert], [hidden]') &&
        element.getClientRects().length > 0;
      let focusTarget = previouslyFocused;

      if (!isAvailableForFocus(focusTarget) && previouslyFocused instanceof HTMLElement) {
        const hiddenContainer = previouslyFocused.closest('[hidden]');
        if (hiddenContainer?.id) {
          focusTarget = Array.from(document.querySelectorAll('[aria-controls]')).find(
            (element) => element.getAttribute('aria-controls') === hiddenContainer.id
          );
        }
      }

      if (isAvailableForFocus(focusTarget)) {
        focusTarget.focus();
      }

      if (!isAvailableForFocus(focusTarget) || document.activeElement !== focusTarget) {
        const fallback = document.querySelector('main h1');
        if (fallback) {
          fallback.setAttribute('tabindex', '-1');
          fallback.focus();
        }
      }
    };
  }, [closeOnEscape, isOpen]);

  return dialogRef;
}
