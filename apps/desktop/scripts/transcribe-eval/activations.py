"""Basic Pitch activations for the transcription eval (scripts/transcribe-eval).

The app runs the same model with tract (src-tauri/src/transcribe.rs); this mirrors its framing
with onnxruntime so the eval runs without building the Rust side. Output matches tract to about
4 decimals.

Usage: python3 activations.py <in.f32> <out.bin>
  in:  mono float32 little-endian samples at 22 050 Hz
  out: u32 frame count, then note and onset activations (frames x 88 each), float32 LE
Needs: pip install onnxruntime numpy
"""

import pathlib
import sys

import numpy as np
import onnxruntime as ort

WINDOW = 43_844
HOP = 256
WINDOW_FRAMES = 172
OVERLAP = 30
BINS = 88
KEPT = WINDOW_FRAMES - OVERLAP
WINDOW_HOP = WINDOW - OVERLAP * HOP

MODEL = pathlib.Path(__file__).resolve().parents[2] / "src-tauri/models/basic-pitch/nmp.onnx"


def main() -> None:
    audio = np.fromfile(sys.argv[1], dtype="<f4")
    sess = ort.InferenceSession(str(MODEL), providers=["CPUExecutionProvider"])
    name = sess.get_inputs()[0].name
    pad = OVERLAP // 2 * HOP
    padded = np.concatenate([np.zeros(pad, np.float32), audio])
    windows = max(1, -(-(len(audio) + pad) // WINDOW_HOP))
    padded = np.concatenate([padded, np.zeros(windows * WINDOW_HOP + WINDOW, np.float32)])
    note, onset = [], []
    for w in range(windows):
        buf = padded[w * WINDOW_HOP : w * WINDOW_HOP + WINDOW].reshape(1, WINDOW, 1)
        outs = sess.run(None, {name: buf})
        # Basic Pitch's output names: note is StatefulPartitionedCall:1, onset :2 (contour :0).
        by_name = {meta.name: o[0] for o, meta in zip(outs, sess.get_outputs())}
        o_note = by_name["StatefulPartitionedCall:1"]
        o_onset = by_name["StatefulPartitionedCall:2"]
        h = OVERLAP // 2
        note.append(o_note[h : h + KEPT])
        onset.append(o_onset[h : h + KEPT])
    note = np.concatenate(note)
    onset = np.concatenate(onset)
    frames = min(len(audio) // HOP, len(note))
    with open(sys.argv[2], "wb") as f:
        f.write(np.uint32(frames).tobytes())
        f.write(note[:frames].astype("<f4").tobytes())
        f.write(onset[:frames].astype("<f4").tobytes())


if __name__ == "__main__":
    main()
