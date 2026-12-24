const KM = { i: 'intro', v: 'verse', p: 'pre', c: 'chorus', b: 'bridge', s: 'solo', r: 'riff' };
const mini = (s) =>
  `<div class="mini">${s
    .split(' ')
    .map((x) => `<i style="flex:${+x.slice(1)};background:${col(KM[x[0]])}"></i>`)
    .join('')}</div>`;
const side = (on, o = {}) =>
  `<nav class="side"><div class="mk">${mark(40)}</div><button class="${on === 'home' ? 'on' : ''}">${ic('house', on === 'home' ? 'fill' : '')}Home</button><button class="${on === 'all' ? 'on' : ''}">${ic('music-notes', on === 'all' ? 'fill' : '')}All songs</button><h4>Bands</h4>${o.nobands ? '' : `<button><span class="b" style="background:#8ec2e0">N</span>Night Ferry</button><button><span class="b" style="background:#ecc65f">C</span>Cellar Trio</button>`}<button>${ic('plus')}Start or join a band</button><span class="sp"></span><button>${ic('gear-six')}Settings</button><button>${ic('question')}Help</button></nav>`;
const bigmap = (W, pct = true) =>
  `<div class="bm">${SECS.map((s) => `<button class="s" style="width:${((W - 4 * (SECS.length - 1)) * s.bars) / TOTAL}px;background:${col(s.k)}"><span>${s.n}</span>${pct ? `<small>${s.k === 'intro' ? '' : s.clean + ' %'}</small><u style="--c:${s.clean}%"></u>` : ''}</button>`).join('')}</div>`;
const songs = [
  ['Low Ceiling', 'Night Ferry', 'i2 v8 p4 c8 v8 p4 c8 b8 c8', 'Dm', '96 BPM', 'yesterday'],
  ['Cellar Riff', 'Cellar Trio', 'r8 v8 r4 v8 c8 r8', 'C♯m', '140 BPM', 'Monday'],
  ['Slow Burn', 'Demo', 'i4 v16 s16 i4', 'Am', '72 BPM', 'last week'],
  ['Paper Boats', 'Night Ferry', 'v8 c8 v8 c8 b4 s8 c8 i2', 'G', '124 BPM', 'last week'],
  ['Iron Gate', 'Demo', 'r16 b8 r8', 'Em', '160 BPM', '2 weeks ago'],
  ['Night Bus Home', 'Night Ferry', 'i4 v8 c8 v8 c8 b8 c8 i4', 'F', '88 BPM', 'October'],
  ['Undertow', 'Cellar Trio', 'r4 v8 r4 v8 p4 c8 s8 c8', 'Bm', '132 BPM', 'October'],
  ['Seven Locks', 'Demo', 'r14 b7 r14', 'E', '126 BPM', 'October'],
  ['Salt and Rope', 'Night Ferry', 'v8 p4 c8 v8 p4 c8 s8 c8', 'A', '110 BPM', 'September'],
];
const rowOf = (s, hv) =>
  `<div class="row ${hv ? 'hv' : ''}"><span class="pl">${ic('play', 'fill', 'font-size:14px')}</span><div><b>${s[0]}</b><span>${s[1]}</span></div>${mini(s[2])}<span>${s[3]}</span><span>${s[4]}</span><span>${s[5]}</span><span>${hv ? ic('dots-three', 'bold', 'font-size:18px;color:var(--ink)') : ''}</span></div>`;
const bar0 = (h) =>
  `<div class="bar"><h1>${h}</h1><button class="find">${ic('magnifying-glass', '', 'font-size:17px')}Find a song or command<kbd>Ctrl K</kbd></button><button class="k lg">${ic('download-simple')}Import</button><button class="k lg">${ic('plus', 'bold', 'font-size:15px')}New song</button></div>`;
const acts = [
  ['M', '<b>Mika</b> changed <b>Harbour Lights</b><br><small>2 hours ago</small>'],
  ['J', '<b>Joni</b> changed <b>Low Ceiling</b><br><small>yesterday</small>'],
  ['M', '<b>Mika</b> added <b>Salt and Rope</b><br><small>Monday</small>'],
]
  .map((a) => `<div class="act">${av(a[0])}<div>${a[1]}</div></div>`)
  .join('');
const week = `<div class="week">${[18, 34, 0, 42, 14, 0, 0].map((v, i) => `<i style="height:${v ? v * 1.35 : 4}px;${i === 4 ? 'background:var(--ink)' : ''}"></i>`).join('')}</div><div class="wd"><span>M</span><span>T</span><span>W</span><span>T</span><span style="color:var(--ink)">F</span><span>S</span><span>S</span></div>`;
const homeHtml = () =>
  side('home') +
  `<main class="card">${bar0('Home')}<section class="hero"><div class="h"><div class="sp"><h2>Harbour Lights</h2><p>Night Ferry, E minor, 118 BPM. You play guitar.</p></div><button class="k lg">Open</button><button class="k lg pri">${ic('play', 'fill')}Practise the solo</button></div>${bigmap(1106)}<p class="foot">The bars show how close each part is to full speed. The solo is furthest off: clean at 53 of 118 BPM.</p></section><div class="cols"><section><div class="hh"><h3>Songs</h3><button class="chip on">Recent</button><button class="chip">Night Ferry</button><button class="chip">To learn</button><button class="chip">${ic('sliders-horizontal')}Sort</button></div>${songs.map((s, i) => rowOf(s, i === 0)).join('')}</section><aside><div class="hh"><h3>Night Ferry</h3></div>${acts}<div class="hh" style="margin-top:14px"><h3>This week</h3><span style="color:var(--dim)">1 h 48 min</span></div>${week}<p style="color:var(--dim);font-size:13px;margin-top:12px">14 of 20 min today, 2 days in a row</p></aside></div></main>`;
const more = [
  ['Harbour Lights', 'Night Ferry', 'i2 v4 c4 v4 b4 s4 c4', 'Em', '118 BPM', 'today'],
  ...songs,
  ['Pentatonic Ladder', 'Demo', 'r8 r8', 'Am', '100 BPM', 'not yet'],
  ['Third Rail', 'Cellar Trio', 'r4 v8 c8 v8 c8 s8 c8 r4', 'Gm', '148 BPM', 'August'],
  ['Winter Coat', 'Night Ferry', 'i4 v8 p4 c8 v8 p4 c8 b8 c8', 'D', '76 BPM', 'August'],
];
