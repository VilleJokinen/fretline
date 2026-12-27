<!--
  This week's practice, Monday to Sunday with today in ink, and the daily goal: how much of it is done today and for how
  many days in a row, or the way to set one.
-->
<script lang="ts">
  import type { App } from '../../app.svelte.ts';
  import { menuButton } from '../../menus/contextMenu.svelte.ts';
  import type { MenuItem } from '../../menus/menu.ts';
  import { hoursAndMinutes, thisWeek } from '../../practice/week.ts';

  let { app }: { app: App } = $props();

  const days = $derived(thisWeek(app.week ?? []));
  const total = $derived(days.reduce((n, d) => n + (d.minutes ?? 0), 0));
  /** The longest day fills the height; a week of a few minutes stays low. */
  const top = $derived(Math.max(20, ...days.map((d) => d.minutes ?? 0)));
  const said = $derived(
    `${total ? hoursAndMinutes(total) : 'No practice yet'} this week. ${days
      .filter((d) => d.minutes)
      .map((d) => `${d.today ? 'Today' : d.name} ${hoursAndMinutes(d.minutes!)}`)
      .join(', ')}`,
  );
  const goal = $derived(app.daily);

  const GOALS = [10, 15, 20, 30, 45, 60];
  const goals = (): MenuItem[] => {
    const now = app.settings.practice.dailyMinutes;
    return [
      ...GOALS.map((m): MenuItem => ({ kind: 'check', label: `${m} minutes a day`, checked: m === now, run: () => app.setDailyMinutes(m) })),
      {
        kind: 'action',
        label: 'Another number',
        run: () => {
          app.settingsPage = 'practice';
          app.settingsOpen = true;
        },
      },
      ...(now ? ([{ kind: 'separator' }, { kind: 'action', label: 'No daily goal', run: () => app.setDailyMinutes(0) }] as MenuItem[]) : []),
    ];
  };
</script>

<section aria-labelledby="week-name">
  <div class="head">
    <h2 id="week-name">This week</h2>
    <!-- Empty until it is known. -->
    <span class="total">{app.week ? hoursAndMinutes(total) : ''}</span>
  </div>
  <div role="img" aria-label={app.week ? said : 'This week'}>
    <div class="week-bars">
      {#each days as d (d.name)}
        <span class:today={d.today} style:height={d.minutes ? `max(6px, ${(d.minutes / top) * 100}%)` : '4px'} title={d.minutes === null ? undefined : `${d.name}: ${hoursAndMinutes(d.minutes)}`}
        ></span>
      {/each}
    </div>
    <div class="names">
      {#each days as d (d.name)}<span class:today={d.today}>{d.name[0]}</span>{/each}
    </div>
  </div>
  <button class="ghost" title={goal ? `Daily goal: ${goal.goalMinutes} minutes` : undefined} {@attach menuButton(app.contextMenu, 'Daily goal', goals)}>
    {#if goal}
      {goal.todayMinutes} of {goal.goalMinutes} min today{goal.streak > 1 ? `, ${goal.streak} days in a row` : ''}
    {:else}
      Set a daily goal
    {/if}
  </button>
</section>

<style>
  .head {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  h2 {
    flex: 1;
    margin: 0;
    font-size: 17px;
    font-weight: 700;
    line-height: 32px;
  }
  .total,
  .names {
    color: var(--dim);
  }
  .week-bars {
    display: flex;
    align-items: flex-end;
    gap: 7px;
    height: 62px;
    margin: 8px 0 6px;
  }
  .week-bars span {
    flex: 1;
    border-radius: 5px 5px 3px 3px;
    background: var(--key2);
  }
  .week-bars .today {
    background: var(--ink);
  }
  .names {
    display: flex;
    gap: 7px;
    font-size: 12.5px;
    line-height: 1.35;
  }
  .names span {
    flex: 1;
    text-align: center;
  }
  .names .today {
    color: var(--ink);
  }
  /* A line of text, and a button for who wants to change it. */
  button {
    margin: 7px -8px 0;
    padding: 4px 8px;
    border-radius: 8px;
    font-size: 13px;
    text-align: left;
  }
</style>
