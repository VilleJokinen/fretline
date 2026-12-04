// JSON Schema export of the Song JSON v1 Zod schema, for MCP tool `inputSchema` (see Q5 in docs/14).

import { z } from 'zod';
import { SongSchema } from './schema.ts';

export function songJsonSchema(): Record<string, unknown> {
  return z.toJSONSchema(SongSchema, { target: 'draft-2020-12' }) as Record<string, unknown>;
}
