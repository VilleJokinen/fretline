// On a phone, Back closes the top window, menu or sheet instead of leaving the page.
//
// A layer is an open <dialog>, or an element marked `data-layer`. While layers are open there is one
// history entry for each, on the same address, so a link's #hash stays. Closing a layer any other
// way takes its entry back out. A browser that closes a dialog on Back by itself (Chrome on Android)
// does the same: the dialog is gone, so its entry goes too.
//
// The way from a page or a song to the one before it (`data-layer="page"`) is a layer as well. It is always under the
// others, also when it comes on the screen after them: a slow network, or a phone that was turned.

const LAYER = 'dialog[open], [data-layer]';

/** Close a layer the way its own controls do: a dialog's cancel, the scrim's click, or Escape. */
function close(el: HTMLElement) {
  if (el instanceof HTMLDialogElement) {
    if (el.requestClose) el.requestClose();
    else if (el.dispatchEvent(new Event('cancel', { cancelable: true }))) el.close();
  } else if (/click|page/.test(el.dataset.layer!)) el.click();
  else el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
}

const entryLayer = (): number | undefined => (history.state as { layer?: number } | null)?.layer;

export function backCloses(): () => void {
  /** Open layers, the newest last. */
  let layers: HTMLElement[] = [];
  /** History entries that are ours, above the page's own. */
  let pushed = 0;
  /** Set while our own `history.go` has not arrived yet. */
  let going = false;
  let queued = false;

  function look() {
    const now = [...document.querySelectorAll<HTMLElement>(LAYER)];
    const way = (e: HTMLElement) => e.dataset.layer === 'page';
    // Those that were there keep their order.
    const all = new Set([...now.filter(way), ...layers, ...now]);
    layers = [...all].filter((e) => now.includes(e));
  }
  function sync() {
    queued = false;
    look();
    if (going) return;
    if (layers.length > pushed) {
      // Mark the page's own entry, to tell going back to it from following a link to a #hash.
      if (!pushed) history.replaceState({ layer: 0 }, '');
      while (pushed < layers.length) history.pushState({ layer: ++pushed }, '');
    } else if (layers.length < pushed) {
      going = true;
      history.go(layers.length - pushed);
      pushed = layers.length;
    }
  }
  // After the current work, so a window that opens as another closes is one change.
  function queue() {
    if (queued) return;
    queued = true;
    setTimeout(sync);
  }

  function onPop() {
    const at = entryLayer();
    if (going) {
      going = false;
      // Further than we went: Back was pressed meanwhile.
      if (at === undefined || at >= pushed) return queue();
    }
    if (at === undefined) return; // a link to a #hash, not Back
    if (at >= pushed) {
      // An entry left over from before a reload, or Forward: nothing of ours is there.
      if (!pushed && !layers.length && at > 0) history.back();
      return;
    }
    pushed = at;
    // What came or went just now counts already.
    look();
    const top = layers.at(-1);
    if (top) close(top);
    // A layer that stays open (a submenu going up one level) gets its entry again.
    queue();
  }

  const holds = (n: Node) => n instanceof Element && (n.matches('dialog, [data-layer]') || !!n.querySelector('dialog, [data-layer]'));
  const seen = new MutationObserver((changes) => {
    if (changes.some((c) => c.type === 'attributes' || [...c.addedNodes, ...c.removedNodes].some(holds))) queue();
  });
  seen.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['open', 'data-layer'] });
  addEventListener('popstate', onPop);
  queue();
  return () => {
    seen.disconnect();
    removeEventListener('popstate', onPop);
  };
}
