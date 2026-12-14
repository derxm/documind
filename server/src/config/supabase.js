import { createClient } from '@supabase/supabase-js';
import { env } from './env.js';

const SUPABASE_REQUEST_TIMEOUT_MS = 30_000;

/**
 * Custom fetch wrapper that enforces a 30-second request timeout.
 *
 * Uses AbortSignal.timeout() as the timeout source and combines it with
 * any caller-supplied signal via AbortSignal.any() so that explicit
 * cancellations (e.g. from the SDK's internal abort logic) are still
 * respected alongside the timeout.
 *
 * Authorization headers and URL contents are never logged.
 *
 * @param {RequestInfo | URL} input
 * @param {RequestInit}       [init]
 * @returns {Promise<Response>}
 */
function fetchWithTimeout(input, init = {}) {
  const timeoutSignal = AbortSignal.timeout(SUPABASE_REQUEST_TIMEOUT_MS);

  // Preserve any signal already supplied by the SDK or the caller.
  const signal =
    init.signal
      ? AbortSignal.any([init.signal, timeoutSignal])
      : timeoutSignal;

  return fetch(input, { ...init, signal });
}

/**
 * Server-side Supabase client configured with the service-role key.
 *
 * - Browser session persistence and token auto-refresh are disabled.
 * - All outbound requests are subject to a 30-second timeout.
 */
export const supabase = createClient(
  env.SUPABASE_URL,
  env.SUPABASE_SERVICE_ROLE_KEY,
  {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: {
      fetch: fetchWithTimeout,
    },
  }
);

export default supabase;
