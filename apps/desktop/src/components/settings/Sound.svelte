<!-- Settings → Sound: where the instruments come from, and how loud what is. -->
<script lang="ts">
  import type { App } from '../../app.svelte.ts';
  import { BUILTIN_SOUNDFONT, PACK, soundFontLabel } from '../../player/soundfonts.ts';
  import type { Settings } from '../../settings/settings.ts';
  import Button from '../../ui/Button.svelte';
  import Slider from '../../ui/Slider.svelte';
  import Group from './Group.svelte';
  import Row from './Row.svelte';

  let { app }: { app: App } = $props();
  const audio = $derived(app.settings.audio);
  const set = (to: Partial<Settings['audio']>) => app.updateSettings((s) => void Object.assign(s.audio, to));
  const percent = (v: number) => `${Math.round(v * 100)} %`;

  let file: HTMLInputElement;
  const hasPack = $derived(app.soundFontFiles.some((f) => f.name === PACK.file));
  const mb = (bytes: number) => (bytes / 1048576).toFixed(bytes < 10485760 ? 1 : 0);
</script>

{#snippet font(name: string, size: string)}
  <label>
    <input type="radio" name="soundfont" checked={audio.soundFont === name} onchange={() => void app.setSoundFont(name)} />
    <span>{soundFontLabel(name)}<small>{size} MB</small></span>
  </label>
{/snippet}

<Group title="Instruments">
  <div class="fonts" role="radiogroup" aria-label="Sounds">
    <div class="font">{@render font(BUILTIN_SOUNDFONT, '1.3')}</div>
    {#each app.soundFontFiles as f (f.name)}
      <div class="font">
        {@render font(f.name, mb(f.size))}
        <Button kind="danger" onclick={() => void app.removeSoundFont(f.name)} aria-label={`Remove ${soundFontLabel(f.name)}`}>Remove</Button>
      </div>
    {/each}
    {#if app.soundFonts.downloadPack && !hasPack}
      <div class="font">
        <span class="words">Better sounds<small>GeneralUser GS by S. Christian Collins</small></span>
        <Button busy={app.packProgress !== null} busyWord={`Downloading ${Math.round((app.packProgress ?? 0) * 100)} %`} onclick={() => void app.downloadSoundPack()}
          >Download better sounds ({PACK.sizeMb} MB)</Button
        >
      </div>
    {/if}
  </div>
  <Row title="Sounds of your own" sub="Any General MIDI file that ends in .sf2 or .sf3. Every track then plays with it.">
    <Button onclick={() => file.click()}>Add a SoundFont</Button>
    <input
      type="file"
      accept=".sf2,.sf3"
      hidden
      bind:this={file}
      onchange={(e) => {
        const f = e.currentTarget.files?.[0];
        e.currentTarget.value = '';
        if (f) void app.addSoundFont(f);
      }}
    />
  </Row>
</Group>
<Group title="Volume">
  <Row title="Master volume" wide>
    <Slider label="Master volume" value={audio.masterVolume} max={1} step={0.05} normal={0.9} text={percent} onchange={(masterVolume) => set({ masterVolume })} />
  </Row>
  <Row title="Click volume" wide>
    <Slider label="Click volume" value={audio.metronomeVolume} min={0.1} max={2} step={0.1} normal={1} text={percent} onchange={(metronomeVolume) => set({ metronomeVolume })} />
  </Row>
  <Row title="Reverb" sub="For songs that have none of their own. The Mix panel sets a song’s." wide>
    <Slider label="Reverb" value={audio.reverb} max={1} step={0.05} normal={0} text={(v) => (v === 0 ? 'off' : percent(v))} onchange={(reverb) => set({ reverb })} />
  </Row>
</Group>
<Group title="Tone">
  <Row
    title="Even out loud and quiet"
    sub="A gentle compressor on the whole mix, so that loud chords don’t drown quiet notes"
    checked={audio.compressor}
    onchange={(compressor) => set({ compressor })}
  />
  <Row
    title="Muted guitar sound"
    sub="For palm-muted and dead notes, instead of a shortened open note. From the next song you open."
    checked={audio.mutedGuitar}
    onchange={(mutedGuitar) => set({ mutedGuitar })}
  />
</Group>

<style>
  .font {
    display: flex;
    align-items: center;
    gap: 16px;
    min-height: 52px;
    padding: 4px 0;
    border-bottom: 1px solid var(--line);
  }
  label,
  .words {
    flex: 1;
    min-width: 0;
  }
  label {
    display: flex;
    align-items: center;
    gap: 11px;
    min-height: 44px;
    cursor: pointer;
  }
  label input {
    margin: 0;
  }
  small {
    display: block;
    color: var(--dim);
    font-size: 13.5px;
  }
  label small {
    display: inline;
    margin-left: 8px;
  }
  @media (max-width: 699px) {
    .font {
      flex-wrap: wrap;
      gap: 4px 12px;
      padding: 6px 0;
    }
    .words {
      flex-basis: 200px;
    }
  }
</style>
