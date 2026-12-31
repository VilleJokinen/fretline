<!-- The handle at the top of a sheet: it is dragged, and a tap or Enter on it closes the sheet. A part of Sheet and Window. -->
<script lang="ts">
  let { onclose }: { onclose: () => void } = $props();
</script>

<button type="button" class="grab" aria-label="Close" data-grab data-moves onclick={onclose}></button>

<style>
  /* 44 high for a finger: it reaches 16 px above the sheet, where a tap closes it too. */
  .grab {
    position: absolute;
    top: -16px;
    left: 50%;
    z-index: 1;
    width: 120px;
    height: 44px;
    padding: 0;
    translate: -50%;
    border-radius: 12px;
    background: none;
    touch-action: none;
  }
  .grab:hover:not(:disabled) {
    background: none;
  }
  .grab::after {
    content: '';
    position: absolute;
    top: 25px;
    left: calc(50% - 19px);
    width: 38px;
    height: 4px;
    border-radius: 2px;
    background: var(--key2);
  }
  /* Its ring goes around the bar, as the sheet's content cuts off the button's. */
  .grab:focus-visible {
    outline: none;
  }
  .grab:focus-visible::after {
    outline: 2.5px solid var(--ink);
    outline-offset: 3px;
  }
</style>
