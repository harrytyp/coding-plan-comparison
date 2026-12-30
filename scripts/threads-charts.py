#!/usr/bin/env python3
"""Threads-Graphposter (Balken) fuer vibeplan.cc, 1080x1350.

Quellen: public/data/latest.json und die Anbieterseiten (Werte in den Kommentaren).
Aufruf: python3 scripts/threads-charts.py
"""
import json
import statistics
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
DATA = json.loads((ROOT / "public/data/latest.json").read_text(encoding="utf-8"))
OUT = ROOT / "docs/threads"
OUT.mkdir(parents=True, exist_ok=True)

W, H = 1080, 1350
BG, INK, MUTED, MINT, LINE, DIM = "#05070A", "#F5F7F5", "#8A9BA8", "#6EE7C7", "#1B242E", "#3A4A5A"
DATE = DATA["generatedAt"][:10]

COND = "/opt/data/home/.fonts/BarlowCondensed-Medium.ttf"
SANS = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
SANS_B = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
MONO = "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf"


def font(p, s):
    return ImageFont.truetype(p, s)


def wrap(d, text, fnt, max_w):
    out, cur = [], ""
    for w in text.split():
        t = (cur + " " + w).strip()
        if d.textlength(t, font=fnt) <= max_w:
            cur = t
        else:
            out.append(cur)
            cur = w
    if cur:
        out.append(cur)
    return out


def base(title_lines, kicker):
    img = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(img)
    d.text((72, 78), kicker.upper(), font=font(MONO, 28), fill=MINT)
    y = 140
    f = font(COND, 132)
    for ln in title_lines:
        d.text((72, y), ln, font=f, fill=INK)
        y += 124
    return img, d, y + 24


def footer(d, note=None):
    d.line([(72, H - 132), (W - 72, H - 132)], fill=LINE, width=2)
    d.text((72, H - 100), "vibeplan.cc", font=font(SANS_B, 34), fill=INK)
    d.text((W - 72, H - 96), DATE, font=font(MONO, 26), fill=MUTED, anchor="ra")
    if note:
        d.text((72, H - 190), note, font=font(SANS, 25), fill=MUTED)


def hbars(d, items, y, max_val, unit="", label_size=36, bar_h=42, gap=64, bar_x=72, bar_w=W - 144):
    """items: (label, value, value_text, color, dimmed)"""
    for label, val, vtext, col, dim in items:
        d.text((bar_x, y), label, font=font(SANS, label_size), fill=DIM if dim else INK)
        d.text((bar_x + bar_w, y), vtext, font=font(SANS_B, label_size), fill=DIM if dim else col, anchor="ra")
        by = y + label_size + 14
        d.rounded_rectangle([bar_x, by, bar_x + bar_w, by + bar_h], radius=6, fill=LINE)
        w = max(6, int(bar_w * (val / max_val))) if max_val else 6
        d.rounded_rectangle([bar_x, by, bar_x + w, by + bar_h], radius=6, fill=DIM if dim else col)
        y += label_size + 14 + bar_h + (gap - bar_h)
    return y


# 1) Drei 5-$-Tarife: was drin ist -------------------------------------------------
# Quellen: RouterPlus Pass 125 $ (pausiert), Vercel Token Pass 100 $ auf GLM 5.3 (1x),
# OpenKodo Lite 40 $ (listenpreise). routerplus.com/deepseek-pass, vercel.com/docs/ai-gateway/token-pass,
# openkodo.ai/pricing (gelesen 2026-12-30).
def chart_five_dollar():
    img, d, y = base(["$5 a month.", "What it buys."], "Same price, three answers")
    items = [
        ("RouterPlus Pass", 125, "$125", MINT, True),
        ("Vercel Token Pass (GLM 5.3)", 100, "$100", MINT, False),
        ("OpenKodo Lite", 40, "$40", MINT, False),
    ]
    y2 = hbars(d, items, y + 30, 125, bar_h=54, gap=120, label_size=38)
    d.text((72, y2 + 18), "RouterPlus is paused for new subscribers.", font=font(SANS, 28), fill=MUTED)
    d.text((72, y2 + 80), "Usage allowance in USD per month.", font=font(SANS, 28), fill=MUTED)
    footer(d, "Sources: vendors' pricing pages, 30 Dec 2026")
    img.save(OUT / f"post-chart-5usd-{DATE}.png")


# 2) Vercel Token Pass: Pool 100 $ gilt nicht fuer jedes Modell --------------------
# vercel.com/docs/ai-gateway/token-pass: GLM 5.3 1x, GLM 5.4 1.33x, DeepSeek 2x,
# Kimi K3/K3.1 Pro 4x, GLM 5.3 Flash 4x, Amazon Ergo 1.0 4x. Daraus effektive Grenzen.
def chart_vercel_multiplier():
    img, d, y = base(["$100 on paper.", "Model decides."], "Vercel Token Pass, $5")
    items = [
        ("GLM 5.3  (1x)", 100, "$100", MINT, False),
        ("GLM 5.4  (1.33x)", 75, "$75", MINT, False),
        ("DeepSeek V4.1 Flash  (2x)", 50, "$50", MINT, False),
        ("Kimi K3 / K3.1 Pro  (4x)", 25, "$25", MINT, False),
        ("GLM 5.3 Flash, Ergo 1.0  (4x)", 25, "$25", MINT, False),
    ]
    y2 = hbars(d, items, y + 10, 100, bar_h=38, gap=72, label_size=32)
    d.text((72, y2 + 30), "List-price allowance left per model.", font=font(SANS, 28), fill=MUTED)
    footer(d, "DeepSeek is billed at off-peak list price 24/7")
    img.save(OUT / f"post-chart-vercel-multiplier-{DATE}.png")


# 3) OpenKodo Pro: ein 200-$-Pool, je Modell eine eigene Obergrenze -----------------
# openkodo.ai/pricing, Tabelle "Monthly limit per model" (gelesen 2026-12-30).
def chart_openkodo_caps():
    img, d, y = base(["One $200 pool.", "Caps per model."], "OpenKodo Pro, $19.90")
    items = [
        ("DeepSeek V4.1 Flash", 200, "$200", MINT, False),
        ("GLM 5.3 Flash", 180, "$180", MINT, False),
        ("GLM 5.3", 150, "$150", MINT, False),
        ("Kimi K3.2 Flash", 100, "$100", MINT, False),
        ("MiniMax M4", 80, "$80", MINT, False),
        ("Claude Haiku 5.5", 50, "$50", MINT, False),
        ("DeepSeek V4 Pro", 30, "$30", MINT, False),
        ("Hunyuan 4", 20, "$20", MINT, False),
    ]
    y2 = hbars(d, items, y - 26, 200, bar_h=24, gap=44, label_size=26)
    d.text((72, y2 + 14), "What the whole plan buys of one model, in USD.", font=font(SANS, 26), fill=MUTED)
    footer(d)
    img.save(OUT / f"post-chart-openkodo-caps-{DATE}.png")


# 4) Meiste Requests pro Dollar (Median ueber die veroeffentlichten Modellraten) -----
def chart_value_top():
    rows = []
    for p in DATA["plans"]:
        if p.get("status") == "paused" or p.get("disclosure") == "reference":
            continue
        price = p["price"].get("monthlyUsd") or 0
        vals = [r["normalizedPer1"] for r in (p.get("modelRows") or []) if r.get("normalizedPer1")]
        if price > 0 and vals:
            rows.append((statistics.median(vals), p["name"], price, p.get("disclosure")))
    rows.sort(reverse=True)
    top = rows[:6]
    img, d, y = base(["Most requests", "per dollar."], "Among disclosed quotas")
    items = []
    for rate, name, price, disc in top:
        label = f"{name}  ${price:g}"
        if disc == "partial":
            label += "  (partial)"
        items.append((label, rate, f"{rate:,.0f}", MINT, False))
    y2 = hbars(d, items, y - 16, top[0][0], bar_h=30, gap=62, label_size=28)
    for i, ln in enumerate(wrap(d, "Median across each plan's published model rates, default usage profile. Step Plan covers only Step 3.7 and 3.5 Flash.", font(SANS, 26), W - 144)):
        d.text((72, y2 + 18 + i * 34), ln, font=font(SANS, 26), fill=MUTED)
    footer(d)
    img.save(OUT / f"post-chart-value-top-{DATE}.png")


if __name__ == "__main__":
    chart_five_dollar()
    chart_vercel_multiplier()
    chart_openkodo_caps()
    chart_value_top()
    print("charts:", sorted(p.name for p in OUT.glob("post-chart-*.png")))
