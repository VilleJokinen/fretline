import type { Diagnostic } from '@fretline/song-core';
import type { CallToolResult } from '@modelcontextprotocol/server';
import { ToolError } from './errors.ts';
import type { Logger } from './log.ts';

type Data = Record<string, unknown>;

/** Success: structured JSON plus a text summary (with the JSON) for clients that ignore structuredContent. */
export function ok(summary: string, data: Data, includeJson = true): CallToolResult {
  return {
    content: [{ type: 'text', text: includeJson ? `${summary}\n\n${JSON.stringify(data)}` : summary }],
    structuredContent: data,
  };
}

export function fail(code: string, message: string, data: Data = {}): CallToolResult {
  const lines = [`${code}: ${message}`];
  const diags = data.diagnostics as Diagnostic[] | undefined;
  if (diags?.length) lines.push('', diagnosticsText(diags));
  if (typeof data.hint === 'string') lines.push(`Hint: ${data.hint}`);
  return { isError: true, content: [{ type: 'text', text: lines.join('\n') }], structuredContent: { code, message, ...data } };
}

export function diagnosticsText(diags: Diagnostic[]): string {
  return diags.map((d) => `${d.code} ${d.path || '/'}: ${d.message}${d.hint ? ` Fix: ${d.hint}` : ''}`).join('\n');
}

/** Run a tool body, turning ToolErrors into model-actionable results and anything else into E_INTERNAL. */
export async function guard(log: Logger, tool: string, fn: () => Promise<CallToolResult>): Promise<CallToolResult> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof ToolError) {
      if (e.code === 'E_IO') log.error(`${tool}: ${e.message}`);
      return fail(e.code, e.message, e.extra);
    }
    log.error(`${tool}: unexpected`, e);
    return fail('E_INTERNAL', 'Unexpected server error. Details are in logs/mcp.log.');
  }
}
