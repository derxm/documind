import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { AlertCircle, Mail } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { Button, Input } from '../../components';
import { AuthLayout } from '../../components/auth/AuthLayout';
import { PasswordField } from '../../components/auth/PasswordField';
import { normalizeEmail, validateLoginForm } from '../../utils/authValidation';

function getPostLoginDestination(from) {
  if (from && typeof from.pathname === 'string' && from.pathname.startsWith('/')) {
    return `${from.pathname}${from.search || ''}${from.hash || ''}`;
  }
  return '/dashboard';
}

export function LoginPage() {
  const { login, authError, clearAuthError } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    clearAuthError();
    return () => clearAuthError();
  }, [clearAuthError]);

  const handleEmailChange = (event) => {
    setEmail(event.target.value);
    if (fieldErrors.email) {
      setFieldErrors((prev) => ({ ...prev, email: '' }));
    }
    if (authError) clearAuthError();
  };

  const handlePasswordChange = (event) => {
    setPassword(event.target.value);
    if (fieldErrors.password) {
      setFieldErrors((prev) => ({ ...prev, password: '' }));
    }
    if (authError) clearAuthError();
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (isSubmitting) return;

    const errors = validateLoginForm({ email, password });
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      return;
    }

    setFieldErrors({});
    setIsSubmitting(true);

    try {
      await login({
        email: normalizeEmail(email),
        password,
      });

      const destination = getPostLoginDestination(location.state?.from);
      navigate(destination, { replace: true });
    } catch {
      // Error state is handled by AuthContext and displayed via authError
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <AuthLayout
      title="Welcome back"
      subtitle="Sign in to your DocuMind AI account to continue."
    >
      <form onSubmit={handleSubmit} noValidate className="space-y-5">
        {authError && (
          <div
            role="alert"
            aria-live="assertive"
            className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-700"
          >
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-red-600" aria-hidden="true" />
            <span>{authError}</span>
          </div>
        )}

        <Input
          id="login-email"
          name="email"
          type="email"
          label="Email address"
          placeholder="you@example.com"
          autoComplete="email"
          value={email}
          onChange={handleEmailChange}
          error={fieldErrors.email}
          disabled={isSubmitting}
          leftIcon={<Mail className="h-4 w-4" aria-hidden="true" />}
        />

        <PasswordField
          id="login-password"
          name="password"
          label="Password"
          autoComplete="current-password"
          value={password}
          onChange={handlePasswordChange}
          error={fieldErrors.password}
          disabled={isSubmitting}
        />

        <Button
          type="submit"
          variant="primary"
          size="lg"
          fullWidth
          isLoading={isSubmitting}
        >
          {isSubmitting ? 'Signing in...' : 'Sign in'}
        </Button>

        <p className="text-center text-sm text-text-secondary pt-2">
          Don&apos;t have an account?{' '}
          <Link
            to="/register"
            className="font-semibold text-accent hover:text-accent-hover transition-colors focus:outline-none focus:ring-2 focus:ring-accent rounded"
          >
            Create an account
          </Link>
        </p>
      </form>
    </AuthLayout>
  );
}

export default LoginPage;
