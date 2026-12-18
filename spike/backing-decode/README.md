# Backing-track decode spike (B0, docs/26)

Decodes audio files with symphonia and prints frames, rate, channels and time.

    cargo run --release -- song.mp3 song.m4a
    GAPLESS=1 DUMP=1 cargo run --release -- song.mp3   # trim encoder delay, write song.mp3.raw (f32 interleaved)

Make 15 min test files with ffmpeg, e.g. `ffmpeg -f lavfi -i "sine=f=220:d=900" -ac 2 base.wav`, then encode to each format.
