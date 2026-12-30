"""Presses numbered pictures into one looping AVIF and a still of it.

python press.py <folder> <name> <width> <quality> [still frame] [speed]

Two pictures at a time become one, thirty a second. Each was already open for most of its sixtieth,
so the pair reads as ordinary motion blur. Sixty a second is lovely on a quiet computer, but a
browser unpacks these without help from the graphics card, and on a busy one it falls behind.
"""
import sys
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

from moving import Avif

folder, name, width, quality = Path(sys.argv[1]), sys.argv[2], int(sys.argv[3]), int(sys.argv[4])
still = int(sys.argv[5]) if len(sys.argv) > 5 else 0
speed = int(sys.argv[6]) if len(sys.argv) > 6 else 5
media = Path(__file__).resolve().parents[2] / "docs/media"
media.mkdir(parents=True, exist_ok=True)
files = sorted(folder.glob("*.png"))
avif = None


def fit(f):
    a = cv2.imread(str(f))
    h = round(a.shape[0] * width / a.shape[1] / 2) * 2
    return cv2.resize(a, (width, h), interpolation=cv2.INTER_AREA)[..., ::-1]


for i in range(0, len(files) - 1, 2):
    a = ((fit(files[i]).astype(np.uint16) + fit(files[i + 1]) + 1) // 2).astype(np.uint8)
    # GitHub's dark page, nudged so that it is still that colour after compression.
    a = np.where((a == (13, 17, 23)).all(-1, keepdims=True), np.uint8((12, 16, 23)), a)
    avif = avif or Avif(media / f"{name}.avif", (width, a.shape[0]), 30, quality, speed)
    if i == still // 2 * 2:
        Image.fromarray(np.ascontiguousarray(a)).save(media / f"{name}-still.webp", quality=86, method=6)
    avif.add(a)
avif.close()
