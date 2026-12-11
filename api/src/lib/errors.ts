export class AppError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export function badRequest(message: string, code = 'VALIDATION_ERROR'): AppError {
  return new AppError(400, code, message);
}

export function unauthorized(message = 'Authentication required'): AppError {
  return new AppError(401, 'UNAUTHORIZED', message);
}

export function forbidden(message = 'Forbidden'): AppError {
  return new AppError(403, 'FORBIDDEN', message);
}

export function notFound(message = 'Not found'): AppError {
  return new AppError(404, 'NOT_FOUND', message);
}

export function conflict(message: string, code = 'CONFLICT'): AppError {
  return new AppError(409, code, message);
}

export function unprocessable(message: string, code = 'UNPROCESSABLE'): AppError {
  return new AppError(422, code, message);
}

export function tooManyRequests(message = 'Too many requests'): AppError {
  return new AppError(429, 'RATE_LIMITED', message);
}

export function serviceUnavailable(message = 'Service unavailable'): AppError {
  return new AppError(503, 'SERVICE_UNAVAILABLE', message);
}
