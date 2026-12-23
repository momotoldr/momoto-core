/**
 * Minimal structured JSON logger. Keep log entries free of PII and secrets —
 * room codes and socket ids are the only identifiers we log.
 *
 * `event` is the stable name to search and chart by. Railway displays and text-searches
 * `message`, so every line has one: the event name, unless the caller passes its own.
 */
type Level = 'info' | 'warn' | 'error'

/** `ts`, `level` and `event` are the logger's own: passing one would overwrite it. */
export type LogMeta = Record<string, unknown> & { ts?: never; level?: never; event?: never }

type LogListener = (event: string, meta: LogMeta) => void

let listener: LogListener | null = null

/** Hear every warning and error (`lib/opsAlerts.ts`). */
export function setLogListener(next: LogListener | null): void {
  listener = next
}

function emit(level: Level, event: string, meta?: LogMeta): void {
  const line = JSON.stringify({
    ts: new Date().toISOString(),
    level,
    event,
    message: event,
    ...meta,
  })
  if (level === 'error') console.error(line)
  else if (level === 'warn') console.warn(line)
  else console.log(line)
  if (level !== 'info') listener?.(event, meta ?? {})
}

export const logger = {
  info: (event: string, meta?: LogMeta) => emit('info', event, meta),
  warn: (event: string, meta?: LogMeta) => emit('warn', event, meta),
  error: (event: string, meta?: LogMeta) => emit('error', event, meta),
}
