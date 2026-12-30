<!--
  Settings → Recording: a click on every beat, and a square that is drawn when the click should be heard. The slider moves
  the picture until the two are together (`audio.latencyOffsetMs`).
-->
<script lang="ts">
  import { onDestroy } from 'svelte';
  import type { App } from '../../app.svelte.ts';
  import { LATENCY_RANGE } from '../../settings/settings.ts';
  import Button from '../../ui/Button.svelte';
  import Slider from '../../ui/Slider.svelte';
  import { signed } from '../tracks/number.ts';

  let { app }: { app: App } = $props();

  let clicking = $state(false);
  let flash: HTMLDivElement;
  let ctx: AudioContext | null = null;
  let raf = 0;
  let timer = 0;
  const BEAT = 0.5; // 120 BPM

  function start() {
    ctx = new AudioContext();
    const start = ctx.currentTime + 0.2;
    let next = 0;
    const schedule = () => {
      if (!ctx) return;
      while (start + next * BEAT < ctx.currentTime + 0.3) {
        const t = start + next * BEAT;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.frequency.value = next % 4 === 0 ? 1500 : 1000;
        gain.gain.setValueAtTime(0.5, t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
        osc.connect(gain).connect(ctx.destination);
        osc.start(t);
        osc.stop(t + 0.06);
        next++;
      }
    };
    timer = window.setInterval(schedule, 50);
    schedule();
    const draw = () => {
      raf = requestAnimationFrame(draw);
      if (!ctx || !flash) return;
      const latency = (ctx.outputLatency || 0) + (ctx.baseLatency || 0) + app.settings.audio.latencyOffsetMs / 1000;
      const shown = ctx.currentTime - latency - start;
      const phase = shown < 0 ? 1 : (shown % BEAT) / BEAT;
      flash.style.opacity = phase < 0.12 ? '1' : '0.08';
    };
    draw();
    clicking = true;
  }
  function stop() {
    clearInterval(timer);
    cancelAnimationFrame(raf);
    void ctx?.close();
    ctx = null;
    clicking = false;
  }
  onDestroy(stop);
</script>

<p>
  Start the click, then move the slider until the square lights up on each click. Your audio device reports {app.autoLatencyMs} ms, which is
  already taken into account.
</p>
<div class="calibrate">
  <div class="flash" bind:this={flash}></div>
  <div class="slide">
    <Slider
      label="Extra latency offset"
      value={app.settings.audio.latencyOffsetMs}
      min={LATENCY_RANGE[0]}
      max={LATENCY_RANGE[1]}
      normal={0}
      mid
      text={(v) => `${signed(v)} ms`}
      onchange={(v) => app.updateSettings((s) => (s.audio.latencyOffsetMs = v))}
    />
  </div>
  <Button kind={clicking ? 'quiet' : 'main'} onclick={() => (clicking ? stop() : start())}>{clicking ? 'Stop click' : 'Start click'}</Button>
</div>

<style>
  .calibrate {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 16px;
    margin-top: 16px;
  }
  .flash {
    flex: none;
    width: 52px;
    height: 52px;
    border-radius: 9px;
    background: var(--ink);
    opacity: 0.08;
  }
  .slide {
    flex: 1 1 200px;
  }
</style>
