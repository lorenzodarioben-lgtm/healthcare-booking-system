"""Writes moving AVIF pictures one frame at a time, so a long film never has to fit in memory."""
import numpy as np
from PIL import _avif


class Avif:
    def __init__(self, path, size, fps, quality, speed=5):
        self.path, self.fps, self.count, self.shown = path, fps, 0, 0
        self.last, self.owed = None, 0
        # Limited chroma, two tile columns: any laptop can unpack it on more than one core.
        self.enc = _avif.AvifEncoder(size, "4:2:0", quality, speed, 8, "auto", "full", 0, 1, False, False, b"", b"", 1, b"", None)
        self.size = size

    def _flush(self):
        if self.last is not None:
            self.enc.add(self.last, self.owed, self.size, "RGB", False)
            self.count += 1

    def add(self, picture, extra_ms=0):
        """A picture that repeats becomes one that lasts longer, so a pause costs nothing to play."""
        data = np.ascontiguousarray(picture).tobytes()
        start, self.shown = self.shown, self.shown + 1
        lasts = round((start + 1) * 1000 / self.fps) - round(start * 1000 / self.fps) + extra_ms
        if data == self.last:
            self.owed += lasts
            return
        self._flush()
        self.last, self.owed = data, lasts

    def close(self):
        self._flush()
        data = self.enc.finish()
        self.path.write_bytes(data)
        print(self.path.name, self.count, "pictures", round(len(data) / 1024), "kB")


def steady(limit):
    """Keeps a pixel as it was until it really changes, so grain neither shimmers nor costs bytes."""
    import cv2

    last = None

    def hold(a):
        nonlocal last
        if last is not None:
            moved = (np.abs(a.astype(np.int16) - last).max(-1) > limit).astype(np.uint8)
            moved = cv2.dilate(cv2.medianBlur(moved, 3), np.ones((5, 5), np.uint8))
            a = np.where(moved[..., None] > 0, a, last)
        last = a
        return a

    return hold


def smooth(t):
    t = min(max(t, 0), 1)
    return t * t * t * (t * (6 * t - 15) + 10)
