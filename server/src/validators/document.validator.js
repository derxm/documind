import { z } from 'zod';

const MAX_POSTGRES_OFFSET = 2_147_483_647;

export const listDocumentsQuerySchema = z
  .object({
    page: z.coerce
      .number()
      .int('Page must be an integer')
      .min(1, 'Page must be at least 1')
      .default(1),
    limit: z.coerce
      .number()
      .int('Limit must be an integer')
      .min(1, 'Limit must be at least 1')
      .max(50, 'Limit must not exceed 50')
      .default(10),
    search: z.preprocess(
      (val) => {
        if (typeof val !== 'string') return val;
        const trimmed = val.trim();
        return trimmed.length === 0 ? undefined : trimmed;
      },
      z.string().max(100, 'Search query must not exceed 100 characters').optional()
    ),
    status: z.enum(['PENDING', 'PROCESSING', 'COMPLETED', 'FAILED']).optional(),
    type: z.enum(['PDF', 'DOCX']).optional(),
    sortBy: z.enum(['createdAt', 'originalName', 'fileSizeBytes']).default('createdAt'),
    sortOrder: z.enum(['asc', 'desc']).default('desc'),
  })
  .superRefine(({ page, limit }, ctx) => {
    const skip = (page - 1) * limit;
    if (!Number.isSafeInteger(skip) || skip < 0 || skip > MAX_POSTGRES_OFFSET) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['page'],
        message: 'Requested page exceeds safe pagination bounds',
      });
    }
  });

export const documentIdParamsSchema = z.object({
  id: z.string().uuid('Document ID must be a valid UUID'),
});
