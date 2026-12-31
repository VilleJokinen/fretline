/* global document, localStorage, location, matchMedia, setTimeout */
// The theme before the first paint, so the window doesn't flash the wrong one while the app loads. The
// app sets every colour once it runs (src/theme/theme.ts); only background and text are needed here.
// A file of its own because the desktop app's CSP allows no inline scripts.
(function () {
  // zod (song validation) tries `new Function` unless told not to. The content security policy refuses
  // it, and reports that even though zod falls back. Set here, before any module builds a schema.
  globalThis.__zod_globalConfig = { jitless: true };
  var choice = null;
  try {
    var get = function (key) {
      var raw = localStorage.getItem('fretline.' + key);
      return raw === null ? null : JSON.parse(raw);
    };
    choice = localStorage.getItem('fretline.themeChoice');
    if (!choice) {
      // Before the choice was kept here: saved settings, or an app used without any, stay as they looked.
      var saved = get('settings');
      if (saved) choice = saved.theme || 'dark';
      else if (get('welcomeDone') || get('lastSong')) choice = 'dark';
    }
  } catch {
    /* storage blocked or unreadable: follow the system */
  }
  var light = choice === 'light' || (choice !== 'dark' && matchMedia('(prefers-color-scheme: light)').matches);
  var root = document.documentElement;
  var bg = light ? '#ffffff' : '#212225';
  root.dataset.theme = light ? 'light' : 'dark';
  root.style.colorScheme = root.dataset.theme;
  root.style.setProperty('--page', bg);
  root.style.setProperty('--ink', light ? '#17181a' : '#f4f4f1');
  // An invite link on a phone: the shape of its window until that is there, and after a while what takes the time.
  if (/[#&]r=/.test(location.hash) && /[#&]i=/.test(location.hash)) {
    root.dataset.invited = '';
    setTimeout(function () {
      var coming = document.querySelector('#coming p');
      if (coming) coming.textContent = 'The invitation is still on its way. Your connection may be slow.';
    }, 10000);
  }
  var meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', bg);
})();
