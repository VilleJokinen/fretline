window.SECS = [
  { n: 'Intro', k: 'intro', bars: 2, from: 1, clean: 100 },
  { n: 'Verse 1', k: 'verse', bars: 4, from: 3, clean: 85 },
  { n: 'Chorus 1', k: 'chorus', bars: 4, from: 7, clean: 90 },
  { n: 'Verse 2', k: 'verse', bars: 4, from: 11, clean: 80 },
  { n: 'Bridge', k: 'bridge', bars: 4, from: 15, clean: 65 },
  { n: 'Solo', k: 'solo', bars: 4, from: 19, clean: 45 },
  { n: 'Chorus 2', k: 'chorus', bars: 4, from: 23, clean: 75 },
];
window.TOTAL = 26;
const $ = (s) => document.querySelector(s);
const col = (k) => `var(--${k})`,
  lin = (k) => `var(--l-${k})`;
const secAt = (i) => SECS.find((s) => i + 1 >= s.from && i + 1 < s.from + s.bars);
const ic = (n, w = '', st = '') => `<i class="ph${w ? '-' + w : ''} ph-${n}"${st ? ` style="${st}"` : ''}></i>`;
const car = `<i class="ph-bold ph-caret-down car"></i>`;
const AV = { V: '#c9b3ee', M: '#f3b2c2', J: '#a8dcc0' };
const av = (n) => `<span class="av" style="background:${AV[n]}">${n}</span>`;
function top0(mode, o = {}) {
  return `<header class="top"><button class="back">${ic('caret-left', 'bold')}Songs</button><button class="song"><b>Harbour Lights</b><span>Night Ferry</span>${car}</button>${o.left ?? `<button class="k" style="font-weight:500">${ic('guitar')}Guitar<span style="color:var(--dim)">E standard</span>${car}</button>`}<span class="sp"></span>${o.right ?? ''}<button class="k ic q">${ic('magnifying-glass')}</button><div class="avs">${av('V')}${av('M')}</div><button class="k">${ic('user-plus')}Share</button><div class="modes"><button class="${mode === 'play' ? 'on' : ''}">Play</button><button class="${mode === 'edit' ? 'on' : ''}">${mode === 'edit' ? 'Edit: Guitar' : 'Edit'}${car}</button><button class="${mode === 'tracks' ? 'on' : ''}">Tracks</button></div></header>`;
}
function map0(o = {}) {
  const width = o.width ?? 1420,
    sel = o.sel ?? 1,
    W = width - 3 * (SECS.length - 1);
  let x = 0,
    m = '';
  const pos = [];
  SECS.forEach((s, i) => {
    const w = (W * s.bars) / TOTAL;
    pos.push([x, w]);
    x += w + 3;
    m += `<button class="s ${i === sel ? '' : 'off'}" style="width:${w}px;--c0:${col(s.k)};--c1:${lin(s.k)}"><span>${s.n}</span>${o.plain ? '' : `<small>${s.clean} %</small><u style="--c:${s.clean}%"></u>`}</button>`;
  });
  if (o.loop !== false) m += `<span class="loopbox" style="left:${pos[sel][0] - 4}px;width:${pos[sel][1] + 8}px"></span>`;
  const h = o.head ?? [sel, 0.35];
  m += `<span class="head" style="left:${pos[h[0]][0] + pos[h[0]][1] * h[1]}px"></span>`;
  if (o.mate !== false) m += `<span class="mate" style="left:${pos[4][0] + pos[4][1] * 0.62}px">${av('M')}</span>`;
  return `<nav class="map">${m}</nav>`;
}
function tool(i, l, on, x = '') {
  return `<button class="tool ${on ? 'on' : ''} ${x}">${ic(i, on || x === 'rec' ? 'fill' : '')}${l}</button>`;
}
function dock0(o = {}) {
  const s = SECS[o.sel ?? 1];
  return `<footer class="dock"><div><button class="play">${ic(o.playing === false ? 'play' : 'pause', 'fill')}</button><button class="rnd">${ic('skip-back', 'fill')}</button><div class="t">${o.time ?? '0:07'}<span class="of">/ 0:53</span><small>${o.pos ?? 'Bar 4 of 26'}</small></div></div><div>${o.loop === false ? `<button class="loop idle">${ic('repeat', 'bold')}<span><b>Loop</b><span>Click a section above</span></span></button>` : `<button class="loop" style="background:${col(s.k)}">${ic('repeat', 'bold')}<span><b>${s.n}</b><span>${o.loopText ?? `Looping bars ${s.from}–${s.from + s.bars - 1}`}</span></span></button>`}<div class="speed"><button>${ic('minus', 'bold')}</button><div class="v">70 %<small>83 BPM</small></div><button>${ic('plus', 'bold')}</button></div>${o.mid ?? `<button class="tr">${ic('trend-up')}<span><b>Trainer</b><span>+5 % each 3 passes</span></span></button>`}</div><div>${o.end ?? tool('hand-tap', 'Count-in', 1) + tool('metronome', 'Click') + tool('speaker-slash', 'Mute me') + '<span class="gap"></span>' + tool('faders', 'Mix', o.panel === 'mix') + tool('chart-line-up', 'Progress', o.panel === 'progress') + '<span class="gap"></span>' + tool('record', 'Record', 0, 'rec')}</div></footer>`;
}
function view0() {
  return `<div class="view"><button>${ic('article')}Page${car}</button><em></em><button>${ic('minus', 'bold', 'font-size:15px')}</button><button class="z">112 %</button><button>${ic('plus', 'bold', 'font-size:15px')}</button><em></em><button>${ic('corners-out')}Focus</button></div>`;
}
// score with section flags, loop tint and beat box, drawn under and over the real tab rendering
function score0(id, o = {}) {
  const g = GEO[id],
    x0 = o.x ?? 50,
    y0 = o.y ?? -34,
    st = `position:absolute;left:${x0}px;top:${y0}px;width:${g.w}px;height:${g.h}px`;
  const bar = (i) => g.bars.find((b) => b.i === i)?.bar;
  const sc = o.scale ?? 1;
  let u = '',
    f = '';
  if (o.loop) {
    const [a, b] = o.loop;
    const k = secAt(a).k;
    for (let i = a; i <= b; i++) {
      const q = bar(i);
      if (!q) continue;
      const pv = bar(i - 1),
        nx = bar(i + 1);
      const L = i === a || !pv || pv.y !== q.y,
        R = i === b || !nx || nx.y !== q.y;
      u += `<div style="position:absolute;left:${q.x}px;top:${q.y + 14}px;width:${q.w}px;height:${q.h - 24}px;background:color-mix(in oklab,var(--${k}) var(${i === o.bar ? '--t-bar' : '--t-loop'}),var(--page));border-radius:${L ? 8 : 0}px ${R ? 8 : 0}px ${R ? 8 : 0}px ${L ? 8 : 0}px"></div>`;
    }
  }
  if (o.cur) {
    const c = g.cur.find((q) => q.bi === o.cur[0] && q.k === o.cur[1]) ?? g.cur.filter((q) => q.k === o.cur[1])[0];
    const k = secAt(o.cur[0]).k,
      w = 30 * sc;
    if (c)
      u += `<div style="position:absolute;left:${c.x - w / 2}px;top:${c.y + 44 * sc}px;width:${w}px;height:${c.h - 60 * sc}px;background:color-mix(in oklab,var(--${k}) var(--t-beat),var(--page));border:${2.5 * Math.min(sc, 1.4)}px solid var(--l-${k});border-radius:${9 * sc}px"></div>`;
  }
  SECS.forEach((s) => {
    const q = g.secs.find((z, j) => z.t === s.n.replace(/ \d$/, '') && !z.used && (z.used = 1));
    if (!q) return;
    f += `<div class="flag" style="min-width:${q.w + 18}px;left:${q.x - 8}px;top:${q.y - 2}px;background:${col(s.k)};${sc !== 1 ? `font-size:${sc > 1 ? 13 * sc * 0.8 : 11.5}px;height:${sc > 1 ? 22 * sc * 0.82 : 17}px;line-height:${sc > 1 ? 22 * sc * 0.82 : 17}px` : ''}">${s.n}</div>`;
  });
  g.secs.forEach((z) => delete z.used);
  return `<div style="${st}">${u}${o.under ?? ''}</div><img src="score-${id}.webp" style="${st};clip-path:inset(${o.crop ?? 54}px 0 0 0)" alt=""><div style="${st}">${f}${o.over ?? ''}</div>`;
}
// two icons Phosphor lacks, drawn on the same 256 grid and stroke
const DRUM = `<svg class="svgi" viewBox="0 0 256 256" fill="none" stroke="currentColor" stroke-width="16" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="128" cy="104" rx="92" ry="40"/><path d="M36 104v64c0 22 41 40 92 40s92-18 92-40v-64M92 141v62M164 141v62M150 78l66-46"/></svg>`;
const BASS = `<svg class="svgi" viewBox="0 0 256 256" fill="none" stroke="currentColor" stroke-width="16" stroke-linecap="round" stroke-linejoin="round"><path d="M126 118 206 38m-8-14 34 34M126 118c-18-22-40-20-52-4-8 12-6 22-22 30-24 12-28 44-8 64s52 16 64-8c8-16 18-14 30-22 16-12 18-34-4-52"/><circle cx="92" cy="164" r="12"/></svg>`;
// the mark: a guitar pick that is also a play button, painted with the sections of a song from left to right
let MK = 0;
function mark(s, o = {}) {
  const id = 'mk' + MK++,
    P = { v: '#8ec2e0', c: '#f28b6c', b: '#92d0ab', s: '#ecc65f' },
    r = (x, w, f) => `<rect x="${x}" y="-30" width="${w}" height="160" fill="${f}"/>`;
  const small = true;
  return `<svg width="${s}" height="${s}" viewBox="0 0 100 100" style="display:block;flex:none">${o.tile === false ? '' : `<rect width="100" height="100" rx="23" fill="${o.bg ?? '#17181a'}"/>`}<g transform="translate(${o.tile === false ? 50 : 53} 50) rotate(-90) scale(${o.tile === false ? 1 : 0.78}) translate(-50 -50)"><clipPath id="${id}"><path d="M50 92C44 92 38.500 86 32 77 21 61 10.500 45 8.500 31 6.500 16.500 19 9 50 9S93.500 16.500 91.500 31C89.500 45 79 61 68 77 61.500 86 56 92 50 92Z"/></clipPath><g clip-path="url(#${id})"><g transform="rotate(90 50 50)">${small ? r(-20, 50, P.v) + r(35, 27, P.c) + r(67, 60, P.s) : r(-20, 47, P.v) + r(30.5, 23, P.c) + r(57, 16, P.s) + r(76.5, 50, P.b)}</g></g></g></svg>`;
}
