<!-- The daily goal: how much of it is done today, and for how many days in a row. -->
<script lang="ts">
  import type { DailyGoal } from '@fretline/song-core';

  let { goal }: { goal: DailyGoal } = $props();
</script>

<section aria-labelledby="goal-name">
  <h2 id="goal-name">Today</h2>
  <p title="Daily goal: {goal.goalMinutes} min (Settings → Practice)">
    {goal.todayMinutes} of {goal.goalMinutes} min today{goal.streak > 1 ? `, ${goal.streak} days in a row` : ''}
  </p>
  <div class="meter"><div style:width="{Math.min(100, (goal.todayMinutes / goal.goalMinutes) * 100)}%"></div></div>
</section>

<style>
  h2 {
    margin: 0 0 8px;
    font-size: 17px;
    font-weight: 700;
    line-height: 32px;
  }
  p {
    margin: 0 0 10px;
    color: var(--dim);
    font-size: 13px;
    font-variant-numeric: tabular-nums;
  }
  .meter {
    height: 6px;
    border-radius: 3px;
    background: var(--key2);
    overflow: hidden;
  }
  .meter > div {
    height: 100%;
    background: var(--ink);
  }
</style>
