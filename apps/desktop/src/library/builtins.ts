/** The example songs bundled with the app (packages/fixtures/valid), as raw JSON text by path. */
export const BUILTIN_FILES = import.meta.glob('../../../../packages/fixtures/valid/*.json', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;
