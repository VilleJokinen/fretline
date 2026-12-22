// Resources (docs/05#resources). Tools stay the primary path; resources serve clients that let the
// user attach context.

import { ResourceTemplate, type McpServer } from '@modelcontextprotocol/server';
import full from '../../fixtures/valid/claude-m0-three-section-song.json' with { type: 'json' };
import exercise from '../../fixtures/valid/claude-m0-speed-exercise.json' with { type: 'json' };
import minimal from '../../fixtures/valid/minimal.json' with { type: 'json' };
import riff from '../../fixtures/valid/riff-drop-c-sharp.json' with { type: 'json' };
import type { ServerContext } from './context.ts';
import { authoringGuideText, formatSpecText } from './spec.ts';
import { PRODUCT_NAME } from './product.ts';

export const EXAMPLES: Record<string, unknown> = {
  minimal,
  'riff-drop-c-sharp': riff,
  'exercise-speed': exercise,
  'full-song': full,
};

const json = (uri: URL, v: unknown) => ({ contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify(v, null, 2) }] });

export function registerResources(server: McpServer, { lib }: ServerContext) {
  server.registerResource(
    'song-format',
    'fretline://spec/song-v1',
    { title: `${PRODUCT_NAME} Song JSON v1 spec`, mimeType: 'text/markdown' },
    async (uri) => ({
      contents: [{ uri: uri.href, mimeType: 'text/markdown', text: formatSpecText }],
    }),
  );

  server.registerResource(
    'authoring-guide',
    'fretline://guide/authoring',
    { title: 'Authoring guide', mimeType: 'text/markdown' },
    async (uri) => ({
      contents: [{ uri: uri.href, mimeType: 'text/markdown', text: authoringGuideText }],
    }),
  );

  server.registerResource(
    'example',
    new ResourceTemplate('fretline://examples/{name}', {
      list: async () => ({
        resources: Object.keys(EXAMPLES).map((name) => ({
          uri: `fretline://examples/${name}`,
          name: `example-${name}`,
          mimeType: 'application/json',
        })),
      }),
      complete: { name: (v) => Object.keys(EXAMPLES).filter((n) => n.startsWith(v)) },
    }),
    { title: 'Example song', mimeType: 'application/json' },
    async (uri, { name }) => {
      const ex = EXAMPLES[String(name)];
      if (!ex) throw new Error(`No example "${name}". Examples: ${Object.keys(EXAMPLES).join(', ')}.`);
      return json(uri, ex);
    },
  );

  server.registerResource('library', 'fretline://library', { title: 'Song library', mimeType: 'application/json' }, async (uri) =>
    json(uri, { songs: await lib.list() }),
  );

  server.registerResource(
    'song',
    new ResourceTemplate('fretline://song/{id}', {
      list: async () => ({
        resources: (await lib.list()).map((s) => ({ uri: `fretline://song/${s.id}`, name: s.title, mimeType: 'application/json' })),
      }),
    }),
    { title: 'Song', mimeType: 'application/json' },
    async (uri, { id }) => {
      const s = await lib.get(String(id));
      return json(uri, s.kind === 'json' ? s.song : s);
    },
  );
}
