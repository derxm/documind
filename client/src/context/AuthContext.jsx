import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import authService from '../services/authService';
import {
  clearAccessToken,
  setAuthFailureHandler,
} from '../services/tokenStore';

const AuthContext = createContext(null);

let activeAuthFailureHandler = null;

function extractAuthErrorMessage(error, fallbackMessage) {
  const data = error?.response?.data;

  if (data) {
    if (Array.isArray(data.errors) && data.errors.length > 0 && data.errors[0]?.message) {
      return data.errors[0].message;
    }
    if (typeof data.message === 'string' && data.message.trim().length > 0) {
      return data.message;
    }
  }

  if (error && !error.response) {
    return 'Unable to connect to the server. Please check your connection and try again.';
  }

  return fallbackMessage;
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [isInitializing, setIsInitializing] = useState(true);
  const [authError, setAuthError] = useState(null);

  const clearAuthError = useCallback(() => {
    setAuthError(null);
  }, []);

  // Register terminal authentication-failure handler without clobbering newer registrations
  useEffect(() => {
    const handleAuthFailure = () => {
      setUser(null);
    };

    activeAuthFailureHandler = handleAuthFailure;
    setAuthFailureHandler(handleAuthFailure);

    return () => {
      if (activeAuthFailureHandler === handleAuthFailure) {
        activeAuthFailureHandler = null;
        setAuthFailureHandler(null);
      }
    };
  }, []);

  // Initial session restoration via shared single-flight refresh lock
  useEffect(() => {
    let isCancelled = false;

    async function restoreSession() {
      try {
        const data = await authService.refresh();
        if (!isCancelled) {
          setUser(data?.user ?? null);
        }
      } catch {
        clearAccessToken();
        if (!isCancelled) {
          setUser(null);
        }
      } finally {
        if (!isCancelled) {
          setIsInitializing(false);
        }
      }
    }

    restoreSession();

    return () => {
      isCancelled = true;
    };
  }, []);

  const login = useCallback(async ({ email, password }) => {
    setAuthError(null);
    try {
      const data = await authService.login({ email, password });
      const authenticatedUser = data?.user ?? null;
      setUser(authenticatedUser);
      return authenticatedUser;
    } catch (error) {
      const message = extractAuthErrorMessage(
        error,
        'Invalid email or password. Please try again.'
      );
      setAuthError(message);
      throw error;
    }
  }, []);

  const register = useCallback(async ({ fullName, email, password }) => {
    setAuthError(null);
    try {
      const data = await authService.register({ fullName, email, password });
      const authenticatedUser = data?.user ?? null;
      setUser(authenticatedUser);
      return authenticatedUser;
    } catch (error) {
      const message = extractAuthErrorMessage(
        error,
        'Unable to create account. Please try again.'
      );
      setAuthError(message);
      throw error;
    }
  }, []);

  const logout = useCallback(async () => {
    setAuthError(null);
    try {
      await authService.logout();
    } catch {
      // Local authentication must still be cleared if the network request fails
    } finally {
      clearAccessToken();
      setUser(null);
    }
  }, []);

  const logoutAll = useCallback(async () => {
    setAuthError(null);
    try {
      await authService.logoutAll();
    } catch {
      // Local authentication must still be cleared if the network request fails
    } finally {
      clearAccessToken();
      setUser(null);
    }
  }, []);

  const isAuthenticated = Boolean(user);

  const value = useMemo(
    () => ({
      user,
      isAuthenticated,
      isInitializing,
      authError,
      login,
      register,
      logout,
      logoutAll,
      clearAuthError,
    }),
    [
      user,
      isAuthenticated,
      isInitializing,
      authError,
      login,
      register,
      logout,
      logoutAll,
      clearAuthError,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider.');
  }
  return context;
}

export default AuthContext;
