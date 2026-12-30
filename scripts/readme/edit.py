"""Cuts the footage together. The words sit under the picture, beside a ruler whose sun is the film's own clock.

python edit.py <work> <ffmpeg> film | page [quality] | look <picture number> ...
"""
import json
import os
import subprocess
import sys
from functools import lru_cache
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

from moving import Avif, smooth

work, ffmpeg, mode = Path(sys.argv[1]), sys.argv[2], sys.argv[3]
media = Path(__file__).resolve().parents[2] / "docs/media"
FPS, FADE = 60, 24
page = mode != "film"
W = 1200 if page else 1920
H = W * 9 // 16 // 2 * 2
BAR = round(W * (0.068 if page else 0.056) / 2) * 2
K = W / 1200
reels = {f.parent.name: json.loads(f.read_text()) for f in (work / "film").glob("*/reel.json")}
size = lambda n: len(reels[n]["camera"])
m = lambda n, k: reels[n]["marks"][k]

INK, SALT, MUTED = (14, 42, 51), (244, 246, 242), (150, 178, 187)
SUNS = [(243, 193, 47), (250, 206, 74), (247, 142, 78), (250, 244, 222)]

# reel, first picture, last picture, title, line
if page:
    CUTS = [
        ("booking", m("booking", "day") + 116, m("booking", "chosen") + 40, "Pick an hour", "and see the light it falls in"),
        ("booking", m("booking", "pass") - 34, m("booking", "pass") + 170, "Booked", "with a window that opens at that hour"),
        ("move", 40, m("move", "saved") + 74, "Run the day", "by carrying a visit to a better time"),
        ("observatory", m("observatory", "play") + 72, m("observatory", "play") + 236, "Watch two people", "ask for the same half-hour"),
        ("observatory", m("observatory", "guessed") + 60, m("observatory", "result") + 30, "Watch two people", "ask for the same half-hour"),
        # Last, because it ends on the walk through the arch, which is where the first one begins.
        ("light", 100, m("light", "walk") + 74, "Move the sun", "and the room follows it"),
    ]
else:
    CUTS = [
        ("light", 0, m("light", "walk") + 80, "Move the sun, and the room follows it", "The room is drawn live, from first light to moonlight"),
        ("page", 100, m("page", "team") - 60, "Two weeks, drawn as a tide", "High water is a day with plenty of times"),
        ("page", m("page", "team") - 60, size("page"), "Meet the team", "Six invented clinicians, each with real opening hours in the service"),
        ("booking", 0, m("booking", "review") + 4, "Pick an hour", "The window shows the light that hour falls in"),
        ("booking", m("booking", "review") + 4, size("booking"), "Booked, once", "The pass opens on the same window"),
        ("staff", 0, size("staff"), "Behind the desk, the day is a sentence", "Point at a part of it to find it on the chart"),
        ("move", 0, size("move"), "Carry a visit to a better time", "It refuses a clash, and saves nothing until you say so"),
        ("observatory", 20, size("observatory"), "Two people ask for the same half-hour", "A replay of a real recording from the service"),
        ("last", 0, size("last"), "There’s a chair by the window", "harbour-health.lorenzodarioben.workers.dev"),
    ]


def font(kind, px):
    fits = sorted((work / "fonts").glob("*.ttf"))
    want = [f for f in fits if (("caslon" in f.name.lower() or "sign" in f.name.lower()) == (kind == "sign")) and "italic" not in f.name.lower()]
    want = [f for f in want if f.stem.endswith("500")] or want
    return ImageFont.truetype(str(want[0]), round(px))


Z = 4  # The bar is drawn four times over, then averaged down.
sign, hand = font("sign", (31 if page else 27) * K * Z), font("hand", (17.5 if page else 14.5) * K * Z)


def paint(draw):
    im = Image.new("RGB", (W * Z, BAR * Z), INK)
    draw(ImageDraw.Draw(im))
    return np.asarray(im.resize((W, BAR), Image.LANCZOS)).astype(np.float32)


EDGE = 30 * K * Z
MID = BAR * Z / 2
LONG = 250 * K * Z


def words(title, line):
    def go(d):
        base = MID + sign.size * 0.31
        d.text((EDGE, base), title, font=sign, fill=SALT, anchor="ls")
        d.text((EDGE + sign.getlength(title) + 15 * K * Z, base - 1 * K * Z), line, font=hand, fill=MUTED, anchor="ls")
    return paint(go)


BARS = [words(t, l) for *_, t, l in CUTS]


def rule(n):
    """The ruler alone, on ink, with its sun `n` of the way from first light to moonlight."""
    w = round((LONG / Z + 60 * K) / 2) * 2
    im = Image.new("RGB", (w * Z, BAR * Z), INK)
    d = ImageDraw.Draw(im)
    x0, x1 = 30 * K * Z, w * Z - 30 * K * Z
    sun, gap = x0 + (x1 - x0) * n, 13 * K * Z
    thin = max(1, round(1.1 * K * Z))
    faint = (104, 134, 143)
    if sun - gap > x0:
        d.line((x0, MID, sun - gap, MID), fill=faint, width=thin)
    if sun + gap < x1:
        d.line((sun + gap, MID, x1, MID), fill=faint, width=thin)
    for k in range(25):
        x = x0 + (x1 - x0) * k / 24
        if abs(x - sun) < gap:
            continue
        tall = (3 if k % 8 else 6) * K * Z * (1 + 0.9 * max(0, 1 - abs(x - sun) / (60 * K * Z)) ** 2)
        d.line((x, MID - tall, x, MID + tall), fill=faint, width=thin)
    p = n * 3
    low = min(2, int(p))
    colour = tuple(round(a + (b - a) * (p - low)) for a, b in zip(SUNS[low], SUNS[low + 1]))
    r = 8.5 * K * Z
    d.ellipse((sun - r, MID - r, sun + r, MID + r), fill=colour)
    wane = smooth((p - 2.2) / 0.8)
    if wane > 0:
        # The moon is the sun with a bite out of it.
        bite = Image.new("L", im.size, 0)
        ImageDraw.Draw(bite).ellipse((sun - r, MID - r, sun + r, MID + r), fill=255)
        cx, cy = sun + (2.2 - 1.45 * wane) * r, MID - (0.8 - 0.52 * wane) * r
        other = Image.new("L", im.size, 0)
        ImageDraw.Draw(other).ellipse((cx - r, cy - r, cx + r, cy + r), fill=255)
        im.paste(INK, mask=Image.fromarray(np.minimum(np.asarray(bite), np.asarray(other))))
    return np.asarray(im.resize((w, BAR), Image.LANCZOS)).astype(np.float32)


@lru_cache(maxsize=3)
def raw(reel, f):
    return cv2.imread(str(work / f"film/{reel}/{f:05d}.jpg"), cv2.IMREAD_COLOR)[..., ::-1]


def shot(reel, f):
    a = raw(reel, f)
    cx, cy, zoom = reels[reel]["camera"][f]
    px = a.shape[1] / 1440
    scale = W / 1440 * zoom
    to = scale / px
    # Averaged down first, then placed to a fraction of a pixel, so slow camera moves glide.
    if zoom == 1:
        return cv2.resize(a, (W, H), interpolation=cv2.INTER_AREA).astype(np.float32)
    if to < 0.62:
        a = cv2.resize(a, None, fx=0.5, fy=0.5, interpolation=cv2.INTER_AREA)
        to *= 2
        px /= 2
    soft = max(0.0, (1 / to - 1) * 0.42)
    if soft > 0.15:
        a = cv2.GaussianBlur(a, (0, 0), soft)
    M = np.array([[to, 0, W / 2 - cx * scale + (to - 1) / 2], [0, to, H / 2 - cy * scale + (to - 1) / 2]], np.float32)
    return cv2.warpAffine(a, M, (W, H), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE).astype(np.float32)


# Every cut dissolves into the next. The short film also dissolves back into its own beginning.
plan = []
for i, (reel, a, b, *_) in enumerate(CUTS):
    first = a + (FADE if i or page else 0)
    last = i == len(CUTS) - 1
    plan += [((i, reel, f), None, 0) for f in range(first, b - (0 if last and not page else FADE))]
    if last and not page:
        break
    j = (i + 1) % len(CUTS)
    plan += [((i, reel, b - FADE + k), (j, CUTS[j][0], CUTS[j][1] + k), smooth((k + 1) / (FADE + 1))) for k in range(FADE)]


def picture(n):
    one, two, t = plan[n]
    i, reel, f = one
    top, bar = shot(reel, f), BARS[i]
    if two:
        j, other, g = two
        top = top * (1 - t) + shot(other, g) * t
        # One line of words leaves before the next arrives.
        if CUTS[i][3] != CUTS[j][3]:
            bar = np.array(INK, np.float32) + (bar - INK) * smooth(1 - t * 2.2) + (BARS[j] - INK) * smooth(t * 2.2 - 1.2)
    bar = bar.copy()
    along = n / (len(plan) - 1)
    if page and n > len(plan) - FADE * 2:  # The moon goes down and the sun comes up again.
        back = smooth((n - (len(plan) - FADE * 2)) / (FADE * 2 - 1))
        r = rule(along) * (1 - back) + rule(0) * back
    else:
        r = rule(along)
    bar[:, W - r.shape[1] :] = r
    return np.clip(np.vstack([top, bar]) + 0.5, 0, 255).astype(np.uint8)


if mode == "look":
    for n in sys.argv[4:]:
        n = int(n)
        Image.fromarray(picture(n % len(plan))).save(work / f"look-{n}.png")
    print(len(plan), "pictures", round(len(plan) / FPS, 1), "s")
elif mode == "film":
    media.mkdir(parents=True, exist_ok=True)
    out = media / "harbour-health.mp4"
    master = work / "master.mp4"
    pipe = subprocess.Popen([ffmpeg, "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H + BAR}", "-r", str(FPS), "-i", "-", "-vf", "scale=out_color_matrix=bt709:out_range=tv", "-c:v", "libx264", "-preset", "slow", "-crf", "20", "-threads", "6", "-pix_fmt", "yuv420p", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-g", "120", str(master)], stdin=subprocess.PIPE)
    for n in range(len(plan)):
        pipe.stdin.write(picture(n).tobytes())
    pipe.stdin.close()
    pipe.wait()
    # GitHub's own player turns away anything much over nine megabytes, so the size is chosen first and the quality follows.
    rate = round(9.3e6 * 8 / (len(plan) / FPS) / 1000)
    for go, end in ((1, ["-f", "null", os.devnull]), (2, ["-movflags", "+faststart", str(out)])):
        subprocess.run([ffmpeg, "-v", "error", "-y", "-i", str(master), "-c:v", "libx264", "-preset", "slower", "-b:v", f"{rate}k", "-threads", "6", "-pix_fmt", "yuv420p", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-g", "300", "-pass", str(go), "-passlogfile", str(work / "passes"), "-an", *end], check=True)
    print(out.name, round(len(plan) / FPS, 1), "s", round(out.stat().st_size / 1e6, 2), "MB")
else:
    media.mkdir(parents=True, exist_ok=True)
    # Every other picture: a browser unpacks this by itself, so it gets thirty a second to keep up with.
    avif = Avif(media / "film.avif", (W, H + BAR), FPS // 2, int(sys.argv[4]) if len(sys.argv) > 4 else 46, 6)
    for n in range(0, len(plan), 2):
        a = picture(n)
        if n == 30:
            Image.fromarray(a).save(media / "film-still.webp", quality=84, method=6)
        avif.add(a)
    avif.close()
    print(round(avif.shown / (FPS // 2), 1), "s")
