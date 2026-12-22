import { defineConfig } from 'astro/config';
import { SITE_URL } from './src/site.config.ts';

// Static output for Cloudflare Pages: `bun run site:build` writes apps/site/dist/.
export default defineConfig({
  site: SITE_URL,
  output: 'static',
  trailingSlash: 'always',
  build: { format: 'directory' },
  devToolbar: { enabled: false },
  server: { port: 4321 },
});
