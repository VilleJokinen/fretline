<script lang="ts" module>
  /** Shown in About and README.md; licenses/notices.test.ts keeps them the same as licenses/notices.ts. */
  export const COPYRIGHT = 'Copyright © 2026 Ville Jokinen';
</script>

<script lang="ts">
  import { isTauri } from '@tauri-apps/api/core';
  import { EXPORT_PROMISE } from '../library/exportSong.ts';
  import { PRODUCT_NAME } from '../product.ts';

  // Settings → About: copyright, licence, and the third-party licences of this build
  // (public/licenses/notices.json, written by licenses/notices.ts during the Vite build).

  interface Component {
    name: string;
    version?: string;
    kind: 'npm' | 'crate' | 'asset' | 'model' | 'runtime';
    license: string;
    chosen: string;
    url?: string;
    source?: string;
    note?: string;
    texts: number[];
    notices: number[];
  }
  interface Notices {
    app: { name: string; version: string; copyright: string; license: string; source: string };
    components: Component[];
    texts: string[];
  }

  const BASE = import.meta.env.BASE_URL;
  const REPO = 'https://github.com/VilleJokinen/fretline';
  const KINDS: [Component['kind'], string][] = [
    ['asset', 'Fonts and sounds'],
    ['model', 'Models'],
    ['npm', 'JavaScript'],
    ['crate', 'Rust'],
    ['runtime', 'Runtime'],
  ];

  let notices = $state<Notices | null>(null);
  let error = $state<string | null>(null);
  let filter = $state('');
  let open = $state<string | null>(null);

  $effect(() => {
    fetch(`${BASE}licenses/notices.json`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((n: Notices) => (notices = n))
      .catch((e) => (error = `The licence list could not be loaded (${e instanceof Error ? e.message : e}).`));
  });

  const key = (c: Component) => `${c.kind}:${c.name}@${c.version ?? ''}`;
  const shown = $derived.by(() => {
    const q = filter.trim().toLowerCase();
    const list = notices?.components ?? [];
    return q ? list.filter((c) => `${c.name} ${c.license}`.toLowerCase().includes(q)) : list;
  });
  const groups = $derived(KINDS.map(([kind, name]) => ({ name, items: shown.filter((c) => c.kind === kind) })).filter((g) => g.items.length));
</script>

<h4>{PRODUCT_NAME}</h4>
<p class="lead">
  <span class="strong">{PRODUCT_NAME} {notices?.app.version ?? ''}</span><br />
  {COPYRIGHT}
</p>
<p class="sub">
  Free software under the GNU General Public License, version 3 or later. Source code:
  <a href={notices?.app.source ?? REPO} target="_blank" rel="noreferrer">{notices?.app.source ?? REPO}</a>
</p>
<p class="sub">
  Scores are drawn by <a href="https://alphatab.net" target="_blank" rel="noreferrer">alphaTab</a> and played with
  <a href="https://github.com/spessasus/spessasynth_lib" target="_blank" rel="noreferrer">SpessaSynth</a>.
</p>

<h4>Your songs are yours</h4>
<p class="sub">{EXPORT_PROMISE} Open a song’s ⋮ menu in the library and choose Export.</p>

<h4>Licences</h4>
<p class="sub">
  {PRODUCT_NAME} includes the open-source components below. Select one to read its licence.
  {#if isTauri()}
    The same texts are in THIRD_PARTY_NOTICES.txt in the folder {PRODUCT_NAME} is installed in.
  {:else}
    The same texts are in <a href="{BASE}licenses/THIRD_PARTY_NOTICES.txt" target="_blank" rel="noreferrer">THIRD_PARTY_NOTICES.txt</a>.
  {/if}
</p>
{#if error}
  <p class="warn">{error}</p>
{:else if !notices}
  <p class="sub">Loading…</p>
{:else}
  <input class="filter" type="search" placeholder="Filter {notices.components.length} components" aria-label="Filter licences" bind:value={filter} />
  {#each groups as g (g.name)}
    <h5>{g.name} ({g.items.length})</h5>
    <ul>
      {#each g.items as c (key(c))}
        {@const k = key(c)}
        <li>
          <button class="item" aria-expanded={open === k} onclick={() => (open = open === k ? null : k)}>
            <span class="name">{c.name}{#if c.version}<span class="ver">{c.version}</span>{/if}</span>
            <span class="lic">{c.chosen !== c.license ? `${c.license} (${c.chosen})` : c.license}</span>
          </button>
          {#if open === k}
            <div class="detail">
              {#if c.url}<a href={c.url} target="_blank" rel="noreferrer">{c.url}</a>{/if}
              {#if c.source}<p class="sub">Source code: {c.source}</p>{/if}
              {#if c.note}<p class="sub">{c.note}</p>{/if}
              {#each [...c.notices, ...c.texts] as i (i)}
                <pre>{notices.texts[i]}</pre>
              {/each}
            </div>
          {/if}
        </li>
      {/each}
    </ul>
  {:else}
    <p class="sub">No component matches “{filter}”.</p>
  {/each}
{/if}

<style>
  h4 {
    margin: 14px 0 0;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--text-dim);
  }
  h4:first-child {
    margin-top: 0;
  }
  h5 {
    margin: 10px 0 2px;
    font-size: 12px;
    font-weight: 600;
    color: var(--text-dim);
  }
  p {
    margin: 0;
  }
  .lead {
    font-size: 13px;
    line-height: 1.5;
  }
  .strong {
    font-weight: 600;
  }
  .sub {
    font-size: 12px;
    color: var(--text-dim);
  }
  .warn {
    font-size: 12px;
    color: var(--danger);
  }
  a {
    color: var(--accent);
    overflow-wrap: anywhere;
  }
  .filter {
    margin: 6px 0 2px;
    width: 100%;
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  li {
    border-bottom: 1px solid var(--border);
  }
  .item {
    display: flex;
    justify-content: space-between;
    gap: 12px;
    width: 100%;
    padding: 6px 2px;
    background: none;
    border: none;
    border-radius: 0;
    text-align: left;
    font-size: 13px;
    color: var(--text);
  }
  .item:hover {
    background: var(--surface2);
  }
  .name {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .ver {
    margin-left: 0.4em;
  }
  .ver,
  .lic {
    color: var(--text-dim);
    font-size: 12px;
  }
  .lic {
    flex: none;
    text-align: right;
  }
  .detail {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 4px 2px 10px;
    font-size: 12px;
  }
  pre {
    margin: 0;
    max-height: 260px;
    overflow: auto;
    padding: 8px 10px;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--bg);
    font-size: 11px;
    line-height: 1.45;
    white-space: pre-wrap;
  }
</style>
