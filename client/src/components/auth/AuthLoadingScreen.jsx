import React from 'react';
import { Sparkles } from 'lucide-react';
import { LoadingSpinner } from '../LoadingSpinner';

/**
 * Full-viewport loading state displayed while initial session restoration runs.
 */
export function AuthLoadingScreen() {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="Checking authentication status"
      className="min-h-screen w-full bg-background flex flex-col items-center justify-center px-4"
    >
      <div className="flex flex-col items-center gap-4 text-center">
        <div className="h-11 w-11 rounded-2xl bg-primary text-white flex items-center justify-center shadow-subtle">
          <Sparkles className="h-5 w-5 text-accent-secondary" aria-hidden="true" />
        </div>
        <LoadingSpinner size="lg" variant="accent" aria-hidden="true" />
        <div className="space-y-1">
          <p className="text-sm font-semibold text-primary">DocuMind AI</p>
          <p className="text-xs text-text-secondary">Restoring your session...</p>
        </div>
      </div>
    </div>
  );
}

export default AuthLoadingScreen;
