# Guitar note model (guitar-fl)

`guitar-fl-b7bec65.onnx` is the `guitar-fl.pth` checkpoint from
https://huggingface.co/xavriley/midi-transcription-models (revision b7bec65), converted to ONNX
without changes by Fretline's `apps/desktop/scripts/guitar-model/export.py`.

- Model: X. Riley, D. Edwards and S. Dixon, "High resolution guitar transcription via domain
  adaptation", ICASSP 2024 (https://arxiv.org/abs/2402.15258). Architecture: Q. Kong et al.,
  "High-resolution piano transcription with pedals by regressing onset and offset times" (2020),
  code at https://github.com/qiuqiangkong/piano_transcription_inference (MIT).
- Licence: MIT, as stated on the model card.
- Training data: pre-trained on MAESTRO (CC BY-NC-SA 4.0) and fine-tuned on recordings aligned
  to François Leduc's commercially sold jazz guitar transcriptions. That data only allows
  non-commercial use. Fretline offers the model for transcribing your own playing.
