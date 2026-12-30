<!-- Settings → About and updates → Licences: the third-party licences of this build (public/licenses/notices.json, written by
     licenses/notices.ts during the Vite build). -->
<script lang="ts">
  import { isTauri } from '@tauri-apps/api/core';
  import { PRODUCT_NAME } from '../../product.ts';

  import { getLevel } from './view.svelte.ts';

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

  const tag = `h${getLevel() + 1}`;
  const key = (c: Component) => `${c.kind}:${c.name}@${c.version ?? ''}`;
  const shown = $derived.by(() => {
    const q = filter.trim().toLowerCase();
    const list = notices?.components ?? [];
    return q ? list.filter((c) => `${c.name} ${c.license}`.toLowerCase().includes(q)) : list;
  });
  const groups = $derived(KINDS.map(([kind, name]) => ({ name, items: shown.filter((c) => c.kind === kind) })).filter((g) => g.items.length));
</script>

<p>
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
  <p>Loading</p>
{:else}
  <input class="filter" type="search" placeholder="Filter {notices.components.length} components" aria-label="Filter licences" bind:value={filter} />
  {#each groups as g (g.name)}
    <svelte:element this={tag} class="kind">{g.name} ({g.items.length})</svelte:element>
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
              {#if c.source}<p>Source code: {c.source}</p>{/if}
              {#if c.note}<p>{c.note}</p>{/if}
              {#each [...c.notices, ...c.texts] as i (i)}
                <pre>{notices.texts[i]}</pre>
              {/each}
            </div>
          {/if}
        </li>
      {/each}
    </ul>
  {:else}
    <p>No component matches “{filter}”.</p>
  {/each}
{/if}

<style>
  .kind {
    margin: 22px 0 2px;
    font-size: 14px;
    font-weight: 700;
  }
  a {
    color: var(--ink);
    overflow-wrap: anywhere;
  }
  .filter {
    width: 100%;
    height: 36px;
    padding: 0 11px;
  }
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    border-bottom: 1px solid var(--line);
  }
  .item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    width: 100%;
    height: auto;
    min-height: 40px;
    padding: 6px 8px;
    background: none;
    text-align: left;
  }
  .item:hover {
    background: var(--key);
  }
  .name {
    min-width: 0;
    font-weight: 400;
    overflow-wrap: anywhere;
  }
  .ver {
    margin-left: 0.4em;
  }
  .ver,
  .lic {
    color: var(--dim);
    font-size: 12.5px;
    font-weight: 400;
  }
  .lic {
    max-width: 50%;
    text-align: right;
  }
  .detail {
    padding: 4px 8px 12px;
    font-size: 13.5px;
  }
  pre {
    max-height: 260px;
    margin: 6px 0 0;
    padding: 9px 12px;
    overflow: auto;
    border-radius: 9px;
    background: var(--key);
    font-family: var(--mono);
    font-size: 12.5px;
    line-height: 1.45;
    white-space: pre-wrap;
  }
</style>
