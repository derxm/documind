import { z } from 'zod';

const PLACEHOLDER_SECRETS = new Set([
  'replace_with_a_cryptographically_random_secret_at_least_32_chars',
  'your_jwt_access_secret_here',
  'your_supabase_service_role_key_here',
  'https://your-project-ref.supabase.co',
  'changeme',
  'secret',
]);

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  CLIENT_URL: z.string().url('CLIENT_URL must be a valid URL').default('http://localhost:5173'),
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),

  JWT_ACCESS_SECRET: z
    .string({ required_error: 'JWT_ACCESS_SECRET is required' })
    .trim()
    .min(32, 'JWT_ACCESS_SECRET must be at least 32 characters long')
    .refine((val) => !PLACEHOLDER_SECRETS.has(val.toLowerCase()), {
      message: 'JWT_ACCESS_SECRET must not use a placeholder value',
    }),
  JWT_ACCESS_EXPIRES_IN: z.string().min(1).default('15m'),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(7),

  COOKIE_SECURE: z.enum(['true', 'false']).optional(),
  COOKIE_SAMESITE: z.enum(['lax', 'strict', 'none']).default('lax'),

  SUPABASE_URL: z
    .string({ required_error: 'SUPABASE_URL is required' })
    .trim()
    .url('SUPABASE_URL must be a valid URL')
    .refine(
      (val) => {
        const lower = val.toLowerCase();
        return (
          (lower.startsWith('https://') || lower.startsWith('http://')) &&
          !PLACEHOLDER_SECRETS.has(lower)
        );
      },
      { message: 'SUPABASE_URL must be a valid non-placeholder HTTP(S) URL' }
    ),
  SUPABASE_SERVICE_ROLE_KEY: z
    .string({ required_error: 'SUPABASE_SERVICE_ROLE_KEY is required' })
    .trim()
    .min(1, 'SUPABASE_SERVICE_ROLE_KEY is required')
    .refine((val) => !PLACEHOLDER_SECRETS.has(val.toLowerCase()), {
      message: 'SUPABASE_SERVICE_ROLE_KEY must not use a placeholder value',
    }),
  SUPABASE_STORAGE_BUCKET: z
    .string({ required_error: 'SUPABASE_STORAGE_BUCKET is required' })
    .trim()
    .min(1, 'SUPABASE_STORAGE_BUCKET is required'),

  DOCUMENT_WORKER_POLL_INTERVAL_MS: z.coerce.number().int().min(250).max(60000).default(5000),
  OPENAI_API_KEY: z.string().optional().default(''),
}).superRefine((val, ctx) => {
  const cookieSecure =
    val.COOKIE_SECURE !== undefined
      ? val.COOKIE_SECURE === 'true'
      : val.NODE_ENV === 'production';

  if (val.COOKIE_SAMESITE === 'none' && !cookieSecure) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['COOKIE_SECURE'],
      message: 'COOKIE_SECURE=true is required when COOKIE_SAMESITE=none',
    });
  }
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  const formatted = parsed.error.issues
    .map((issue) => `  - ${issue.path.join('.') || 'env'}: ${issue.message}`)
    .join('\n');
  console.error(`[DocuMind AI] Invalid environment configuration:\n${formatted}`);
  process.exit(1);
}

const data = parsed.data;

export const env = {
  PORT: data.PORT,
  NODE_ENV: data.NODE_ENV,
  DATABASE_URL: data.DATABASE_URL,
  CLIENT_URL: data.CLIENT_URL,
  TRUST_PROXY: data.TRUST_PROXY,
  JWT_ACCESS_SECRET: data.JWT_ACCESS_SECRET,
  JWT_ACCESS_EXPIRES_IN: data.JWT_ACCESS_EXPIRES_IN,
  REFRESH_TOKEN_TTL_DAYS: data.REFRESH_TOKEN_TTL_DAYS,
  COOKIE_SECURE:
    data.COOKIE_SECURE !== undefined
      ? data.COOKIE_SECURE === 'true'
      : data.NODE_ENV === 'production',
  COOKIE_SAMESITE: data.COOKIE_SAMESITE,
  SUPABASE_URL: data.SUPABASE_URL,
  SUPABASE_SERVICE_ROLE_KEY: data.SUPABASE_SERVICE_ROLE_KEY,
  SUPABASE_STORAGE_BUCKET: data.SUPABASE_STORAGE_BUCKET,
  DOCUMENT_WORKER_POLL_INTERVAL_MS: data.DOCUMENT_WORKER_POLL_INTERVAL_MS,
  OPENAI_API_KEY: data.OPENAI_API_KEY,
};

export default env;
