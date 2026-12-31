<!-- A person: their colour, always with their initial. -->
<script lang="ts">
  let {
    name,
    color,
    size = 28,
    said = false,
  }: {
    name: string;
    color: string;
    size?: number;
    /** The name is written beside it: don't read it out twice. */
    said?: boolean;
  } = $props();
</script>

<span
  class="avatar"
  style:width="{size}px"
  style:height="{size}px"
  style:background={color}
  title={said ? undefined : name}
  role={said ? undefined : 'img'}
  aria-label={said ? undefined : name}
  aria-hidden={said ? 'true' : undefined}>{([...name.trim()][0] ?? '?').toUpperCase()}</span
>

<style>
  .avatar {
    display: inline-grid;
    flex: none;
    place-items: center;
    border-radius: 50%;
    color: var(--on-paint);
    font-size: 12.5px;
    font-weight: 700;
    line-height: 1;
  }
</style>
