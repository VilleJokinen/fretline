export type ToolErrorCode =
  'E_NOT_FOUND' | 'E_CONFLICT' | 'E_EDITING' | 'E_NOT_JSON' | 'E_INVALID' | 'E_PATCH' | 'E_RATE_LIMIT' | 'E_EXISTS' | 'E_IO' | 'E_INTERNAL';

/** An error the model can act on; becomes an `isError` tool result with this code. */
export class ToolError extends Error {
  constructor(
    readonly code: ToolErrorCode,
    message: string,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
}
