<!-- Home before there is a song of one's own or a band: under the demo song shown large, three ways to begin and the other demos. -->
<script lang="ts">
  import type { App } from '../../app.svelte.ts';
  import Button from '../../ui/Button.svelte';
  import FileArrowUp from '../../ui/icons/FileArrowUp.svelte';
  import PencilLine from '../../ui/icons/PencilLine.svelte';
  import UsersThree from '../../ui/icons/UsersThree.svelte';
  import SongList from './SongList.svelte';

  let { app }: { app: App } = $props();

  const demos = $derived(app.homeSongs('recent'));
  const shown = $derived(app.settings.library.showExamples);
  /** What each of them is good for. */
  const FOR: Record<string, string> = {
    'builtin:claude-m0-three-section-song': 'For arpeggios and power chords',
    'builtin:claude-m0-backing-track': 'For improvising in A minor',
    'builtin:claude-m0-riff': 'For galloping palm mutes',
    'builtin:claude-m0-seven-eight': 'For odd meters',
    'builtin:claude-m0-speed-exercise': 'For speed and picking',
    'builtin:riff-drop-c-sharp': 'For chugging in drop C♯',
  };
  const writes = $derived(app.settings.display.tabEditor && !app.smallScreen);
</script>

<div class="ways">
  <button onclick={() => app.pickFile()}>
    <FileArrowUp size={27} />
    <strong>Bring your own tab</strong>
    <span>Guitar Pro, MusicXML or alphaTex.{app.smallScreen ? '' : ' Or drop the file anywhere.'}</span>
  </button>
  {#if writes}
    <button onclick={() => app.run('newSong')}>
      <PencilLine size={27} />
      <strong>Write a new song</strong>
      <span>Start from an empty tab for guitar or bass. Add drums or keys to it any time.</span>
    </button>
  {/if}
  <button onclick={() => (app.shared.joinOpen = true)}>
    <UsersThree size={27} />
    <strong>Join your band</strong>
    <span>Open the invite link a bandmate sent you. Joining is free.</span>
  </button>
</div>
<section aria-labelledby="demo-songs">
  <div class="head">
    <h2 id="demo-songs">Demo songs</h2>
    <Button kind="plain" size="small" aria-label="{shown ? 'Hide' : 'Show'} the demo songs" onclick={() => app.updateSettings((s) => (s.library.showExamples = !shown))}
      >{shown ? 'Hide' : 'Show'}</Button
    >
  </div>
  {#if shown}<SongList {app} entries={demos} label="Demo songs" about={(e) => FOR[e.id] ?? 'Demo'} />{/if}
</section>

<style>
  .ways {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr));
    gap: 12px;
    margin-top: 24px;
  }
  .ways button {
    display: grid;
    grid-template-columns: 34px minmax(0, 1fr);
    align-content: start;
    gap: 3px 12px;
    padding: 17px;
    border-radius: 14px;
    text-align: left;
  }
  .ways :global(.icon) {
    grid-row: 1 / 3;
  }
  .ways strong {
    font-size: 16px;
    font-weight: 700;
  }
  .ways span {
    color: var(--dim);
    font-size: 13.5px;
    font-weight: 500;
    line-height: 1.35;
  }
  section {
    margin-top: 26px;
  }
  .head {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-bottom: 8px;
  }
  h2 {
    flex: 1;
    margin: 0;
    font-size: 17px;
    font-weight: 700;
    line-height: 32px;
  }
</style>
