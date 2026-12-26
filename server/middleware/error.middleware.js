/**
 * Centralized Error Handling Middleware
 * Prevents leaking stack traces, environment secrets, or service keys.
 */

function errorHandler(err, req, res, next) {
  // Safe console log for server diagnostics
  console.error(`[Error] ${req.method} ${req.originalUrl}:`, err.message || err);

  const statusCode = err.status || err.statusCode || 500;

  // Mask internal/database details on 5xx responses or Postgres error codes
  let clientMessage = 'Internal server error occurred.';
  if (err.code && typeof err.code === 'string' && (err.code.startsWith('23') || err.code.startsWith('42') || err.code.startsWith('22'))) {
    clientMessage = 'Database operation failed. Please check your data and try again.';
  } else if (statusCode < 500 && err.message) {
    clientMessage = err.message;
  } else if (process.env.NODE_ENV !== 'production' && err.message && statusCode === 500) {
    clientMessage = 'Internal server error occurred.';
  }

  // Prevent leaking internal stack trace in production or general response
  res.status(statusCode).json({
    success: false,
    error: clientMessage
  });
}

function notFoundHandler(req, res) {
  res.status(404).json({
    success: false,
    error: `Route not found: ${req.method} ${req.originalUrl}`
  });
}

module.exports = {
  errorHandler,
  notFoundHandler
};
