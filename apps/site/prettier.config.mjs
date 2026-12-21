// Same options as the root .prettierrc, plus the Astro plugin. The plugin is resolved from this
// folder, so `prettier --check .` at the repository root finds it.
import { fileURLToPath } from 'node:url';

export default {
  printWidth: 140,
  singleQuote: true,
  trailingComma: 'all',
  endOfLine: 'auto',
  plugins: [fileURLToPath(import.meta.resolve('prettier-plugin-astro'))],
  overrides: [{ files: '*.astro', options: { parser: 'astro' } }],
};
