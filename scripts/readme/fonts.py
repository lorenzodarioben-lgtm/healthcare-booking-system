"""The site's two typefaces, unpacked for drawing.   python fonts.py <folder>

Needs fonttools and brotli. Sizes and weights are pinned where the site pins them.
"""
import sys
from pathlib import Path

from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

out = Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)
fonts = Path(__file__).resolve().parents[2] / "frontend/public/fonts"
for file in sorted(fonts.glob("*.woff2")):
    f = TTFont(file)
    axes = {a.axisTag: (a.minValue, a.defaultValue, a.maxValue) for a in f["fvar"].axes} if "fvar" in f else {}
    print(file.name, axes, len(f.getGlyphOrder()), "glyphs")
    f.flavor = None
    for weight in (500, 600) if "wght" in axes else (0,):
        g = TTFont(file)
        g.flavor = None
        if weight:
            g = instantiateVariableFont(g, {"wght": min(max(weight, axes["wght"][0]), axes["wght"][2])})
        g.save(out / f"{file.stem}{'-' + str(weight) if weight else ''}.ttf")
