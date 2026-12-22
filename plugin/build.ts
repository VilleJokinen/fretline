// Builds the Claude directory plugin (plugin/README.md) from plugin/template/ into a folder that can be
// pushed as its own public repository:
//
//   bun plugin/build.ts [--product plugin/product.json] [--out <dir>] [--allow-blockers]
//
// --product  names, URLs and licence (see product.example.json). Without it, product.json is used if it
//            exists, else product.example.json (placeholder values: fine for checking, not for submitting).
// --out      default plugin/dist/<slug>
//
// Fills the {{PLACEHOLDERS}}, bundles the MCP server as one readable (unminified) Node file, writes the
// tool and prompt lists into the README from the live server, adds the licence, third-party notices and
// icon, then checks what the directory's pre-submission checklist checks and we can check here. Exits 1
// when something would block a submission, unless --allow-blockers.

import { $ } from 'bun';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { writeNotices } from '../licenses/notices.ts';
import { PUBLIC_NAME } from '../product-name.ts';
import { SUPPORT_EMAIL } from '../support-address.ts';
import { connect, tempRoot } from '../packages/mcp-server/test/helpers.ts';

const HERE = import.meta.dir;
const ROOT = join(HERE, '..');
const KiB = 1024;

export interface Product {
  PRODUCT_NAME: string;
  PRODUCT_SLUG: string;
  PUBLISHER: string;
  WEBSITE: string;
  DOWNLOAD_URL: string;
  PLUGIN_REPO: string;
  SUPPORT_URL: string;
  PRIVACY_URL: string;
  LICENSE: string;
}

export interface Report {
  out: string;
  /** Would stop or fail a submission. */
  blockers: string[];
  /** Would hold the submission for a human reviewer. */
  held: string[];
  warnings: string[];
}

const PLACEHOLDER = JSON.parse(readFileSync(join(HERE, 'product.example.json'), 'utf8')) as Product;
const RESERVED = new Set(['claude', 'anthropic', 'official', 'plugin', 'mcp', 'test', 'claude-code']);

/** Directory naming rules for `name` (pre-submission checklist + plugins reference). */
export function slugProblems(slug: string): string[] {
  const p: string[] = [];
  if (!/^[a-z0-9]([a-z0-9-]{0,62}[a-z0-9])?$/.test(slug))
    p.push(`"${slug}": lowercase letters, digits and hyphens, 1–64, starting and ending with a letter or digit`);
  if (/^(claude|anthropic)-/.test(slug)) p.push(`"${slug}" starts with "claude-" or "anthropic-"`);
  if (RESERVED.has(slug)) p.push(`"${slug}" is a reserved name`);
  return p;
}

function fill(text: string, values: Record<string, string>): string {
  return text.replace(/\{\{([A-Z_]+)\}\}/g, (m, k: string) => values[k] ?? m);
}

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
}

const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();
const firstSentence = (s: string) => cell(/^.*?[.!?](\s|$)/.exec(s)?.[0] ?? s);

/** Tool and prompt tables from the server itself, plus the annotation check the directory requires. */
async function describeServer(): Promise<{ tools: string; prompts: string; problems: string[]; count: number }> {
  const { root, cleanup } = tempRoot();
  const s = await connect(root);
  try {
    const { tools } = await s.client.listTools();
    const { prompts } = await s.client.listPrompts();
    const problems: string[] = [];
    for (const t of tools) {
      const a = t.annotations ?? {};
      if (!t.title && !a.title) problems.push(`tool ${t.name} has no title`);
      if (a.readOnlyHint === undefined) problems.push(`tool ${t.name} has no readOnlyHint`);
      else if (!a.readOnlyHint && a.destructiveHint === undefined) problems.push(`write tool ${t.name} has no destructiveHint`);
      if (t.name.length > 64) problems.push(`tool name ${t.name} is over 64 characters`);
    }
    const kind = (t: (typeof tools)[number]) =>
      t.annotations?.readOnlyHint ? 'reads' : t.annotations?.destructiveHint ? 'changes or deletes' : 'writes';
    const toolRows = tools.map((t) => `| \`${t.name}\` | ${kind(t)} | ${firstSentence(t.description ?? '')} |`);
    const promptRows = prompts.map(
      (p) =>
        `| \`${p.name}\` | ${cell(p.title ?? p.name)} | ${(p.arguments ?? []).map((a) => `\`${a.name}\`${a.required ? '' : '?'}`).join(', ') || '–'} |`,
    );
    return {
      tools: ['| Tool | | What it does |', '|---|---|---|', ...toolRows].join('\n'),
      prompts: ['| Prompt | Title | Arguments |', '|---|---|---|', ...promptRows].join('\n'),
      problems,
      count: tools.length,
    };
  } finally {
    await s.close();
    cleanup();
  }
}

/** Start the bundle with the real `node`, as the plugin's .mcp.json does, and list its tools. */
async function smokeTest(bundle: string): Promise<string | undefined> {
  const node = Bun.which('node');
  if (!node) return 'node is not on PATH here, so the bundle was not started';
  const { root, cleanup } = tempRoot();
  const proc = Bun.spawn([node, bundle], { env: { ...process.env, FRETLINE_HOME: root }, stdin: 'pipe', stdout: 'pipe', stderr: 'pipe' });
  try {
    const init = { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'plugin-build', version: '0' } };
    proc.stdin.write(
      [
        { jsonrpc: '2.0', id: 1, method: 'initialize', params: init },
        { jsonrpc: '2.0', method: 'notifications/initialized' },
        { jsonrpc: '2.0', id: 2, method: 'tools/list' },
      ]
        .map((m) => JSON.stringify(m))
        .join('\n') + '\n',
    );
    await proc.stdin.flush();
    const timeout = setTimeout(() => proc.kill(), 20_000);
    let buf = '';
    for await (const chunk of proc.stdout) {
      buf += new TextDecoder().decode(chunk);
      const reply = buf
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l))
        .find((m) => m.id === 2);
      if (reply) {
        clearTimeout(timeout);
        return reply.result?.tools?.length ? undefined : 'the bundle answered tools/list with no tools';
      }
    }
    clearTimeout(timeout);
    return `the bundle did not answer: ${await new Response(proc.stderr).text()}`;
  } finally {
    proc.kill();
    cleanup();
  }
}

export async function buildPlugin(filled: Product, out?: string): Promise<Report> {
  // Once the app has its final name, an old product.json can't name another one.
  const product: Product = { ...filled, PRODUCT_NAME: PUBLIC_NAME ?? filled.PRODUCT_NAME };
  const report: Report = { out: out ?? join(HERE, 'dist', product.PRODUCT_SLUG), blockers: [], held: [], warnings: [] };
  const dest = report.out;
  const version = (JSON.parse(readFileSync(join(ROOT, 'packages/mcp-server/package.json'), 'utf8')) as { version: string }).version;

  report.blockers.push(...slugProblems(product.PRODUCT_SLUG));
  for (const k of Object.keys(PLACEHOLDER) as (keyof Product)[]) {
    if (!product[k]) report.blockers.push(`${k} is empty`);
    else if (k !== 'PUBLISHER' && k !== 'LICENSE' && product[k] === PLACEHOLDER[k])
      report.warnings.push(`${k} is still the placeholder "${product[k]}"`);
  }
  if (!SUPPORT_EMAIL) report.warnings.push('SUPPORT_EMAIL is still the placeholder: set it in support-address.ts');
  for (const k of ['WEBSITE', 'DOWNLOAD_URL', 'SUPPORT_URL', 'PRIVACY_URL'] as const)
    if (!product[k].startsWith('https://')) report.blockers.push(`${k} must be an https:// URL`);
  if (/\bclaude\b/i.test(product.PRODUCT_SLUG)) report.warnings.push('the plugin name contains "claude"');

  rmSync(dest, { recursive: true, force: true });
  mkdirSync(dest, { recursive: true });

  const server = await describeServer();
  report.blockers.push(...server.problems);
  const isGpl = product.LICENSE.startsWith('GPL-3.0');
  const values: Record<string, string> = {
    ...product,
    // After ...product, so an old product.json can't name a different address than the app and the site.
    SUPPORT_EMAIL: SUPPORT_EMAIL ?? '(support address not set yet)',
    VERSION: version,
    PLUGIN_REPO_URL: `https://github.com/${product.PLUGIN_REPO}`,
    TOOLS: server.tools,
    PROMPTS: server.prompts,
    LICENSE_TEXT:
      `${product.LICENSE}, see [LICENSE](LICENSE). Copyright © ${new Date().getFullYear()} ${product.PUBLISHER}. ` +
      'The server in `server/index.mjs` bundles third-party packages under their own licences, listed with their full texts in ' +
      '[THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt).',
  };

  for (const f of walk(join(HERE, 'template'))) {
    const to = join(dest, relative(join(HERE, 'template'), f));
    mkdirSync(join(to, '..'), { recursive: true });
    writeFileSync(to, fill(readFileSync(f, 'utf8'), values));
  }

  // The server: one readable file. Minified code is held for a reviewer, so it is not minified.
  const build = await Bun.build({
    entrypoints: [join(ROOT, 'packages/mcp-server/src/index.ts')],
    target: 'node',
    outdir: join(dest, 'server'),
    naming: 'index.mjs',
  });
  if (!build.success) throw new AggregateError(build.logs, 'bundling the server failed');
  const smoke = await smokeTest(join(dest, 'server/index.mjs'));
  if (smoke) (smoke.startsWith('node is not') ? report.warnings : report.blockers).push(smoke);

  cpSync(join(ROOT, 'apps/desktop/src-tauri/icons/128x128@2x.png'), join(dest, 'icon.png'));
  if (isGpl) cpSync(join(ROOT, 'LICENSE'), join(dest, 'LICENSE'));
  else report.blockers.push(`no LICENSE text for ${product.LICENSE}: add it to ${dest}/LICENSE before submitting`);
  const notices = join(dest, '.notices');
  writeNotices('mcp', notices);
  cpSync(join(notices, 'THIRD_PARTY_NOTICES.txt'), join(dest, 'THIRD_PARTY_NOTICES.txt'));
  rmSync(notices, { recursive: true, force: true });

  // What the checklist checks on files.
  const files = walk(dest);
  if (files.length > 512) report.held.push(`${files.length} files (more than 512)`);
  for (const f of files) {
    const rel = relative(dest, f);
    const size = statSync(f).size;
    const text = readFileSync(f, 'utf8');
    if (/\{\{[A-Z_]+\}\}/.test(text)) report.blockers.push(`${rel} still has a {{PLACEHOLDER}}`);
    if (size > 5 * 1024 * KiB) report.blockers.push(`${rel} is over 5 MiB`);
    else if (size > 256 * KiB && !/\.(png|jpe?g|gif|webp|svg|woff2?|ttf|otf)$/.test(rel))
      report.held.push(`${rel} is ${Math.round(size / KiB)} KiB (files other than images and fonts over 256 KiB are held for a reviewer)`);
    if (/(^|\/)(\.DS_Store|Thumbs\.db|desktop\.ini|__MACOSX)/.test(rel)) report.blockers.push(`${rel} must not be committed`);
  }
  const readme = readFileSync(join(dest, 'README.md'), 'utf8').replace(/```[\s\S]*?```/g, '');
  if (readme.split(/\s+/).filter(Boolean).length < 40) report.blockers.push('README.md has fewer than 40 words outside code blocks');

  // The CLI's own validator with the directory profile, where Claude Code is installed.
  if (Bun.which('claude')) {
    const v = await $`claude plugin validate --profile directory ${dest}`.nothrow().quiet();
    const text = `${v.stdout}${v.stderr}`.trim();
    if (v.exitCode !== 0) report.blockers.push(`claude plugin validate --profile directory:\n${text}`);
    else if (/warning/i.test(text)) report.warnings.push(`claude plugin validate:\n${text}`);
  } else report.warnings.push('claude is not on PATH: run `claude plugin validate --profile directory` on the output yourself');

  return report;
}

if (import.meta.main) {
  const arg = (name: string) => {
    const i = process.argv.indexOf(name);
    return i > 0 ? process.argv[i + 1] : undefined;
  };
  const productFile =
    arg('--product') ?? (existsSync(join(HERE, 'product.json')) ? join(HERE, 'product.json') : join(HERE, 'product.example.json'));
  const product = { ...PLACEHOLDER, ...(JSON.parse(readFileSync(productFile, 'utf8')) as Partial<Product>) };
  const r = await buildPlugin(product, arg('--out'));
  const list = (title: string, xs: string[]) => xs.length && console.log(`\n${title}:\n${xs.map((x) => `- ${x}`).join('\n')}`);
  console.log(`Plugin written to ${r.out} (product from ${relative(ROOT, productFile)})`);
  list('Blocks a submission', r.blockers);
  list('Held for a reviewer', r.held);
  list('Warnings', r.warnings);
  if (r.blockers.length && !process.argv.includes('--allow-blockers')) process.exit(1);
}
