export type ErrorCode =
  | 'E_NOT_FOUND'
  | 'E_INVALID_INPUT'
  | 'E_FORBIDDEN'
  | 'E_INVALID_TRANSITION'
  | 'E_NOT_READY'
  | 'E_CLAIMED'
  | 'E_SCOPE_CONFLICT'
  | 'E_OUT_OF_SCOPE'
  | 'E_VERIFY_FAILED'
  | 'E_NOT_OWNER'
  | 'E_NOT_ASSIGNED'
  | 'E_CYCLE'
  | 'E_CONTAINER'
  | 'E_BUSY'
  | 'E_SCHEMA_TOO_NEW'
  | 'E_INTERNAL';

/** Every failure the engine reports on purpose. Interfaces turn it into text or JSON. */
export class OpenTaskError extends Error {
  readonly code: ErrorCode;
  readonly details: Record<string, unknown> | undefined;

  constructor(code: ErrorCode, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'OpenTaskError';
    this.code = code;
    this.details = details;
  }

  toJSON(): { code: ErrorCode; message: string; details?: Record<string, unknown> } {
    return this.details
      ? { code: this.code, message: this.message, details: this.details }
      : { code: this.code, message: this.message };
  }
}
