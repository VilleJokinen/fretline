"""Export the guitar CRNN (`guitar-fl`) to the ONNX file Fretline downloads (docs/19, src-tauri/src/crnn.rs).

  python -I export.py <guitar-fl.pth> <out.onnx>

Run by .github/workflows/transcribe-model.yml with pinned versions (requirements.txt here), which
make the output byte-identical, so its SHA-256 can be checked against crnn.rs. Input: 10 s of mono
16 kHz audio, any batch size. Outputs, in order: reg_onset_output, reg_offset_output, frame_output,
velocity_output, each (batch, 1001, 88).
"""

import sys

import torch
from piano_transcription_inference.models import Regress_onset_offset_frame_velocity_CRNN

OUTPUTS = ["reg_onset_output", "reg_offset_output", "frame_output", "velocity_output"]


class Outputs(torch.nn.Module):
    def __init__(self, m: torch.nn.Module):
        super().__init__()
        self.m = m

    def forward(self, x):
        out = self.m(x)
        return tuple(out[k] for k in OUTPUTS)


def main() -> None:
    m = Regress_onset_offset_frame_velocity_CRNN(frames_per_second=100, classes_num=88)
    m.load_state_dict(torch.load(sys.argv[1], map_location="cpu", weights_only=False)["model"], strict=False)
    m.eval()
    torch.onnx.export(Outputs(m), torch.zeros(1, 160_000), sys.argv[2], input_names=["audio"], output_names=OUTPUTS,
                      dynamic_axes={"audio": {0: "batch"}}, opset_version=17)


if __name__ == "__main__":
    main()
