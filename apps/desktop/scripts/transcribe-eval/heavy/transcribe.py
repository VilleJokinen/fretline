"""Heavy transcription models for the offline comparison (heavy/README.md).

Usage: python transcribe.py <model> <list.txt> <out-dir>
  model:   ymt3-moe | ymt3-plus | crnn-gaps | crnn-fl, or a CRNN with -onnx (exported to ONNX and run
           with onnxruntime, the way an app would), e.g. crnn-gaps-onnx, or -raw (no notes: the model's
           four outputs, deframed, in <stem>.bin as u32 frames then onset, offset, frame and
           velocity, frames x 88 f32 each, for the app's own decoding in song-core)
  list:    one WAV path per line
  out-dir: <wav stem>.json per file: {"notes": [[onset_s, offset_s, midi, program], ...],
           "audio_s": ..., "infer_s": ...}; files already there are skipped.

Weights and YourMT3's code live in $HEAVY_HOME (default ../.cache/heavy), put there by setup.py.
CPU only unless CUDA is available. Threads: $THREADS (default: all cores).
"""

import json
import os
import pathlib
import sys
import time

import numpy as np
import soundfile as sf
import torch

HOME = pathlib.Path(os.environ.get("HEAVY_HOME", pathlib.Path(__file__).resolve().parent.parent / ".cache/heavy"))
DEVICE = "cuda" if torch.cuda.is_available() else "cpu"
if os.environ.get("THREADS"):
    torch.set_num_threads(int(os.environ["THREADS"]))

YMT3 = {
    # YPTF.MoE+Multi (noPS): the YourMT3+ paper's best model and the HF demo's default.
    "ymt3-moe": (
        "mc13_256_g4_all_v7_mt3f_sqr_rms_moe_wf4_n8k2_silu_rope_rp_b36_nops@last.ckpt",
        ["-tk", "mc13_full_plus_256", "-dec", "multi-t5", "-nl", "26", "-enc", "perceiver-tf", "-sqr", "1",
         "-ff", "moe", "-wf", "4", "-nmoe", "8", "-kmoe", "2", "-act", "silu", "-epe", "rope", "-rp", "1",
         "-ac", "spec", "-hop", "300", "-atc", "1"],
    ),
    # YMT3+: the plain T5 encoder variant (smaller, faster).
    "ymt3-plus": ("notask_all_cross_v6_xk2_amp0811_gm_ext_plus_nops_b72@model.ckpt", []),
}
CRNN = {"crnn-gaps": "guitar-gaps.pth", "crnn-fl": "guitar-fl.pth"}
RAW_OUT = pathlib.Path(".")


def load(path: str, rate: int) -> np.ndarray:
    import librosa

    audio, sr = sf.read(path, dtype="float32", always_2d=True)
    audio = audio.mean(axis=1)
    return librosa.resample(audio, orig_sr=sr, target_sr=rate) if sr != rate else audio


def ymt3(name: str):
    code = HOME / "ymt3"
    sys.path[:0] = [str(code), str(code / "amt/src")]
    os.chdir(code)  # YourMT3 finds checkpoints under ./amt/logs
    from model_helper import load_model_checkpoint  # noqa: E402
    from utils.audio import slice_padded_array  # noqa: E402
    from utils.event2note import merge_zipped_note_events_and_ties_to_notes  # noqa: E402
    from utils.note2event import mix_notes  # noqa: E402

    ckpt, extra = YMT3[name]
    precision = "16" if DEVICE == "cuda" else "32"
    model = load_model_checkpoint(args=[ckpt, "-p", "2024", "-pr", precision, *extra], device="cpu").to(DEVICE)
    rate = model.audio_cfg["sample_rate"]
    frames = model.audio_cfg["input_frames"]

    def run(path: str):
        audio = load(path, rate)
        segs = slice_padded_array(audio[None, :], frames, frames)
        segs = torch.from_numpy(segs.astype("float32")).to(DEVICE).unsqueeze(1)
        with torch.inference_mode():
            tokens, _ = model.inference_file(bsz=8, audio_segments=segs)
        starts = [frames * i / rate for i in range(segs.shape[0])]
        per_ch = []
        for ch in range(model.task_manager.num_decoding_channels):
            zipped, _, _ = model.task_manager.detokenize_list_batches([a[:, ch, :] for a in tokens], starts, return_events=True)
            notes, _ = merge_zipped_note_events_and_ties_to_notes(zipped)
            per_ch.append(notes)
        notes = mix_notes(per_ch)
        out = [[float(n.onset), float(n.offset), int(n.pitch), int(n.program)] for n in notes if not n.is_drum]
        return out, len(audio) / rate

    return run


def onnx_model(name: str) -> pathlib.Path:
    """The CRNN exported to ONNX (input: 10 s at 16 kHz, any batch size)."""
    from piano_transcription_inference.models import Regress_onset_offset_frame_velocity_CRNN

    out = HOME / "onnx" / f"{name}.onnx"
    if out.exists():
        return out
    out.parent.mkdir(parents=True, exist_ok=True)
    m = Regress_onset_offset_frame_velocity_CRNN(frames_per_second=100, classes_num=88)
    m.load_state_dict(torch.load(HOME / "crnn" / CRNN[name], map_location="cpu", weights_only=False)["model"], strict=False)
    m.eval()

    class Outputs(torch.nn.Module):
        def __init__(self, m):
            super().__init__()
            self.m = m

        def forward(self, x):
            return tuple(self.m(x)[k] for k in ONNX_OUTPUTS)

    torch.onnx.export(Outputs(m), torch.zeros(1, 160_000), str(out), input_names=["audio"],
                      output_names=ONNX_OUTPUTS, dynamic_axes={"audio": {0: "batch"}}, opset_version=17)
    return out


ONNX_OUTPUTS = ["reg_onset_output", "reg_offset_output", "frame_output", "velocity_output"]


class OrtCrnn(torch.nn.Module):
    """Stands in for the PyTorch CRNN inside PianoTranscription, so the note decoding is the same."""

    def __init__(self, path: pathlib.Path):
        super().__init__()
        import onnxruntime as ort

        self.dummy = torch.nn.Parameter(torch.zeros(1))
        self.sess = ort.InferenceSession(str(path), providers=["CPUExecutionProvider"])

    def forward(self, x):
        outs = self.sess.run(None, {"audio": x.numpy().astype(np.float32)})
        return {k: torch.from_numpy(o) for k, o in zip(ONNX_OUTPUTS, outs)}


def crnn(name: str):
    from piano_transcription_inference import PianoTranscription, sample_rate

    raw = name.endswith("-raw")
    base = name.removesuffix("-onnx").removesuffix("-raw")
    t = PianoTranscription(
        "Regress_onset_offset_frame_velocity_CRNN",
        device="cpu" if base != name else DEVICE,  # -onnx and -raw run the ONNX export, as the app does
        checkpoint_path=str(HOME / "crnn" / CRNN[base]),
        segment_samples=10 * sample_rate,
        batch_size=8,
    )
    if base != name:
        t.model = OrtCrnn(onnx_model(base))

    def run(path: str):
        audio = load(path, sample_rate)
        if raw:
            from piano_transcription_inference.pytorch_utils import forward

            x = audio[None, :]
            pad = int(np.ceil(x.shape[1] / t.segment_samples)) * t.segment_samples - x.shape[1]
            x = np.concatenate((x, np.zeros((1, pad), np.float32)), axis=1)
            with torch.inference_mode():
                out = forward(t.model, t.enframe(x, t.segment_samples), batch_size=8)
            mats = [t.deframe(out[k]).astype("<f4") for k in ONNX_OUTPUTS]
            with open(RAW_OUT / f"{pathlib.Path(path).stem}.bin", "wb") as f:
                f.write(np.uint32(len(mats[0])).tobytes())
                for m in mats:
                    f.write(m.tobytes())
            return [], len(audio) / sample_rate
        with torch.inference_mode():
            r = t.transcribe(audio, None)
        out = [[float(e["onset_time"]), float(e["offset_time"]), int(e["midi_note"]), 24] for e in r["est_note_events"]]
        return out, len(audio) / sample_rate

    return run


def main() -> None:
    name, listfile, outdir = sys.argv[1], pathlib.Path(sys.argv[2]).resolve(), pathlib.Path(sys.argv[3]).resolve()
    wavs = [pathlib.Path(l.strip()).resolve() for l in listfile.read_text().splitlines() if l.strip()]
    outdir.mkdir(parents=True, exist_ok=True)
    global RAW_OUT
    RAW_OUT = outdir
    todo = [w for w in wavs if not (outdir / f"{w.stem}.json").exists()]
    if not todo:
        return
    t0 = time.perf_counter()
    run = ymt3(name) if name in YMT3 else crnn(name)
    print(f"{name}: loaded in {time.perf_counter() - t0:.1f} s on {DEVICE}, {len(todo)} files", file=sys.stderr)
    for w in todo:
        t = time.perf_counter()
        notes, secs = run(str(w))
        el = time.perf_counter() - t
        (outdir / f"{w.stem}.json").write_text(json.dumps({"notes": notes, "audio_s": secs, "infer_s": el, "device": "cpu, onnxruntime" if name.endswith(("-onnx", "-raw")) else DEVICE}))
        print(f"  {w.stem}: {len(notes)} notes, {secs:.1f} s audio in {el:.1f} s", file=sys.stderr)


if __name__ == "__main__":
    main()
