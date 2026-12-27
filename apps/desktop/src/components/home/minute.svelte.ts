/** The time, new every half minute while a component that shows "5 minutes ago" is there. */
export function everyMinute(): { readonly now: number } {
  let now = $state(Date.now());
  $effect(() => {
    const t = setInterval(() => (now = Date.now()), 30_000);
    return () => clearInterval(t);
  });
  return {
    get now() {
      return now;
    },
  };
}
