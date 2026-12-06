import { McpServer } from '@modelcontextprotocol/server';
import pkg from '../package.json' with { type: 'json' };
import type { ServerContext } from './context.ts';
import { registerPrompts } from './prompts.ts';
import { registerResources } from './resources.ts';
import { registerTools } from './tools.ts';

export const SERVER_VERSION = pkg.version;

export function createServer(ctx: ServerContext): McpServer {
  const server = new McpServer(
    { name: 'fretline', version: SERVER_VERSION },
    {
      instructions:
        'Fretline is a guitar practice player. Write songs as Fretline Song JSON v1: call get_format_spec once per session first, ' +
        'then create_song. Edit with get_song + patch_song / upsert_section / update_song using the returned revision. ' +
        "Each track's sound is its instrument preset (distortion, clean, jazz, nylon and more, listed in the spec). " +
        'set_sound changes the reverb and SoundFont for the whole app.',
    },
  );
  registerTools(server, ctx);
  registerResources(server, ctx);
  registerPrompts(server);
  return server;
}
