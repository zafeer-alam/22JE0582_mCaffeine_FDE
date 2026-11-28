type LogLevel = "INFO" | "WARN" | "ERROR";

interface LogPayload {
  timestamp: string;
  level: LogLevel;
  context: string;
  message: string;
  meta?: Record<string, unknown>;
}

function writeLog(
  level: LogLevel,
  context: string,
  message: string,
  meta?: Record<string, unknown>
): void {
  const payload: LogPayload = {
    timestamp: new Date().toISOString(),
    level,
    context,
    message,
    ...(meta ? { meta } : {}),
  };

  const line = JSON.stringify(payload);
  if (level === "ERROR") {
    console.error(line);
  } else if (level === "WARN") {
    console.warn(line);
  } else {
    console.log(line);
  }
}

export function logInfo(
  context: string,
  message: string,
  meta?: Record<string, unknown>
): void {
  writeLog("INFO", context, message, meta);
}

export function logWarn(
  context: string,
  message: string,
  meta?: Record<string, unknown>
): void {
  writeLog("WARN", context, message, meta);
}

function redactSecrets(text: string): string {
  return text
    .replace(/postgres(?:ql)?:\/\/[^\s"'`]+/gi, "[REDACTED_DATABASE_URL]")
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]");
}

export function logError(
  context: string,
  message: string,
  error?: unknown,
  meta?: Record<string, unknown>
): void {
  const rawErrorMessage =
    error instanceof Error ? error.message : error ? String(error) : undefined;
  const errorMessage = rawErrorMessage
    ? redactSecrets(rawErrorMessage)
    : undefined;
  writeLog("ERROR", context, message, {
    ...meta,
    ...(errorMessage ? { error: errorMessage } : {}),
  });
}
