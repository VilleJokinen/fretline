// Stage 8: parse the generated alphaTex with alphaTab itself (headless) and cross-check bar
// durations. Any failure here is a converter bug (E900), never the author's fault.
//
// Separate entry point (`@fretline/song-core/roundtrip`) so the core stays free of alphaTab.

import * as alphaTab from '@coderline/alphatab';
import { type Diagnostic, finalizeDiagnostics } from './diagnostics.ts';
import { LIMITS } from './constants.ts';
import type { Song } from './schema.ts';
import { type AlphaTexResult, type SourceMap, toAlphaTex } from './to-alphatex.ts';
import { validate, type ValidationResult } from './validate.ts';

export interface AlphaTexDiagnostic {
  code: number;
  message: string;
  severity: 'error' | 'warning';
  line: number;
  col: number;
}

export interface ParseResult {
  score?: alphaTab.model.Score;
  diagnostics: AlphaTexDiagnostic[];
}

interface RawDiag {
  code: number;
  message: string;
  severity: number;
  start?: { line: number; col: number };
}

/** Parse alphaTex with alphaTab's importer. Never throws. */
export function parseAlphaTex(tex: string): ParseResult {
  const importer = new alphaTab.importer.AlphaTexImporter();
  importer.initFromString(tex, new alphaTab.Settings());
  const toDiag = (d: RawDiag): AlphaTexDiagnostic => ({
    code: d.code,
    message: d.message,
    severity: d.severity === 2 ? 'error' : 'warning',
    line: d.start?.line ?? 0,
    col: d.start?.col ?? 0,
  });
  try {
    const score = importer.readScore();
    return { score, diagnostics: [] };
  } catch (e) {
    const cause = (e as { cause?: Record<string, { items?: RawDiag[] } | undefined> }).cause;
    const items = ['lexerDiagnostics', 'parserDiagnostics', 'semanticDiagnostics'].flatMap((k) => cause?.[k]?.items ?? []);
    if (!items.length) items.push({ code: 0, message: String((e as Error).message ?? e), severity: 2 });
    return { diagnostics: items.map(toDiag) };
  }
}

/**
 * Parse the converter output and compare alphaTab's view of every bar with ours.
 * Returns E900 diagnostics mapped back to the authored song where possible.
 */
export function roundTrip(song: Song, conversion: AlphaTexResult = toAlphaTex(song)): Diagnostic[] {
  const { tex, sourceMap } = conversion;
  const parsed = parseAlphaTex(tex);
  const out: Diagnostic[] = [];
  for (const d of parsed.diagnostics) {
    if (d.severity !== 'error') continue;
    out.push(
      e900(
        `alphaTab could not parse the converted song: AT${d.code} ${d.message} (alphaTex line ${d.line}:${d.col}).`,
        sourceMap,
        d.line,
        song,
      ),
    );
  }
  if (!parsed.score) return out;

  const score = parsed.score;
  if (score.tracks.length !== song.tracks.length) {
    out.push(e900(`alphaTab read ${score.tracks.length} tracks, expected ${song.tracks.length}.`, sourceMap, 0, song));
    return out;
  }
  score.tracks.forEach((t, ti) => {
    const bars = t.staves[0]?.bars ?? [];
    if (bars.length !== sourceMap.bars.length) {
      out.push(
        e900(`alphaTab read ${bars.length} bars on track "${song.tracks[ti]!.id}", expected ${sourceMap.bars.length}.`, sourceMap, 0, song),
      );
      return;
    }
    for (const bar of bars) {
      const expected = bar.masterBar.calculateDuration();
      const beats = bar.voices[0]?.beats ?? [];
      const actual = beats.reduce((a, b) => a + b.playbackDuration, 0);
      // alphaTab rounds tuplet beats to whole ticks, so allow 1 tick per tuplet beat.
      const tolerance = beats.filter((b) => b.hasTuplet).length;
      if (Math.abs(expected - actual) > tolerance) {
        const loc = sourceMap.bars[bar.index]!;
        out.push({
          code: 'E900',
          severity: 'error',
          message: `Converter bug: alphaTab reads bar ${bar.index + 1} of track "${song.tracks[ti]!.id}" as ${actual} ticks, expected ${expected}.`,
          path: `${loc.barPath}/tracks/${song.tracks[ti]!.id}`,
          location: { section: loc.sectionId, bar: loc.sectionBar + 1, track: song.tracks[ti]!.id },
          expected,
          actual,
        });
      }
    }
  });
  return out;
}

function e900(message: string, map: SourceMap, line: number, song: Song): Diagnostic {
  const d: Diagnostic = { code: 'E900', severity: 'error', message, path: '' };
  const at = map.lines[line];
  if (at?.bar !== null && at?.bar !== undefined) {
    const loc = map.bars[at.bar]!;
    d.path = loc.barPath;
    d.location = { section: loc.sectionId, bar: loc.sectionBar + 1 };
    if (at.trackId) {
      d.path += `/tracks/${at.trackId}`;
      d.location.track = at.trackId;
    }
  } else if (at?.trackId) {
    const i = song.tracks.findIndex((t) => t.id === at.trackId);
    d.path = `/tracks/${i}`;
    d.location = { track: at.trackId };
  }
  return d;
}

export interface FullValidationResult extends ValidationResult {
  alphaTex?: AlphaTexResult;
}

/**
 * Stages 1–8: validate, then convert and round-trip through alphaTab. This is what the MCP
 * server runs before writing a song.
 */
export function validateFull(input: unknown): FullValidationResult {
  const result = validate(input);
  if (!result.ok || !result.song) return result;
  const alphaTex = toAlphaTex(result.song);
  const errors = roundTrip(result.song, alphaTex);
  if (!errors.length) return { ...result, alphaTex };
  // Converter bugs are logged loudly: they are ours to fix, not the author's.
  console.error('[song-core] E900 converter bug', errors);
  return {
    ...result,
    ok: false,
    diagnostics: finalizeDiagnostics([...errors, ...result.diagnostics], LIMITS.maxDiagnostics),
    alphaTex,
  };
}
