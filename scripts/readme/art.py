"""Draws the README's vector pieces: buttons, rulers, the race, the outage and the colonnade.

python art.py <fonts folder>

Lettering is outlined, so nothing depends on a font being installed. Motion is CSS inside each
picture, over transforms and opacity only, and it stops for anyone who asked for less of it. The
resting state is the finished drawing, so a viewer that ignores the CSS still sees all of it.
"""
import json
import re
import sys
from pathlib import Path

import uharfbuzz as hb
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont

here = Path(__file__).resolve().parent
out = here.parents[1] / "docs/media"
out.mkdir(parents=True, exist_ok=True)
data = json.loads((here / "drills/results.json").read_text())

INK, SALT, FOAM, SHALLOWS, WALL, DEEP = "#0e2a33", "#f4f6f2", "#e6edeb", "#cbdee1", "#a4b8be", "#17505e"
SAND, GORSE, NIGHT, MUTED = "#e8e0d0", "#f3c12f", "#0a1d26", "#486067"
SUNS = ["#f3c12f", "#face4a", "#f78e4e", "#faf4de"]
NAMES = ["First light", "Midday", "Evening", "Moonlight"]


class Face:
    def __init__(self, file):
        self.font = TTFont(file)
        self.glyphs = self.font.getGlyphSet()
        self.order = self.font.getGlyphOrder()
        self.em = self.font["head"].unitsPerEm
        self.hb = hb.Font(hb.Face(hb.Blob.from_file_path(str(file))))

    def shape(self, text, size, track=0.0, tabular=False):
        buf = hb.Buffer()
        buf.add_str(text)
        buf.guess_segment_properties()
        hb.shape(self.hb, buf, {"kern": True, "liga": True, "lnum": True, "tnum": tabular})
        k, x, found = size / self.em, 0.0, []
        for info, pos in zip(buf.glyph_infos, buf.glyph_positions):
            found.append((self.order[info.codepoint], x + pos.x_offset * k, pos.y_offset * k))
            x += pos.x_advance * k + track * size
        return found, x - track * size

    def path(self, text, size, x=0, y=0, anchor="start", track=0.0, digits=1):
        found, wide = self.shape(text, size, track)
        x -= {"start": 0, "middle": wide / 2, "end": wide}[anchor]
        k = size / self.em
        pen = SVGPathPen(self.glyphs, ntos=lambda v: f"{v:.{digits}f}".rstrip("0").rstrip(".") if digits else str(round(v)))
        for name, dx, dy in found:
            self.glyphs[name].draw(TransformPen(pen, (k, 0, 0, -k, x + dx, y - dy)))
        return pen.getCommands()

    def wide(self, text, size, track=0.0):
        return self.shape(text, size, track)[1]


fonts = Path(sys.argv[1])
SIGN, HAND, BOLD = Face(fonts / "caslon-condensed-500.ttf"), Face(fonts / "hanken-500.ttf"), Face(fonts / "hanken-600.ttf")
sign = lambda text, size, x, y, fill, anchor="start", extra="": f'<path fill="{fill}" d="{SIGN.path(text, size, x, y, anchor, -0.02 if size > 30 else -0.008)}"{extra}/>'
hand = lambda text, size, x, y, fill, anchor="start", extra="", bold=False: f'<path fill="{fill}" d="{(BOLD if bold else HAND).path(text, size, x, y, anchor)}"{extra}/>'

CALM = "@media(prefers-reduced-motion:reduce){*{animation:none!important}}"


def save(name, w, h, body, css="", title="", defs="", still=False):
    text = f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}" role="img" aria-label="{title}"><style>{css}{CALM if css else ""}</style>{f"<defs>{defs}</defs>" if defs else ""}{body}</svg>'
    (out / name).write_text(text, encoding="utf8", newline="\n")
    if still:  # For anyone who asked for less motion, where an image cannot hear it for itself.
        rest = "".join(re.findall(r"\.[a-z]\{transform:translate[^;}]*[;}]", css)).replace(";", "}")
        flat = re.sub(r"<style>.*?</style>", f"<style>{rest}</style>", text)
        (out / name.replace(".svg", "-still.svg")).write_text(flat, encoding="utf8", newline="\n")
    print(name, f"{len(text) / 1024:.1f} kB")


n1 = lambda v: f"{v:.1f}".rstrip("0").rstrip(".")
MARK = "M0 44V17a17 17 0 0 1 34 0v27ZM10 25.4a7 7 0 0 1 14 0ZM5 28.4v2.3h24v-2.3Zm4.5 5.6v2.3h15V34Zm4.5 5.4v2.3h6v-2.3Z"


# Buttons, shaped like the site's: square where you start, round where you leave.
def button(name, words, icon, strong):
    size, H = 25, 72
    w = 312
    for theme in ("light", "dark"):
        dark = theme == "dark"
        fill, ink = (SALT, INK) if dark else (INK, SALT)
        line = ""
        if not strong:
            ink = SALT if dark else INK
            fill, line = "none", f' stroke="{ink}" stroke-width="2" stroke-opacity=".55"'
        r = H / 2 - 2
        box = f'<path d="M6 2H{w - 2 - r}a{r} {r} 0 0 1 0 {2 * r}H6a4 4 0 0 1-4-4V6a4 4 0 0 1 4-4Z" fill="{fill}"{line}/>'
        x = w - 62
        css = ""
        if icon == "door":  # An arch with the sun coming up behind its sill.
            css = "@keyframes up{0%,18%{transform:translateY(9px)}34%,84%{transform:none}100%{transform:translateY(9px)}}.s{animation:up 8s cubic-bezier(.3,0,.2,1) infinite}"
            pic = f'<clipPath id="d"><path d="M{x + 3} 41V31a9 9 0 0 1 18 0v10Z"/></clipPath><g clip-path="url(#d)"><circle class="s" cx="{x + 12}" cy="41" r="6" fill="{GORSE}"/></g><path d="M{x} 50V31a12 12 0 0 1 24 0v19ZM{x} 41h24" fill="none" stroke="{ink}" stroke-width="2.4" stroke-linejoin="round"/>'
        elif icon == "play":
            css = "@keyframes go{0%,60%,100%{transform:none}72%{transform:translateX(4px)}}.s{animation:go 5s cubic-bezier(.3,0,.2,1) infinite}"
            pic = f'<path class="s" d="M{x + 5} 25.5v21l17-10.5Z" fill="{GORSE if dark else "#e0aa12"}" stroke="{ink}" stroke-width="2.4" stroke-linejoin="round"/>'
        else:  # Two dots run for one place.
            css = "@keyframes a{0%,20%{transform:none}50%,88%{transform:translateX(17px)}100%{transform:none}}@keyframes b{0%,20%{transform:none}50%,88%{transform:translateX(7px)}100%{transform:none}}.a{animation:a 5s cubic-bezier(.3,0,.2,1) infinite}.b{animation:b 5s cubic-bezier(.3,0,.2,1) infinite}"
            pic = f'<path d="M{x + 27} 22v28" stroke="{ink}" stroke-width="2.4" stroke-linecap="round"/><circle class="a" cx="{x}" cy="29" r="5" fill="{GORSE if dark else "#e0aa12"}"/><circle class="b" cx="{x}" cy="43" r="4" fill="none" stroke="{ink}" stroke-width="2.2"/>'
        save(f"{name}-{theme}.svg", w, H, box + hand(words, size, 32, H / 2 + size * 0.35, ink, bold=True) + pic, css, words)


button("open", "Open the clinic", "door", True)
button("film-button", "Watch the film", "play", False)
button("race-button", "See the race", "race", False)


# The ruler that divides the page. Its sun is a little further along each time.
def ruler(k):
    W, H, L, R, Y, G = 1280, 74, 10, 1270, 24, 19
    for theme in ("light", "dark"):
        dark = theme == "dark"
        line, words = (WALL, SALT) if dark else (MUTED, INK)
        x = L + (R - L) * k / 3
        x = min(max(x, L + 14), R - 14)
        part = [f"M{L} {Y}H{n1(x - G)}" if x - G > L else "", f"M{n1(x + G)} {Y}H{R}" if x + G < R else ""]
        ticks = []
        for i in range(43):
            at = L + (R - L) * i / 42
            if abs(at - x) < G:
                continue
            tall = (3.6 if i % 14 else 7) * (1 + 0.9 * max(0, 1 - abs(at - x) / 100) ** 2)
            ticks.append((at, tall, i % 14 == 0))
        # The marks lift as the light passes over them.
        near = sorted(ticks, key=lambda t: abs(t[0] - x))
        css = "@keyframes w{0%,30%,100%{transform:none}12%{transform:scaleY(1.9)}}.t{transform-origin:0 24px;animation:w 9s cubic-bezier(.3,0,.2,1) infinite}@keyframes g{0%,30%,100%{opacity:.16;transform:none}12%{opacity:.42;transform:scale(1.35)}}.g{animation:g 9s cubic-bezier(.3,0,.2,1) infinite;transform-origin:HEREpx 24px}".replace("HERE", n1(x))
        waves = {}
        for at, tall, big in near:
            waves.setdefault(min(11, int(abs(at - x) / 100)), []).append(f"M{n1(at)} {n1(Y - tall)}V{n1(Y + tall)}")
        marks = "".join(f'<path class="t" style="animation-delay:{w * 0.11:.2f}s" d="{"".join(d)}"/>' for w, d in waves.items())
        sun = f'<circle class="g" cx="{n1(x)}" cy="{Y}" r="15" fill="{SUNS[k] if dark or k < 3 else "#c8d2d4"}" opacity=".16"/>'
        if k < 3:
            sun += f'<circle cx="{n1(x)}" cy="{Y}" r="10.5" fill="{SUNS[k]}"/>'
        else:
            moon = f"M{n1(x + 4.1)} {n1(Y - 9.7)}a10.5 10.5 0 1 0 5.6 13.9A9.6 9.6 0 0 1 {n1(x + 4.1)} {n1(Y - 9.7)}Z"
            sun += f'<path d="{moon}" fill="{SUNS[3] if dark else DEEP}"/>'
        names = "".join(sign(name, 25, [L, L + (R - L) / 3, L + (R - L) * 2 / 3, R][i], 64, words, ["start", "middle", "middle", "end"][i], "" if i == k else ' opacity=".5"') for i, name in enumerate(NAMES))
        save(f"rule-{k + 1}-{theme}.svg", W, H, f'<g fill="none" stroke="{line}" stroke-width="1.3"><path opacity=".75" d="{"".join(part)}"/><g opacity=".9">{marks}</g></g>{sun}{names}', css, NAMES[k])


for k in range(4):
    ruler(k)


# A thousand requests for one half-hour. Every dash on the water is one refusal, laid down from the
# horizon to the shore in the order they were answered. The one that got the time is the sun.
def race():
    W, H, SKY, X = 1280, 660, 300, 640
    s = data["stampede"]
    told = [(n, ms) for n, ms, status in s["timeline"] if status == 409]
    first, last = min(ms for _, ms in told), max(ms for _, ms in told)
    ranked = sorted(told, key=lambda r: r[1])
    GROUPS = 30
    groups = [{"pale": [], "gold": []} for _ in range(GROUPS)]
    for i, (n, ms) in enumerate(ranked):
        d = (i + 0.5) / len(ranked)
        y = SKY + 7 + (H - SKY - 26) * d**1.5
        # Spread by the golden ratio: no two neighbours close together, and no pattern to read into it.
        x = 26 + (W - 52) * ((i * 0.6180339887) % 1)
        half = (3.4 + 12 * d) * (0.75 + 0.4 * ((n * 7919) % 97) / 97)
        column = 60 + 190 * d
        lit = abs(x - X) < column * (0.55 + 0.45 * ((n * 104729) % 89) / 89)
        g = groups[min(GROUPS - 1, i * GROUPS // len(ranked))]
        g["gold" if lit else "pale"].append((x, y, half, d))
    css = (
        "@keyframes f{0%,96%{opacity:1}98.5%,99%{opacity:0}100%{opacity:0}}@keyframes i{0%{opacity:0}5%,96%{opacity:1}98.5%,100%{opacity:0}}"
        "@keyframes r{0%,3%{transform:translateY(112px)}15%,100%{transform:none}}@keyframes h{0%,5%{opacity:0}17%,96%{opacity:1}99%,100%{opacity:0}}"
        ".s{animation:r 16s cubic-bezier(.2,.7,.2,1) infinite}.h{animation:h 16s linear infinite}"
        "@keyframes t{0%,100%{opacity:1}50%{opacity:.62}}"
    )
    TOTAL = 16
    body = []
    for k, g in enumerate(groups):
        # Each band of water arrives when its answers did, eight times slower than it happened.
        at = 2.3 + 5.2 * (sorted(ms for _, ms in ranked)[k * len(ranked) // GROUPS] - first) / (last - first)
        a, b = at / TOTAL * 100, min(95.5, (at + 0.9) / TOTAL * 100)
        css += f"@keyframes g{k}{{0%,{a:.1f}%{{opacity:0}}{b:.1f}%,96%{{opacity:1}}99%,100%{{opacity:0}}}}.g{k}{{animation:g{k} {TOTAL}s linear infinite}}"
        parts = []
        for kind, colour in (("pale", "#dbe6ea"), ("gold", "#ffbf83")):
            if g[kind]:
                wide = 1.3 + 2.5 * sum(p[3] for p in g[kind]) / len(g[kind])
                parts.append(f'<path stroke="{colour}" stroke-width="{wide:.1f}" opacity="{0.62 if kind == "pale" else 1}" d="{"".join(f"M{n1(x - h)} {n1(y)}h{n1(2 * h)}" for x, y, h, _ in g[kind])}"/>')
        body.append(f'<g class="g{k}">{"".join(parts)}</g>')
    defs = (
        '<linearGradient id="k" x2="0" y2="1"><stop stop-color="#33465f"/><stop offset=".55" stop-color="#6d6f8b"/><stop offset=".86" stop-color="#c08f8a"/><stop offset="1" stop-color="#eab18c"/></linearGradient>'
        '<linearGradient id="w" x2="0" y2="1"><stop stop-color="#7d7a8c"/><stop offset=".1" stop-color="#4f6379"/><stop offset=".5" stop-color="#27465a"/><stop offset="1" stop-color="#122c3a"/></linearGradient>'
        '<radialGradient id="o"><stop stop-color="#ffb679" stop-opacity=".75"/><stop offset=".45" stop-color="#ff9c63" stop-opacity=".24"/><stop offset="1" stop-color="#ff9c63" stop-opacity="0"/></radialGradient>'
        f'<clipPath id="u"><rect width="{W}" height="{SKY}"/></clipPath><clipPath id="c"><rect width="{W}" height="{H}" rx="14"/></clipPath>'
    )
    hills = f'<path fill="#5d6580" d="M0 {SKY}V262c40-6 70-26 118-24 36 2 52-20 92-16 44 4 60 30 104 34 50 5 78 20 126 26 30 4 62 12 96 18ZM{W} {SKY}V270c-50-10-84-6-126-14-40-8-70 6-112 12-52 8-96 22-160 32Z"/>'
    sun = f'<g clip-path="url(#u)"><circle class="h" cx="{X}" cy="{SKY - 22}" r="250" fill="url(#o)"/><circle class="s" cx="{X}" cy="{SKY - 22}" r="64" fill="#ff9a55"/></g>'
    top = sign("One thousand people ask for 4:30 pm", 62, X, 88, SALT, "middle") + hand("One gets it. Each of the 999 dashes on the water is someone told, truthfully, that it has gone.", 23, X, 130, "#dfe3e8", "middle")
    tag = f'<g class="h">{hand("one booked", 22, X, SKY - 104, SALT, "middle", bold=True)}</g>'
    save("race.svg", W, H, f'<g clip-path="url(#c)"><rect width="{W}" height="{SKY + 1}" fill="url(#k)"/>{sun}{hills}<rect y="{SKY}" width="{W}" height="{H - SKY}" fill="url(#w)"/>{"".join(body[:0])}<g fill="none" stroke-linecap="round">{"".join(body)}</g>{top}{tag}</g>', css, "A thousand people ask for 4:30 pm at the same moment. One is booked, drawn as the sun. The other 999 are refused, drawn as glints on the water.", defs, True)


race()


# The message broker goes away for a while. The water is the messages waiting for it.
def outage():
    W, H, L, R, FOOT, HIGH = 1280, 560, 64, 1216, 470, 230
    b = data["blackout"]
    t1 = 98.0
    x = lambda t: L + (R - L) * min(t, t1) / t1
    line = [(p["t"], p["pending"]) for p in b["timeline"] if p["t"] <= t1]
    peak = max(p for _, p in line)
    # A steady reading twice a second, so the shore is smooth and every point is still a measured one.
    step, at, pts = 0.5, 0.0, []
    while at <= t1:
        i = max(k for k, (t, _) in enumerate(line) if t <= at + 1e-6) if line[0][0] <= at else 0
        a, c = line[i], line[min(i + 1, len(line) - 1)]
        k = 0 if c[0] == a[0] else min(1, max(0, (at - a[0]) / (c[0] - a[0])))
        pts.append((at, a[1] + (c[1] - a[1]) * k))
        at += step
    y = lambda v: FOOT - (FOOT - HIGH) * v / peak
    shore = "M" + "L".join(f"{n1(x(t))} {n1(y(v))}" for t, v in pts)
    water = f"M0 {FOOT}L" + shore[1:] + f"L{W} {FOOT}V{H}H0Z"
    off, on = b["marks"]["off"], b["marks"]["starting"]
    TOTAL, FROM, TO = 18, 1.0, 13.0
    pc = lambda s: s / TOTAL * 100
    steps = []
    for i in range(0, len(pts), 3):
        t, v = pts[i]
        steps.append(f"{pc(FROM + (TO - FROM) * t / t1):.2f}%{{transform:translate({n1(x(t))}px,{n1(y(v))}px)}}")
    css = (
        f"@keyframes m{{0%{{transform:translate({L}px,{n1(y(pts[0][1]))}px)}}{''.join(steps)}{pc(17.2):.1f}%,100%{{transform:translate({R}px,{n1(y(pts[-1][1]))}px)}}}}.m{{transform:translate({R}px,{n1(y(pts[-1][1]))}px);animation:m {TOTAL}s linear infinite}}"
        f"@keyframes v{{0%,{pc(FROM):.2f}%{{transform:translateX({-(R - L)}px)}}{pc(TO):.2f}%{{transform:none}}{pc(TO + 0.7):.2f}%,100%{{transform:translateX(64px)}}}}.v{{transform:translateX(64px);animation:v {TOTAL}s linear infinite}}"
        f"@keyframes e{{0%,{pc(16.9):.1f}%{{opacity:1}}{pc(17.6):.1f}%,100%{{opacity:0}}}}.e{{animation:e {TOTAL}s linear infinite}}"
    )
    show = lambda name, t: f"@keyframes {name}{{0%,{pc(FROM + (TO - FROM) * t / t1):.1f}%{{opacity:0}}{pc(FROM + (TO - FROM) * t / t1 + 0.7):.1f}%,100%{{opacity:1}}}}.{name}{{animation:{name} {TOTAL}s linear infinite}}"
    top = max(pts, key=lambda p: p[1])
    css += show("q", top[0] + 3) + show("z", 95.9)
    booked = [t for t, _ in b["bookedAt"]]
    tick = lambda ts, colour, o: f'<path stroke="{colour}" stroke-width="2.2" stroke-linecap="round" opacity="{o}" d="{"".join(f"M{n1(x(t))} 190v18" for t in ts)}"/>'
    out_, in_ = [t for t in booked if not off <= t < on], [t for t in booked if off <= t < on]
    stars = "".join(f'<circle cx="{(i * 397 + 60) % W}" cy="{(i * 151) % 176 + 8}" r="{0.8 + (i % 3) * 0.35:.1f}" fill="{SALT}" opacity="{0.25 + (i % 4) * 0.12:.2f}"/>' for i in range(44) if not ((i * 397 + 60) % W < 1100 and 30 < (i * 151) % 176 + 8 < 172))
    defs = f'<linearGradient id="k" x2="0" y2="1"><stop stop-color="#081922"/><stop offset="1" stop-color="#173a49"/></linearGradient><linearGradient id="w" x2="0" y2="1"><stop stop-color="#4d8794"/><stop offset="1" stop-color="#123c4a"/></linearGradient><clipPath id="c"><rect width="{W}" height="{H}" rx="14"/></clipPath><clipPath id="v"><rect class="v" x="{L - 200}" width="{R - L + 200}" height="{H}"/></clipPath>'
    band = f'<rect x="{n1(x(off))}" y="176" width="{n1(x(on) - x(off))}" height="{FOOT - 176}" fill="{SALT}" opacity=".07"/><path stroke="{SALT}" stroke-opacity=".4" stroke-dasharray="3 6" d="M{n1(x(off))} 176V{FOOT}M{n1(x(on))} 176V{FOOT}"/>' + hand("RabbitMQ is off", 19, (x(off) + x(on)) / 2, 164, SALT, "middle", bold=True)
    clock = "".join(hand(f"{t} s", 17, x(t), FOOT + 62, "#9fc0c8", "middle") + f'<path stroke="#9fc0c8" stroke-opacity=".6" d="M{n1(x(t))} {FOOT + 30}v10"/>' for t in (0, 20, 40, 60, 80))
    peak_tag = f'{sign(f"{peak} messages waiting", 27, x(top[0]) + 20, y(top[1]) + 4, SALT)}'
    empty = hand("all 146 delivered", 19, R + 14, FOOT - 34, SALT, "end", bold=True)
    moon = '<g class="m"><circle r="20" fill="#faf4de" opacity=".16"/><path d="M4.6-10.8a11.7 11.7 0 1 0 6.3 15.5A10.7 10.7 0 0 1 4.6-10.8Z" fill="#faf4de"/></g>'
    body = (
        f'<g clip-path="url(#c)"><rect width="{W}" height="{H}" fill="url(#k)"/>{stars}'
        + sign("The messenger leaves. The clinic stays open", 52, L - 2, 84, SALT)
        + hand("Each mark is a booking, and all 146 went through. The water is messages waiting for the broker to come back.", 20.5, L, 122, "#b5ccd2")
        + band
        + f'<path fill="#0f3341" d="M0 {FOOT}H{W}V{H}H0Z"/>'
        + f'<g class="e"><g clip-path="url(#v)">{tick(out_, "#cfe0e4", 0.75)}{tick(in_, GORSE, 1)}<path d="{water}" fill="url(#w)"/><path d="{shore}" fill="none" stroke="#d7e8ea" stroke-width="2.4" stroke-linejoin="round"/></g><g class="q">{peak_tag}</g><g class="z">{empty}</g>{moon}</g>{clock}</g>'
    )
    save("outage.svg", W, H, body, css, f"RabbitMQ is off for {on - off:.0f} seconds. All 146 bookings are accepted. {peak} messages wait, then every one is delivered.", defs, True)
    print("  booked while off", len(in_), "peak", peak, "off for", round(on - off, 1))


outage()


# One booking walks through the building.
def colonnade():
    W, H, FLOOR = 1280, 470, 300
    rooms = [("Browser", "asks for a time"), ("nginx", "one front door"), ("Booking service", "checks every rule"), ("PostgreSQL", "keeps the diary"), ("RabbitMQ", "carries the news"), ("Worker", "notes it down")]
    wide, step = 116, (W - 116 - 40) / 5
    TOTAL = 12
    stops = [20 + wide / 2 + i * step for i in range(6)]
    for theme in ("light", "dark"):
        dark = theme == "dark"
        ink, soft, wall, sky = (SALT, "#9fb6bd", "#12303c", "#0c222c") if dark else (INK, MUTED, "#dfe9ea", "#eef3f2")
        gold = GORSE if dark else "#edb71c"
        when = [0.3, 1.5, 2.7, 3.9, 6.6, 7.9]
        css = ""
        parts = []
        for i, (cx, (name, job)) in enumerate(zip(stops, rooms)):
            a = when[i]
            css += f"@keyframes l{i}{{0%,{a / TOTAL * 100:.1f}%{{opacity:0}}{(a + 0.5) / TOTAL * 100:.1f}%,88%{{opacity:1}}95%,100%{{opacity:0}}}}.l{i}{{animation:l{i} {TOTAL}s linear infinite}}"
            x0, r = cx - wide / 2, wide / 2
            top = 96 if i != 3 else 60
            arch = f"M{n1(x0)} {FLOOR}V{n1(top + r)}a{r} {r} 0 0 1 {wide} 0V{FLOOR}Z"
            parts.append(f'<path d="{arch}" fill="{sky}"/><path class="l{i}" d="{arch}" fill="url(#g0)"/><path d="{arch}" fill="none" stroke="{ink}" stroke-width="2"/>')
            parts.append(sign(name, 29, cx, FLOOR + 74, ink, "middle") + hand(job, 17.5, cx, FLOOR + 101, soft, "middle"))
        # What PostgreSQL holds once the booking is saved: the visit and, in the same breath, its message.
        cx = stops[3]
        parts.append(f'<g class="l3"><rect x="{cx - 34}" y="172" width="68" height="34" rx="3" fill="{gold}"/>{hand("visit", 17, cx, 194.5, INK, "middle", bold=True)}<rect x="{cx - 34}" y="214" width="68" height="34" rx="3" fill="none" stroke="{gold}" stroke-width="2"/>{hand("message", 14.5, cx, 236, ink, "middle", bold=True)}</g>')
        # Redis looks in through a round window beside the service.
        rx = (stops[2] + stops[3]) / 2
        parts.append(f'<circle cx="{n1(rx)}" cy="98" r="30" fill="{sky}" stroke="{ink}" stroke-width="2"/><path d="M{n1(stops[2] + 47)} 122L{n1(rx - 29)} 106" stroke="{ink}" stroke-width="2" stroke-dasharray="2 6" stroke-linecap="round"/>{sign("Redis", 24, rx, 48, ink, "middle")}<path d="M{n1(rx - 3)} 98h15v6M{n1(rx + 6)} 98v5" fill="none" stroke="{gold}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/><circle cx="{n1(rx - 8)}" cy="98" r="5.5" fill="none" stroke="{gold}" stroke-width="3"/>')
        go = lambda cls, keys: f"@keyframes {cls}{{{keys}}}.{cls}{{animation:{cls} {TOTAL}s cubic-bezier(.45,0,.3,1) infinite}}"
        p = lambda s: f"{s / TOTAL * 100:.1f}%"
        s = stops
        css += go("w", f"0%{{transform:translateX({n1(s[0])}px);opacity:0}}{p(.3)}{{transform:translateX({n1(s[0])}px);opacity:1}}{p(1.5)}{{transform:translateX({n1(s[1])}px)}}{p(2.7)}{{transform:translateX({n1(s[2])}px)}}{p(3.9)}{{transform:translateX({n1(s[3])}px)}}{p(6.1)}{{transform:translateX({n1(s[0])}px);opacity:1}}{p(10.6)}{{transform:translateX({n1(s[0])}px);opacity:1}}{p(11.2)},100%{{transform:translateX({n1(s[0])}px);opacity:0}}")
        css += go("n", f"0%,{p(5.2)}{{transform:translateX({n1(s[3])}px);opacity:0}}{p(5.5)}{{transform:translateX({n1(s[3])}px);opacity:1}}{p(6.7)}{{transform:translateX({n1(s[4])}px)}}{p(8)}{{transform:translateX({n1(s[5])}px);opacity:1}}{p(10.6)}{{transform:translateX({n1(s[5])}px);opacity:1}}{p(11.2)},100%{{transform:translateX({n1(s[5])}px);opacity:0}}")
        css += f".w{{transform:translateX({n1(s[0])}px)}}.n{{transform:translateX({n1(s[5])}px)}}"
        ticks = "".join(f"M{n1(20 + i * (W - 40) / 60)} {FLOOR + 14}v{8 if i % 12 else 14}" for i in range(61))
        floor = f'<path stroke="{ink}" stroke-width="2" d="M0 {FLOOR}H{W}"/><path stroke="{soft}" stroke-opacity=".7" d="{ticks}"/>'
        walkers = f'<g class="w"><circle cy="{FLOOR - 15}" r="13" fill="{gold}" stroke="{INK}" stroke-width="{0 if dark else 2.4}"/></g><g class="n"><circle cy="{FLOOR - 13}" r="9" fill="{SALT}" stroke="{gold if dark else INK}" stroke-width="{3.4 if dark else 2.4}"/></g>'
        note = lambda words, a, b, y: f'<path fill="none" stroke="{soft}" stroke-width="1.6" d="M{n1(a)} {y - 8}v8H{n1(b)}v-8"/>' + hand(words, 18, (a + b) / 2, y + 27, soft, "middle")
        notes = note("answered as soon as it is saved", s[0], s[3] - 12, FLOOR + 128) + note("sent afterwards, however long that takes", s[3] + 12, s[5], FLOOR + 128)
        dawn = ("#234553", "#5d7480", "#e79a63", "#f6c56b") if dark else ("#bcd5da", "#dbe5e1", "#fbd9a0", "#f6c33f")
        fades = "".join(f'<stop offset="{o}" stop-color="{c}"/>' for o, c in zip((0, 0.45, 0.82, 1), dawn))
        defs = f'<linearGradient id="g0" x2="0" y2="1">{fades}</linearGradient>'
        save(f"rooms-{theme}.svg", W, H, "".join(parts) + floor + walkers + notes, css, "A booking goes from the browser through nginx and the booking service to PostgreSQL, which saves the visit and its message together. The answer returns at once. The message goes on to RabbitMQ and a worker afterwards.", defs, True)


colonnade()
