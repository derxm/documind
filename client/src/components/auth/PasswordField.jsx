import React, { useState } from 'react';
import { Eye, EyeOff, Lock } from 'lucide-react';

/**
 * Accessible password input with visibility toggle matching the DocuMind AI Input styles.
 */
export function PasswordField({
  id,
  name,
  label,
  value,
  onChange,
  error,
  placeholder = '••••••••',
  autoComplete,
  disabled = false,
}) {
  const [isVisible, setIsVisible] = useState(false);
  const errorId = `${id}-error`;

  const borderClasses = error
    ? 'border-red-300 focus:border-red-500 focus:ring-red-500/10'
    : 'border-border focus:border-accent focus:ring-accent/10';

  return (
    <div className="w-full text-left">
      <label
        htmlFor={id}
        className="block text-sm font-medium text-text-primary mb-1.5 select-none"
      >
        {label}
      </label>

      <div className="relative rounded-xl">
        <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-text-secondary">
          <Lock className="h-4 w-4" aria-hidden="true" />
        </div>

        <input
          id={id}
          name={name}
          type={isVisible ? 'text' : 'password'}
          value={value}
          onChange={onChange}
          placeholder={placeholder}
          autoComplete={autoComplete}
          disabled={disabled}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? errorId : undefined}
          className={`
            block w-full rounded-xl bg-surface border text-sm text-text-primary placeholder:text-text-secondary/60
            transition-all duration-200 ease-in-out
            focus:outline-none focus:ring-4
            disabled:bg-background-subtle disabled:text-text-muted disabled:cursor-not-allowed
            pl-10 pr-11 py-2.5
            ${borderClasses}
          `}
        />

        <button
          type="button"
          onClick={() => setIsVisible((prev) => !prev)}
          disabled={disabled}
          aria-label={isVisible ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}
          aria-pressed={isVisible}
          className="absolute inset-y-0 right-0 px-3 flex items-center text-text-secondary hover:text-primary transition-colors focus:outline-none focus:ring-2 focus:ring-accent rounded-r-xl"
        >
          {isVisible ? (
            <EyeOff className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Eye className="h-4 w-4" aria-hidden="true" />
          )}
        </button>
      </div>

      {error && (
        <p id={errorId} role="alert" className="mt-1.5 text-xs text-red-600 font-medium">
          {error}
        </p>
      )}
    </div>
  );
}

export default PasswordField;
