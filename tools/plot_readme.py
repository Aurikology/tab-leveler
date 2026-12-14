#!/usr/bin/env python3
"""README chart: what the C++ leveler does to a fixed 30 s test programme.

  docs/data/level-trace.csv     output of dsp/tests/trace.cpp (every 100 ms: input and output
                                momentary loudness, leveler gain)
  docs/img/level-{light,dark}.svg

Rebuild the CSV:  g++ -std=c++17 -O2 -Idsp/include dsp/src/leveler.cpp dsp/tests/trace.cpp -o trace
                  ./trace > docs/data/level-trace.csv
usage: python tools/plot_readme.py [--preview DIR]      (needs matplotlib)
"""
import csv
import math
import sys
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
CSV = ROOT / "docs" / "data" / "level-trace.csv"
OUT = ROOT / "docs" / "img"
TARGET = -18.0
FLOOR = -50.0  # below the leveler's gate: drawn as a gap, not a cliff
SEGMENTS = [(0, 10, "quiet talk video"), (10, 16, "loud ad"), (16, 26, "music"), (26, 30, "silence")]
MODES = {
    "light": dict(ink="#191919", ink2="#666666", grid="#e7e7e7", accent="#257de0", rest="#a3a3a3",
                  band="#f3f3f3", bg="#ffffff"),
    "dark": dict(ink="#efefef", ink2="#9c9c9c", grid="#303030", accent="#338ced", rest="#7a7a7a",
                 band="#161b22", bg="#0d1117"),
}


def load():
    t, inp, out = [], [], []
    with CSV.open() as f:
        for row in csv.DictReader(f):
            t.append(float(row["t_s"]))
            i, o = float(row["in_momentary_lufs"]), float(row["out_momentary_lufs"])
            inp.append(i if i > FLOOR else math.nan)
            out.append(o if o > FLOOR else math.nan)
    return t, inp, out


def draw(mode, c, data, preview):
    t, inp, out = data
    fig, ax = plt.subplots(figsize=(9, 3.4))
    ax.set_facecolor("none")
    for i, (a, b, name) in enumerate(SEGMENTS):
        if i % 2:
            ax.axvspan(a, b, color=c["band"], zorder=0, linewidth=0)
        ax.text((a + b) / 2, -2.5, name, ha="center", va="top", fontsize=9, color=c["ink2"])
    ax.axhline(TARGET, color=c["ink2"], linewidth=1, linestyle=(0, (4, 3)))
    ax.text(29.8, TARGET + 0.8, "target -18 LUFS", ha="right", va="bottom", fontsize=9, color=c["ink2"])
    ax.plot(t, inp, color=c["rest"], linewidth=2, label="tab audio in")
    ax.plot(t, out, color=c["accent"], linewidth=2.2, label="after Tab Leveler")
    ax.set_xlim(0, 30)
    ax.set_ylim(-45, 0)
    ax.set_xlabel("seconds", color=c["ink2"], fontsize=10)
    ax.set_ylabel("loudness (LUFS, 400 ms)", color=c["ink2"], fontsize=10)
    for s in ("top", "right"):
        ax.spines[s].set_visible(False)
    for s in ("left", "bottom"):
        ax.spines[s].set_color(c["grid"])
    ax.tick_params(colors=c["ink2"], length=0, labelsize=9.5)
    ax.yaxis.grid(True, color=c["grid"], linewidth=0.8)
    ax.set_axisbelow(True)
    leg = ax.legend(loc="lower right", frameon=False, fontsize=9.5, ncol=2)
    for txt in leg.get_texts():
        txt.set_color(c["ink"])
    fig.suptitle("A loud ad is brought down to the target; quiet talk is lifted, capped at +12 dB",
                 x=0.01, ha="left", color=c["ink"], fontsize=12, fontweight="bold")
    fig.text(0.01, 0.875, "the C++ DSP core on a synthetic 30 s test programme (dsp/tests/trace.cpp), "
             "measured every 100 ms by a BS.1770 meter", color=c["ink2"], fontsize=9)
    fig.tight_layout(rect=(0, 0, 1, 0.87))
    kw = dict(bbox_inches="tight", pad_inches=0.1)
    fig.savefig(OUT / f"level-{mode}.svg", transparent=True, **kw)
    if preview:
        fig.savefig(Path(preview) / f"level-{mode}.png", dpi=110, facecolor=c["bg"], **kw)
    plt.close(fig)


def main():
    preview = sys.argv[sys.argv.index("--preview") + 1] if "--preview" in sys.argv else None
    OUT.mkdir(parents=True, exist_ok=True)
    plt.rcParams["svg.fonttype"] = "path"  # text as outlines: same look on every viewer's OS
    plt.rcParams["font.family"] = "DejaVu Sans"
    data = load()
    for mode, c in MODES.items():
        draw(mode, c, data, preview)


if __name__ == "__main__":
    main()
