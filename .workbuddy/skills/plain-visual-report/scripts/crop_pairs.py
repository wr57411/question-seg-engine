#!/usr/bin/env python3
"""Crop matched before/after (and optional original-page) evidence images.

Usage:
    python3 crop_pairs.py crops.json [--root .] [--qa-dir tmp/report-qa]

Spec (JSON):
{
  "out_dir": "docs/reports/20261222-fidelity-review/assets",
  "qa_dir": "tmp/report-qa",
  "pairs": [
    {
      "name": "blank",
      "before": "tmp/old/p269.png",
      "after": "tmp/new/p269.png",
      "box": [x0, y0, x1, y1],
      "scale": 2,
      "quality": 88,
      "orig": {"path": "data/out/book/pages/page-269.png", "box": [x0, y0, x1, y1], "scale": 1}
    }
  ]
}

Requires Pillow (`/opt/homebrew/bin/python3` on this Mac has it).
Writes assets/<name>_before.jpg, assets/<name>_after.jpg, optional assets/<name>_orig.jpg,
and QA stacks qa_dir/<name>_qa.jpg for human visual verification.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from PIL import Image, ImageDraw


def load_rgb(path: Path) -> Image.Image:
    if not path.exists():
        raise SystemExit(f"[crop_pairs] missing image: {path}")
    im = Image.open(path)
    if im.mode in ("RGBA", "LA", "P"):
        im = im.convert("RGBA")
        bg = Image.new("RGB", im.size, (255, 255, 255))
        bg.paste(im, mask=im.split()[-1])
        return bg
    return im.convert("RGB")


def check_box(box, size, label: str):
    if not isinstance(box, (list, tuple)) or len(box) != 4:
        raise SystemExit(f"[crop_pairs] {label}: box must be [x0, y0, x1, y1]")
    x0, y0, x1, y1 = [int(round(v)) for v in box]
    w, h = size
    if not (0 <= x0 < x1 <= w and 0 <= y0 < y1 <= h):
        raise SystemExit(
            f"[crop_pairs] {label}: box {[x0, y0, x1, y1]} out of image bounds {w}x{h}"
        )
    return (x0, y0, x1, y1)


def crop_scaled(im: Image.Image, box, scale: float) -> Image.Image:
    out = im.crop(box)
    if scale and scale != 1:
        nw, nh = max(1, round(out.width * scale)), max(1, round(out.height * scale))
        out = out.resize((nw, nh), Image.LANCZOS)
    return out


def save_jpg(im: Image.Image, path: Path, quality: int):
    path.parent.mkdir(parents=True, exist_ok=True)
    im.save(path, "JPEG", quality=quality, optimize=True, progressive=True)


def stack_qa(images: list[tuple[str, Image.Image]], path: Path):
    labels = [(text, im) for text, im in images]
    gap = 16
    pad = 12
    width = max(im.width for _, im in labels) + pad * 2
    label_h = 26
    height = pad + sum(label_h + im.height + gap for _, im in labels) + pad
    canvas = Image.new("RGB", (width, height), (246, 243, 236))
    draw = ImageDraw.Draw(canvas)
    y = pad
    for text, im in labels:
        draw.text((pad, y + 5), text, fill=(31, 29, 26))
        y += label_h
        canvas.paste(im, (pad, y))
        y += im.height + gap
    path.parent.mkdir(parents=True, exist_ok=True)
    canvas.save(path, "JPEG", quality=90, optimize=True)
    return canvas


def resolve(root: Path, p: str) -> Path:
    path = Path(p)
    return path if path.is_absolute() else (root / path)


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("spec", help="path to crops.json")
    ap.add_argument("--root", default=".", help="base dir for relative paths (default: cwd)")
    ap.add_argument("--qa-dir", default=None, help="override spec.qa_dir (default: tmp/report-qa)")
    args = ap.parse_args()

    root = Path(args.root).resolve()
    spec_path = resolve(root, args.spec)
    spec = json.loads(spec_path.read_text(encoding="utf-8"))

    out_dir = resolve(root, spec.get("out_dir", "assets"))
    qa_dir = resolve(root, args.qa_dir or spec.get("qa_dir", "tmp/report-qa"))
    pairs = spec.get("pairs") or []
    if not pairs:
        raise SystemExit("[crop_pairs] no pairs in spec")

    seen = set()
    for pair in pairs:
        name = pair.get("name")
        if not name or "/" in name or "\\" in name:
            raise SystemExit(f"[crop_pairs] invalid pair name: {name!r}")
        if name in seen:
            raise SystemExit(f"[crop_pairs] duplicate pair name: {name}")
        seen.add(name)

        before = load_rgb(resolve(root, pair["before"]))
        after = load_rgb(resolve(root, pair["after"]))
        if before.size != after.size:
            raise SystemExit(
                f"[crop_pairs] {name}: before {before.size} and after {after.size} differ; "
                "re-capture with the same viewport/scale instead of stretching"
            )

        raw_box = pair.get("box")
        if not raw_box and pair.get("boxes"):
            raw_box = [pair["boxes"]["before"], pair["boxes"]["after"]]
        if raw_box and isinstance(raw_box[0], (list, tuple)):
            boxes = [
                check_box(raw_box[0], before.size, f"{name}.before"),
                check_box(raw_box[1], after.size, f"{name}.after"),
            ]
        else:
            boxes = [
                check_box(raw_box, before.size, f"{name}.before"),
                check_box(raw_box, after.size, f"{name}.after"),
            ]

        scale = float(pair.get("scale", 2))
        quality = int(pair.get("quality", 88))
        b_img = crop_scaled(before, boxes[0], scale)
        a_img = crop_scaled(after, boxes[1], scale)

        b_path = out_dir / f"{name}_before.jpg"
        a_path = out_dir / f"{name}_after.jpg"
        save_jpg(b_img, b_path, quality)
        save_jpg(a_img, a_path, quality)

        qa_items = [("BEFORE", b_img), ("AFTER", a_img)]
        rels = [
            str(b_path.relative_to(root)) if b_path.is_relative_to(root) else str(b_path),
            str(a_path.relative_to(root)) if a_path.is_relative_to(root) else str(a_path),
        ]

        orig = pair.get("orig")
        if orig:
            opath = resolve(root, orig["path"])
            oim = load_rgb(opath)
            obox = check_box(orig.get("box", [0, 0, oim.width, oim.height]), oim.size, f"{name}.orig")
            oscale = float(orig.get("scale", scale if oim.size == before.size else 1))
            o_img = crop_scaled(oim, obox, oscale)
            o_path = out_dir / f"{name}_orig.jpg"
            save_jpg(o_img, o_path, quality)
            rels.append(
                str(o_path.relative_to(root)) if o_path.is_relative_to(root) else str(o_path)
            )
            qa_items.append(("ORIGINAL", o_img))

        qa_path = qa_dir / f"{name}_qa.jpg"
        stack_qa(qa_items, qa_path)
        print(f"[crop_pairs] {name}: {len(rels)} image(s) -> {', '.join(rels)} | QA: {qa_path}")

    print(f"[crop_pairs] done: {len(pairs)} pair(s). Inspect every QA image before writing HTML.")


if __name__ == "__main__":
    try:
        main()
    except SystemExit:
        raise
    except Exception as exc:  # pragma: no cover
        print(f"[crop_pairs] error: {exc}", file=sys.stderr)
        sys.exit(1)