"""Finishes the README's last picture: the set by moonlight, with the site's closing words beside it.

python close.py <dark render folder> <light render folder> <fonts folder>
"""
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

media = Path(__file__).resolve().parents[2] / "docs/media"
fonts = Path(sys.argv[3])
Z = 4
for theme, folder, ink in (("dark", sys.argv[1], (244, 246, 242)), ("light", sys.argv[2], (14, 42, 51))):
    im = Image.open(Path(folder) / "00000.png").convert("RGB")
    W, H = im.size
    sign = ImageFont.truetype(str(fonts / "caslon-condensed-500.ttf"), 66 * Z)
    words = Image.new("L", (460 * Z, 170 * Z), 0)
    d = ImageDraw.Draw(words)
    for k, line in enumerate(("There’s a chair", "by the window")):
        x = 6 * Z
        for a, b in zip(line, line[1:] + " "):  # Set a little tight, as on the site.
            d.text((x, (64 + k * 66) * Z), a, font=sign, fill=255, anchor="ls")
            x += sign.getlength(a + b) - sign.getlength(b) - 0.022 * sign.size
    words = words.resize((460, 170), Image.LANCZOS)
    im.paste(ink, (W - 424, 56), words)
    out = media / f"close-{theme}.webp"
    im.save(out, quality=88, method=6)
    print(out.name, im.size, im.getpixel((W - 4, H - 4)), round(out.stat().st_size / 1024), "kB", Image.open(out).convert("RGB").getpixel((W - 4, H - 4)))
