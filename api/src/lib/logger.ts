export type LogLevel = 'debug' | 'info' | 'warn' | 'error' | 'silent';

export interface Logger {
  debug(event: string, fields?: Record<string, unknown>): void;
  info(event: string, fields?: Record<string, unknown>): void;
  warn(event: string, fields?: Record<string, unknown>): void;
  error(event: string, fields?: Record<string, unknown>): void;
}

const LOG_PRIORITY: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
  silent: 100
};

const SENSITIVE_KEY_FRAGMENTS = [
  'password',
  'secret',
  'token',
  'ticket',
  'authorization',
  'cookie',
  'jwt',
  'databaseurl',
  'connectionstring'
];

function isSensitiveKey(key: string): boolean {
  const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, '');
  return SENSITIVE_KEY_FRAGMENTS.some((fragment) => normalized.includes(fragment));
}

function sanitizeString(value: string): string {
  return value
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]')
    .replace(/postgres(?:ql)?:\/\/[^@\s]+@/gi, 'postgres://[REDACTED]@')
    .replace(/\/invites\/[^/\s]+\/accept/gi, '/invites/[REDACTED]/accept');
}

function sanitizeValue(value: unknown, seen = new WeakSet<object>()): unknown {
  if (value === null || value === undefined) {
    return value;
  }
  if (typeof value === 'string') {
    return sanitizeString(value);
  }
  if (typeof value !== 'object') {
    return value;
  }
  if (value instanceof Error) {
    return {
      name: value.name,
      message: sanitizeString(value.message)
    };
  }
  if (seen.has(value)) {
    return '[Circular]';
  }
  seen.add(value);

  if (Array.isArray(value)) {
    return value.map((item) => sanitizeValue(item, seen));
  }

  const sanitized: Record<string, unknown> = {};
  for (const [key, entryValue] of Object.entries(value)) {
    if (isSensitiveKey(key)) {
      sanitized[key] = '[REDACTED]';
    } else {
      sanitized[key] = sanitizeValue(entryValue, seen);
    }
  }
  return sanitized;
}

export interface CreateLoggerOptions {
  level?: LogLevel;
  write?: (line: string, level: Exclude<LogLevel, 'silent'>) => void;
}

export function createLogger(options: CreateLoggerOptions = {}): Logger {
  const minPriority = LOG_PRIORITY[options.level ?? 'info'];
  const write =
    options.write ??
    ((line: string, level: Exclude<LogLevel, 'silent'>) => {
      if (level === 'error' || level === 'warn') {
        process.stderr.write(`${line}\n`);
      } else {
        process.stdout.write(`${line}\n`);
      }
    });

  function emit(level: Exclude<LogLevel, 'silent'>, event: string, fields?: Record<string, unknown>) {
    if (LOG_PRIORITY[level] < minPriority) {
      return;
    }
    const sanitizedFields = fields
      ? (sanitizeValue(fields) as Record<string, unknown>)
      : undefined;
    const record = {
      timestamp: new Date().toISOString(),
      level,
      event,
      ...sanitizedFields
    };
    write(JSON.stringify(record), level);
  }

  return {
    debug: (event, fields) => emit('debug', event, fields),
    info: (event, fields) => emit('info', event, fields),
    warn: (event, fields) => emit('warn', event, fields),
    error: (event, fields) => emit('error', event, fields)
  };
}
