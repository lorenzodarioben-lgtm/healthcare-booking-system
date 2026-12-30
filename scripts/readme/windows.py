"""Cuts the four renders of the doorway into arches and writes each light's name beneath.

python windows.py <renders> <fonts folder>
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont

renders, fonts = Path(sys.argv[1]), Path(sys.argv[2])
media = Path(__file__).resolve().parents[2] / "docs/media"
W, PAD, Z = 440, 12, 4
A = W - PAD * 2
TALL = round(A * 700 / 540)
FOOT = 58
names = {"early": "First light", "noon": "Midday", "dusk": "Evening", "night": "Moonlight"}
sign = ImageFont.truetype(str(fonts / "caslon-condensed-500.ttf"), 39 * Z)


def shape(inset):
    m = Image.new("L", (W * Z, (TALL + PAD * 2) * Z), 0)
    d = ImageDraw.Draw(m)
    l, r, t, b = (PAD - inset) * Z, (W - PAD + inset) * Z, (PAD - inset) * Z, (TALL + PAD + inset) * Z
    d.ellipse((l, t, r, t + r - l), fill=255)
    d.rectangle((l, t + (r - l) / 2, r, b), fill=255)
    return np.asarray(m.resize((W, TALL + PAD * 2), Image.LANCZOS)).astype(np.float32) / 255


glass, inner, outer = shape(0), shape(6), shape(8)
for i, (key, name) in enumerate(names.items()):
    view = Image.open(renders / f"{i:05d}.png").convert("RGB").resize((A, TALL), Image.LANCZOS)
    for theme, ink in (("light", (14, 42, 51)), ("dark", (244, 246, 242))):
        whole = np.zeros((TALL + PAD * 2 + FOOT, W, 4), np.float32)
        ring = np.clip(outer - inner, 0, 1)
        pic = np.zeros((TALL + PAD * 2, W, 3), np.float32) + ink
        pic[PAD : PAD + TALL, PAD : PAD + A] = np.asarray(view)
        whole[: TALL + PAD * 2, :, :3] = np.where(glass[..., None] > 0, pic, ink)
        whole[: TALL + PAD * 2, :, 3] = np.maximum(glass, ring) * 255
        text = Image.new("L", (W * Z, FOOT * Z), 0)
        ImageDraw.Draw(text).text((W * Z / 2, 40 * Z), name, font=sign, fill=255, anchor="ms")
        whole[TALL + PAD * 2 :, :, :3] = ink
        whole[TALL + PAD * 2 :, :, 3] = np.asarray(text.resize((W, FOOT), Image.LANCZOS))
        out = media / f"light-{key}-{theme}.webp"
        Image.fromarray(np.clip(whole + 0.5, 0, 255).astype(np.uint8), "RGBA").save(out, quality=84, method=6)
        print(out.name, round(out.stat().st_size / 1024), "kB")
