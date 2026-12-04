// Generates the worst-case song used by perf tests and benchmarks: 2000 played bars, 8 tracks.
// Not stored as a file (it is ~1 MB); call generateLongSong() instead.
//
//   bun packages/fixtures/scripts/generate-long.ts > long-2000-bars.json

export function generateLongSong(): Record<string, unknown> {
  const gtr = ['E4', 'B3', 'G3', 'D3', 'A2', 'E2'];
  const bass = ['G2', 'D2', 'A1', 'E1'];
  const tracks = [
    { id: 'gtr1', name: 'Guitar 1', kind: 'guitar', role: 'rhythm', tuning: gtr },
    { id: 'gtr2', name: 'Guitar 2', kind: 'guitar', role: 'lead', tuning: gtr },
    { id: 'gtr3', name: 'Guitar 3', kind: 'guitar', tuning: gtr },
    { id: 'gtr4', name: 'Guitar 4', kind: 'guitar', tuning: gtr },
    { id: 'bass', name: 'Bass', kind: 'bass', tuning: bass },
    { id: 'keys', name: 'Keys', kind: 'keys' },
    { id: 'pad', name: 'Pad', kind: 'keys', instrument: 'pad' },
    { id: 'drums', name: 'Drums', kind: 'drums' },
  ];
  // 40 sections × 25 bars, each played twice = 2000 bars. Every bar is written out (no patterns)
  // so validation work scales with the full size.
  const sections = [];
  for (let s = 0; s < 40; s++) {
    const bars = [];
    for (let b = 0; b < 25; b++) {
      const f = (s + b) % 12;
      const sixteenths = Array.from({ length: 16 }, (_, k) => ({ d: 16, notes: [{ s: 1 + (k % 3), f: f + (k % 4) }] }));
      bars.push({
        tracks: {
          gtr1: {
            beats: [
              {
                d: 8,
                notes: [
                  { s: 6, f: 0, tech: ['pm'] },
                  { s: 5, f: 2, tech: ['pm'] },
                ],
                times: 8,
              },
            ],
          },
          gtr2: { beats: sixteenths },
          gtr3: {
            beats: [
              {
                d: 4,
                chord: 'E5',
                notes: [
                  { s: 6, f },
                  { s: 5, f: f + 2 },
                  { s: 4, f: f + 2 },
                ],
                times: 4,
              },
            ],
          },
          gtr4: { beats: [{ d: 8, tuplet: [3, 2], notes: [{ s: 3, f }], times: 12 }] },
          bass: { beats: [{ d: 8, notes: [{ s: 4, f: f % 5 }], times: 8 }] },
          keys: {
            beats: [
              { d: 2, pitches: ['C4', 'E4', 'G4'] },
              { d: 2, pitches: ['A3', 'C4', 'E4'] },
            ],
          },
          pad: { beats: [{ d: 1, pitches: ['C3', 'G3'] }] },
          drums: {
            beats: [
              { d: 8, drums: ['kick', 'hhClosed'] },
              { d: 8, drums: ['hhClosed'] },
              { d: 8, drums: ['snare', 'hhClosed'] },
              { d: 8, drums: ['hhClosed'] },
              { d: 8, drums: ['kick', 'hhClosed'] },
              { d: 8, drums: ['kick', 'hhClosed'] },
              { d: 8, drums: ['snare', 'hhClosed'] },
              { d: 8, drums: ['hhClosed'] },
            ],
          },
        },
      });
    }
    sections.push({ id: `s${s}`, name: `Section ${s + 1}`, repeat: 2, bars });
  }
  return {
    format: 'fretline.song',
    version: 1,
    meta: { title: 'Long 2000 Bars', author: 'user' },
    tempo: 120,
    timeSignature: [4, 4],
    tracks,
    sections,
  };
}

if (import.meta.main) console.log(JSON.stringify(generateLongSong()));
