"""Time per minute of audio for each model, on one WAV, after a warm-up run, nothing else running.

  python -I bench.py <file.wav> [model …]   (default: bp crnn-gaps crnn-gaps-onnx ymt3-plus ymt3-moe)

bp is the app's Basic Pitch ONNX through onnxruntime (the app itself uses tract), including
process start and model load. Set THREADS to
limit CPU threads. Runs each model in its own process so one model's threads don't slow another.
"""

import json
import pathlib
import subprocess
import sys
import tempfile
import time

HERE = pathlib.Path(__file__).resolve().parent
EVAL = HERE.parent


def bp(wav: str) -> tuple[float, float]:
    import librosa
    import soundfile as sf

    audio, sr = sf.read(wav, dtype="float32", always_2d=True)
    audio = librosa.resample(audio.mean(axis=1), orig_sr=sr, target_sr=22_050).astype("<f4")
    with tempfile.TemporaryDirectory() as d:
        src = pathlib.Path(d) / "a.f32"
        audio.tofile(src)
        cmd = [sys.executable, "-I", str(EVAL / "activations.py"), str(src), str(pathlib.Path(d) / "out.bin")]
        subprocess.run(cmd, check=True)  # warm-up (page cache, model load)
        t = time.perf_counter()
        subprocess.run(cmd, check=True)
        return len(audio) / 22_050, time.perf_counter() - t


def heavy(model: str, wav: str) -> tuple[float, float]:
    with tempfile.TemporaryDirectory() as d:
        lst = pathlib.Path(d) / "list.txt"
        lst.write_text(wav)
        for run in ("warm", "timed"):
            out = pathlib.Path(d) / run
            subprocess.run([sys.executable, "-I", str(HERE / "transcribe.py"), model, str(lst), str(out)],
                           check=True, stderr=subprocess.DEVNULL, stdout=subprocess.DEVNULL)
        j = json.loads(next(out.glob("*.json")).read_text())
        return j["audio_s"], j["infer_s"]


def main() -> None:
    wav = str(pathlib.Path(sys.argv[1]).resolve())
    models = sys.argv[2:] or ["bp", "crnn-gaps", "crnn-gaps-onnx", "ymt3-plus", "ymt3-moe"]
    for m in models:
        secs, el = bp(wav) if m == "bp" else heavy(m, wav)
        print(f"{m:16} {60 * el / secs:7.1f} s per minute of audio ({el:.1f} s for {secs:.1f} s)", flush=True)


if __name__ == "__main__":
    main()
