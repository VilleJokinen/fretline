<!-- The band popover of BandButton: who is here, what changed lately, and Invite, Notes and History. -->
<script lang="ts">
  import type { App } from '../app.svelte.ts';
  import { ago } from '../shared/activity.ts';

  let { app }: { app: App } = $props();
  const sh = $derived(app.shared);
  let now = $state(Date.now());

  const online = $derived(sh.members.filter((m) => sh.online.includes(m.id)));
  const away = $derived(sh.members.filter((m) => !sh.online.includes(m.id)));

  // The edit sessions now and every 15 s, and "5 min ago" kept fresh.
  $effect(() => {
    void sh.loadActivity();
    const t = setInterval(() => {
      now = Date.now();
      void sh.loadActivity();
    }, 15_000);
    now = Date.now();
    return () => clearInterval(t);
  });

  function goTo(bar: number) {
    app.goToWrittenBar(bar);
    sh.bandOpen = false;
  }
  const doing = (id: string) => {
    const where = sh.whereIs(id);
    return where ? `editing ${where}` : 'here';
  };
</script>

<div
  class="pop"
  data-layer
  role="dialog"
  aria-label="Band"
  tabindex="-1"
  onkeydown={(e) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      sh.bandOpen = false;
    }
  }}
>
  <h3>Here now</h3>
  <ul class="people" aria-label="Here now">
    {#each online as m (m.id)}
      <li>
        <span class="dot" style:background={m.color}></span>
        <span class="name">{m.id === sh.myId ? 'You' : m.name || 'Bandmate'}</span>
        <span class="dim">{m.id === sh.myId ? (app.editing ? 'editing' : 'here') : doing(m.id)}</span>
      </li>
    {/each}
    {#each away as m (m.id)}
      <li class="off">
        <span class="dot" style:background={m.color}></span>
        <span class="name">{m.name || 'Bandmate'}</span>
        <span class="dim">away</span>
      </li>
    {/each}
  </ul>
  {#if sh.members.length <= 1}
    <p class="hint">Nobody else has joined yet. Send your bandmates an invite link.</p>
  {/if}

  <h3>Recent</h3>
  {#if sh.activity.length}
    <ul class="feed" aria-label="Recent activity">
      {#each sh.activity.slice(0, 12) as a (a.key)}
        <li>
          <span class="dot" style:background={a.who.color}></span>
          <span class="line">
            <span><strong>{a.who.name}</strong> {a.what}</span>
            {#if a.quote}<span class="quote">“{a.quote}”</span>{/if}
            <span class="dim">
              {ago(a.at, now)}
              {#if a.bar !== undefined}· <button class="link" onclick={() => goTo(a.bar!)}>Go to bar {a.bar + 1}</button>{/if}
            </span>
          </span>
        </li>
      {/each}
    </ul>
  {:else}
    <p class="hint">Edits, takes and notes from the band show up here.</p>
  {/if}

  <div class="foot">
    {#if sh.conn?.you?.role !== 'viewer'}
      <button onclick={() => ((sh.bandOpen = false), void sh.invite(sh.conn!.shared.id))}>Invite…</button>
    {/if}
    <button onclick={() => ((sh.bandOpen = false), sh.showNotes())}>Notes{sh.openNotes.length ? ` (${sh.openNotes.length})` : ''}</button>
    <button onclick={() => ((sh.bandOpen = false), void app.openHistory())}>History</button>
  </div>
</div>

<style>
  .pop {
    position: absolute;
    top: calc(100% + 6px);
    left: 0;
    z-index: 30;
    width: 340px;
    max-height: min(70vh, 560px);
    overflow-y: auto;
    padding: 12px 14px;
    border: 1px solid var(--border);
    border-radius: 10px;
    background: var(--surface);
    color: var(--text);
    box-shadow: 0 8px 24px rgb(0 0 0 / 0.35);
    font-size: 13px;
  }
  h3 {
    margin: 4px 0 6px;
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--text-dim);
  }
  h3 + ul,
  h3 + p {
    margin-bottom: 12px;
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  li {
    display: flex;
    align-items: baseline;
    gap: 8px;
    padding: 3px 0;
  }
  .people li.off {
    opacity: 0.5;
  }
  .dot {
    width: 9px;
    height: 9px;
    flex: none;
    border-radius: 50%;
    transform: translateY(1px);
  }
  .name {
    font-weight: 600;
  }
  .dim {
    color: var(--text-dim);
    font-size: 12px;
  }
  .line {
    display: grid;
    gap: 1px;
    min-width: 0;
  }
  .quote {
    color: var(--text-dim);
    font-style: italic;
    overflow-wrap: anywhere;
  }
  .hint {
    margin: 0;
    color: var(--text-dim);
  }
  .link {
    background: none;
    border: 0;
    padding: 0;
    color: var(--accent);
    font-size: 12px;
    cursor: pointer;
  }
  .foot {
    display: flex;
    gap: 6px;
    margin-top: 6px;
    padding-top: 10px;
    border-top: 1px solid var(--border);
  }
</style>
