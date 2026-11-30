/**
 * Wraps an async Express route handler so rejected promises are forwarded to next().
 *
 * @param {Function} fn - Async Express handler (req, res, next)
 * @returns {Function}
 */
export const asyncHandler = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);

export default asyncHandler;
