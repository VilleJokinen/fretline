"""Fetch what the heavy-model comparison needs into $HEAVY_HOME (default ../.cache/heavy, git-ignored).

  python3 setup.py               # weights and YourMT3's code (about 1.3 GB)
  python3 setup.py --guitarset   # plus GuitarSet's annotations and mic audio (about 700 MB)

Run it with the venv's Python (see README.md). Nothing here is committed or shipped: the files come
from their authors' hosts at pinned revisions.
"""

import os
import pathlib
import sys
import urllib.request
import zipfile

from huggingface_hub import hf_hub_download, snapshot_download

HERE = pathlib.Path(__file__).resolve().parent
HOME = pathlib.Path(os.environ.get("HEAVY_HOME", HERE.parent / ".cache/heavy"))
GUITARSET = pathlib.Path(os.environ.get("GUITARSET", HERE.parent / ".cache/guitarset"))

# Riley et al.'s guitar CRNN trained on GAPS (ISMIR 2024; MIT per the model card). Their guitar-fl
# model is no longer compared: Fretline dropped it because its training data is non-commercial.
CRNN_REPO, CRNN_REV = "xavriley/midi-transcription-models", "b7bec65a2b860aca72856b0feef58b5df407b777"
# YourMT3+ (Chang et al., MLSP 2024): the Hugging Face demo space holds the code and checkpoints.
YMT3_SPACE, YMT3_REV = "mimbres/YourMT3", "5e66c1ea173a8186e0d20432b841d3180cc015b5"
YMT3_CKPTS = [
    "amt/logs/2024/mc13_256_g4_all_v7_mt3f_sqr_rms_moe_wf4_n8k2_silu_rope_rp_b36_nops/checkpoints/last.ckpt",
    "amt/logs/2024/notask_all_cross_v6_xk2_amp0811_gm_ext_plus_nops_b72/checkpoints/model.ckpt",
]
# GuitarSet (Xi et al., ISMIR 2018), CC BY 4.0.
GUITARSET_URL = "https://zenodo.org/api/records/3371780/files/{}/content"


def main() -> None:
    for f in ["guitar-gaps.pth"]:
        print(hf_hub_download(CRNN_REPO, f, revision=CRNN_REV, local_dir=HOME / "crnn"))
    snapshot_download(
        YMT3_SPACE,
        repo_type="space",
        revision=YMT3_REV,
        local_dir=HOME / "ymt3",
        allow_patterns=["amt/src/**", "model_helper.py", *YMT3_CKPTS],
    )
    print(HOME / "ymt3")
    if "--guitarset" in sys.argv:
        GUITARSET.mkdir(parents=True, exist_ok=True)
        for name, sub in [("annotation.zip", "annotation"), ("audio_mono-mic.zip", "mic")]:
            if (GUITARSET / sub).exists():
                continue
            z = GUITARSET / name
            print(f"GuitarSet {name}…")
            urllib.request.urlretrieve(GUITARSET_URL.format(name), z)
            with zipfile.ZipFile(z) as zf:
                zf.extractall(GUITARSET / sub)
            z.unlink()
        print(GUITARSET)


if __name__ == "__main__":
    main()
