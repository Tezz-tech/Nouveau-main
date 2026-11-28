/** Operational error with an HTTP status and a stable machine-readable code. */
export class AppError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}
export const notFound = (msg = 'Not found') => new AppError(404, 'not_found', msg);
export const badRequest = (msg, details) => new AppError(400, 'bad_request', msg, details);
