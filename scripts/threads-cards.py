#!/usr/bin/env python3
"""Threads-Karten fuer vibeplan.cc: 1080x1350, dunkler Grund, Mint-Akzent.

Liest public/data/latest.json und schreibt nach docs/threads/:
  profile.png, post-changes-<datum>.png, post-best-value-<datum>.png,
  post-allowance-math-<datum>.png
Aufruf: python3 scripts/threads-cards.py
"""
import json
import os
import statistics
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
DATA = json.loads((ROOT / "public/data/latest.json").read_text(encoding="utf-8"))
OUT = ROOT / "docs/threads"
OUT.mkdir(parents=True, exist_ok=True)

W, H = 1080, 1350
BG = "#05070A"
INK = "#F5F7F5"
MUTED = "#8A9BA8"
MINT = "#6EE7C7"
LINE = "#1B242E"
RED = "#F26D6D"
DATE = DATA["generatedAt"][:10]

COND = "/opt/data/home/.fonts/BarlowCondensed-Medium.ttf"
SANS = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
SANS_B = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
MONO = "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf"


def font(path, size):
    return ImageFont.truetype(path, size)


def new_card():
    img = Image.new("RGB", (W, H), BG)
    return img, ImageDraw.Draw(img)


def footer(d, date=DATE):
    d.line([(72, H - 132), (W - 72, H - 132)], fill=LINE, width=2)
    d.text((72, H - 100), "vibeplan.cc", font=font(SANS_B, 34), fill=INK)
    d.text((W - 72, H - 96), date, font=font(MONO, 26), fill=MUTED, anchor="ra")


def wrap(d, text, fnt, max_w):
    words, lines, cur = text.split(), [], ""
    for w in words:
        test = (cur + " " + w).strip()
        if d.textlength(test, font=fnt) <= max_w:
            cur = test
        else:
            if cur:
                lines.append(cur)
            cur = w
    if cur:
        lines.append(cur)
    return lines


def draw_lines(d, lines, x, y, fnt, fill, spacing=1.25):
    h = int(fnt.size * spacing)
    for i, ln in enumerate(lines):
        d.text((x, y + i * h), ln, font=fnt, fill=fill)
    return y + len(lines) * h


def kicker(d, text, color=MINT):
    d.text((72, 78), text.upper(), font=font(MONO, 28), fill=color)


# ---------- Profil ----------
def profile():
    # Quadratisch fuer Threads; Hintergrund = Flaeche des flachen Wortmarks, damit keine Kante sichtbar ist.
    S = 1080
    img = Image.new("RGB", (S, S), "#0A0F18")
    d = ImageDraw.Draw(img)
    wm = Image.open(ROOT / "docs/logo-draft/vibeplan-wordmark-flat.png").convert("RGB")
    wm.thumbnail((900, 420))
    img.paste(wm, ((S - wm.width) // 2, 380))
    d.text((S // 2, 640), "Plan prices, checked daily.", font=font(SANS_B, 44), fill=INK, anchor="ma")
    d.text((S // 2, 704), "vibeplan.cc", font=font(MONO, 34), fill=MINT, anchor="ma")
    img.save(OUT / "profile.png")


# ---------- Post 1: was sich geaendert hat ----------
def changes():
    img, d = new_card()
    kicker(d, "Changelog " + DATE)
    y = draw_lines(d, ["What changed", "this week."], 72, 140, font(COND, 150), INK, 0.95)
    y += 40

    items = [
        ("NEW", MINT, "Vercel Token Pass: $5 per team, up to $100 list-price usage"),
        ("NEW", MINT, "OpenKodo Lite $4.99, Pro $19.90 (list prices, per-model caps)"),
        ("NEW", MINT, "Qwen Token Plan Team: $20 / $75 / $180 per seat"),
        ("NEW", MINT, "Google AI Plus, Antigravity free, Gemini Team plans"),
        ("PAUSED", "#F2C46D", "RouterPlus Pass, Plus and Max: new subscriptions paused"),
        ("REMOVED", RED, "Gemini Code Assist Standard and Enterprise (sales ended)"),
    ]
    f_tag, f_txt = font(MONO, 26), font(SANS, 34)
    for tag, col, text in items:
        d.text((72, y + 4), tag, font=f_tag, fill=col)
        lines = wrap(d, text, f_txt, W - 72 - 290)
        y2 = y + 44
        for ln in lines:
            d.text((72, y2), ln, font=f_txt, fill=INK)
            y2 += 42
        y = y2 + 26
        d.line([(72, y - 10), (W - 72, y - 10)], fill=LINE, width=2)
    d.text((72, H - 186), "Source and all 153 plans: vibeplan.cc", font=font(SANS, 30), fill=MUTED)
    footer(d)
    img.save(OUT / f"post-changes-{DATE}.png")


# ---------- Post 2: was gerade gut ist ----------
def best_value():
    plans = DATA["plans"]
    rows = []
    for p in plans:
        if p.get("status") == "paused" or p.get("disclosure") == "reference":
            continue
        price = p["price"].get("monthlyUsd") or 0
        vals = [r["normalizedPer1"] for r in (p.get("modelRows") or []) if r.get("normalizedPer1")]
        if price > 0 and vals:
            rows.append((statistics.median(vals), p["name"], price, p.get("disclosure")))
    rows.sort(reverse=True)
    top = rows[:3]

    img, d = new_card()
    kicker(d, "Best value right now")
    y = draw_lines(d, ["Most requests", "per dollar."], 72, 140, font(COND, 150), INK, 0.95)
    y += 30
    d.text((72, y), "Median across each plan's published model rates.", font=font(SANS, 30), fill=MUTED)
    y += 110

    for i, (rate, name, price, disc) in enumerate(top, 1):
        d.text((72, y), f"{i}", font=font(COND, 120), fill=LINE if i > 1 else MINT)
        d.text((190, y + 10), name, font=font(SANS_B, 44), fill=INK)
        d.text((190, y + 64), f"${price:g} per month", font=font(MONO, 30), fill=MUTED)
        d.text((W - 72, y + 16), f"{rate:,.0f}", font=font(COND, 110), fill=MINT, anchor="ra")
        d.text((W - 72, y + 130), "req / $", font=font(MONO, 26), fill=MUTED, anchor="ra")
        y += 230
        d.line([(72, y - 30), (W - 72, y - 30)], fill=LINE, width=2)
    d.text((72, y + 10), "Disclosed quotas only. Click through on vibeplan.cc to check", font=font(SANS, 26), fill=MUTED)
    d.text((72, y + 44), "the per-model math before you buy.", font=font(SANS, 26), fill=MUTED)
    footer(d)
    img.save(OUT / f"post-best-value-{DATE}.png")


# ---------- Post 3: Allowance-Mathematik ----------
def allowance_math():
    img, d = new_card()
    kicker(d, "How the math works")
    y = draw_lines(d, ["$5 for $100", "is not 20x", "for every model."], 72, 130, font(COND, 130), INK, 0.95)
    y += 30
    d.text((72, y), "Vercel Token Pass, $5 per team:", font=font(SANS, 32), fill=MUTED)
    y += 80

    items = [
        ("GLM 5.3", "1x", "$100", MINT),
        ("DeepSeek V4.1 Flash", "2x", "$50", INK),
        ("Kimi K3 / K3.1 Pro", "4x", "$25", INK),
        ("GLM 5.3 Flash, Ergo 1.0", "4x", "$25", INK),
    ]
    for name, mult, cap, col in items:
        d.text((72, y), name, font=font(SANS, 34), fill=INK)
        d.text((W // 2 + 40, y), mult, font=font(MONO, 32), fill=MUTED, anchor="ra")
        d.text((W - 72, y), cap, font=font(SANS_B, 38), fill=col, anchor="ra")
        y += 68
        d.line([(72, y - 12), (W - 72, y - 12)], fill=LINE, width=2)
    y += 50
    lines = wrap(d, "We fold those multipliers into every model row, so requests per dollar already reflect what you actually get.", font(SANS, 32), W - 144)
    draw_lines(d, lines, 72, y, font(SANS, 32), MUTED, 1.35)
    footer(d)
    img.save(OUT / f"post-allowance-math-{DATE}.png")


if __name__ == "__main__":
    profile()
    changes()
    best_value()
    allowance_math()
    print("cards:", sorted(p.name for p in OUT.glob("*.png")))
