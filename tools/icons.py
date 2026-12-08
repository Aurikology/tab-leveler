"""Draws the toolbar icons into extension/icons/: three level bars evened out to one line.

Run: py -3 tools/icons.py
"""
import pathlib

from PIL import Image, ImageDraw

OUT = pathlib.Path(__file__).resolve().parent.parent / "extension" / "icons"
OUT.mkdir(parents=True, exist_ok=True)
C1, C2 = (245, 158, 11), (219, 39, 119)


def icon(size: int) -> Image.Image:
    s = 8  # supersample, then shrink for clean edges
    W = size * s
    grad = Image.new("RGBA", (W, W))
    px = grad.load()
    for x in range(W):
        t = x / (W - 1)
        c = tuple(round(C1[i] + (C2[i] - C1[i]) * t) for i in range(3)) + (255,)
        for y in range(W):
            px[x, y] = c
    mask = Image.new("L", (W, W), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, W - 1, W - 1), radius=W * 0.22, fill=255)
    img = Image.new("RGBA", (W, W), (0, 0, 0, 0))
    img.paste(grad, (0, 0), mask)
    d = ImageDraw.Draw(img)
    bar_w, gap = W * 0.16, W * 0.09
    x0 = (W - (3 * bar_w + 2 * gap)) / 2
    level = W * 0.40  # the even line all bars reach
    for i in range(3):
        x = x0 + i * (bar_w + gap)
        d.rounded_rectangle((x, level, x + bar_w, W * 0.80), radius=bar_w * 0.3, fill=(255, 255, 255, 255))
    d.rounded_rectangle((x0 - gap * 0.6, level - W * 0.075, W - x0 + gap * 0.6, level - W * 0.035),
                        radius=W * 0.02, fill=(255, 255, 255, 235))
    return img.resize((size, size), Image.LANCZOS)


for size in (16, 32, 48, 128):
    icon(size).save(OUT / f"{size}.png", optimize=True)
    print(f"icons/{size}.png")
