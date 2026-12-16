"""Small original score and timed effects for storyboard projects."""

import json
from functools import lru_cache
from pathlib import Path

import numpy as np
import soundfile as sf
from scipy import signal

RATE = 48_000
BEAT = 60 / 94
# Bass and three upper voices, in MIDI notes. D(add9), Gmaj7, Bm7, Asus4.
CHORDS = ((50, 57, 64, 66), (43, 59, 62, 66), (47, 57, 62, 66), (45, 57, 62, 64))


def place(track, at, samples, gain, pan=0):
    """Place a mono sound in the stereo field and trim it to the film."""
    start = round(at * RATE)
    left, right = samples * (1 - pan), samples * (1 + pan)
    left, right = left[max(0, -start) :], right[max(0, -start) :]
    start = max(0, start)
    dest = track[start : start + len(left)]
    dest[:, 0] += left[: len(dest)] * gain
    dest[:, 1] += right[: len(dest)] * gain


@lru_cache(maxsize=32)
def key(note):
    """Soft struck strings, with a slightly detuned second string."""
    t = np.arange(round(4 * BEAT * RATE)) / RATE
    phase = 2 * np.pi * 440 * 2 ** ((note - 69) / 12) * t
    tone = 0.68 * np.sin(phase) + 0.32 * np.sin(phase * 1.002)
    tone += (0.27 * np.sin(2.001 * phase) + 0.1 * np.sin(3.004 * phase)) * np.exp(
        -4 * t
    )
    envelope = (1 - np.exp(-120 * t)) * np.exp(-1.65 * t)
    envelope[-2400:] *= np.linspace(1, 0, 2400)
    return (tone * envelope).astype(np.float32)


def score(track, duration):
    for bar, start in enumerate(np.arange(0, duration, 4 * BEAT)):
        chord = CHORDS[bar % len(CHORDS)]
        # Alternate the direction of the broken chord, leaving room for speech.
        voices = (0, 1, 3, 2, 1) if bar % 2 == 0 else (0, 2, 1, 3, 2)
        for voice, beat in zip(voices, (0, 0.09, 1, 1.55, 2.5), strict=True):
            at = start + beat * BEAT
            if at >= duration - 0.45:
                break
            pan = (0, -0.28, 0.25, 0.1)[voice]
            volume = (0.095, 0.073, 0.063, 0.056)[voice]
            note = key(chord[voice])
            place(track, at, note, volume, pan)
            place(track, at + 0.75 * BEAT, note, volume * 0.16, -pan)
    # A brief tonic landing, even when the last bar is incomplete.
    end = max(0, duration - 1.1)
    place(track, end, key(62), 0.052, -0.15)
    place(track, end + 0.09, key(69), 0.036, 0.15)


def effects(track, clips):
    rng = np.random.default_rng(712)
    for clip in clips:
        start, end = clip["start"], clip["end"]
        at = start + (end - start) * clip.get("at", 0.5)
        sound = clip.get("sound", "none")
        if sound == "tap":
            t = np.arange(round(0.13 * RATE)) / RATE
            wood = np.sin(2 * np.pi * (585 - 520 * t) * t) + 0.34 * np.sin(
                2 * np.pi * 1380 * t
            )
            place(track, at, wood * np.exp(-58 * t), 0.079)
        elif sound == "chime":
            place(track, at, key(81), 0.052, -0.18)
            place(track, at + 0.12, key(86), 0.04, 0.18)
        elif sound == "swoosh":
            t = np.linspace(0, 1, round(0.36 * RATE))
            band = signal.butter(
                2, [240, 2500], btype="bandpass", fs=RATE, output="sos"
            )
            air = signal.sosfilt(band, rng.normal(size=len(t))) * np.sin(np.pi * t) ** 2
            # The rush of air peaks on the action, with 180 ms of anticipation.
            place(track, at - 0.18, air, 0.038, 0.6 * t - 0.3)
        elif sound != "none":
            raise ValueError(f"Unknown sound cue: {sound!r}")


def write(folder: Path, timeline: dict):
    duration = timeline["duration"]
    track = np.zeros((round(duration * RATE), 2), dtype=np.float32)
    for name, limit in (("music", 0.10), ("foley", 0.045)):
        track.fill(0)
        if name == "music":
            score(track, duration)
        else:
            effects(track, timeline["clips"])
        # Leave peak headroom for the dialogue and its short room reflections.
        np.tanh(track / limit, out=track)
        track *= limit
        fade = min(len(track), round((0.45 if name == "music" else 0.025) * RATE))
        track[-fade:] *= np.linspace(1, 0, fade)[:, None]
        sf.write(folder / f"{name}.wav", track, RATE, subtype="PCM_24")


if __name__ == "__main__":
    write(Path.cwd(), json.loads(Path("times.json").read_text(encoding="utf-8")))
