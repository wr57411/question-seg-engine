#!/usr/bin/env python3
"""从原卷页图为 stages.json 里的文字块推导颜色字段（B-129 彩色还原，只读原图、不改文本）。

输入：<docId> <outDir> <stagesJsonPath>
输出：stdout JSON {"pages":{"<index>":{"blocks":{"<i>":{...}}}}}
每块可含：{"bg":"#rrggbb","fg":"#rrggbb","lead":{"frac":0.45,"fg":"#...","bg":"#..."}}
- bg/fg：整块底色 / 文字色；
- lead：行首一段（按 bbox 横向占比近似）着色/加底，用于「13. D」蓝题号、蓝色「技巧必背」标签。
仅做保守判据：白底淡色块、深色满底徽章、明显彩色文字；拿不准不猜（不写字段）。
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

import numpy as np
from PIL import Image


def hex_rgb(rgb) -> str:
    return "#%02x%02x%02x" % tuple(max(0, min(255, int(round(float(v))))) for v in rgb)


def luma(rgb) -> float:
    return 0.299 * float(rgb[0]) + 0.587 * float(rgb[1]) + 0.114 * float(rgb[2])


def analyze_page(img_path: Path, page: dict) -> dict:
    if not img_path.exists():
        return {}
    im = Image.open(img_path).convert("RGB")
    W, H = im.size
    a = np.asarray(im, dtype=np.int16)
    mx = a.max(2)
    mn = a.min(2)
    sat = mx - mn
    # 页级快筛：整页几乎没有彩色像素就跳过
    if float((((sat > 50) & (mx < 250))).mean()) <= 0.00003:
        return {}
    pw = float(page.get("width") or 596)
    ph = float(page.get("height") or 1)
    kx = W / pw
    ky = H / ph
    out: dict[str, dict] = {}
    for b in page.get("blocks") or []:
        if b.get("kind") != "text" or not b.get("text") or not isinstance(b.get("bbox"), list):
            continue
        bb = b["bbox"]
        if len(bb) != 4:
            continue
        x0 = max(0, int(round(float(bb[0]) * kx)))
        y0 = max(0, int(round(float(bb[1]) * ky)))
        x1 = min(W, int(round(float(bb[2]) * kx)))
        y1 = min(H, int(round(float(bb[3]) * ky)))
        if x1 - x0 < 4 or y1 - y0 < 4:
            continue
        reg = a[y0:y1, x0:x1]
        rmx = reg.max(2)
        rmn = reg.min(2)
        rsat = rmx - rmn
        chroma = (rsat > 50) & (rmx < 250)
        light = (rsat > 12) & (rmx >= 180) & (rmn < 248)
        neutral = (rsat <= 10) & (rmx >= 230)
        cf = float(chroma.mean())
        lf = float(light.mean())
        neut_f = float(neutral.mean())
        n_ch = int(chroma.sum())
        if cf < 0.02 and lf < 0.4:
            continue
        h, w = chroma.shape
        # 边框带（外 25% 高 / 10% 宽）：判断色块是不是「满底」而不是字形
        border = np.zeros((h, w), dtype=bool)
        t = max(1, int(h * 0.25))
        l = max(1, int(w * 0.10))
        border[:t, :] = True
        border[-t:, :] = True
        border[:, :l] = True
        border[:, -l:] = True
        bcf = float(chroma[border].mean()) if border.any() else 0.0
        blf = float(light[border].mean()) if border.any() else 0.0
        rec: dict = {}
        xs = np.where(chroma)[1] if n_ch else np.array([], dtype=int)
        xmin_frac = float(xs.min() / max(1, w)) if len(xs) else 0.0
        xmax_frac = float((xs.max() + 1) / max(1, w)) if len(xs) else 0.0
        # 0) 行首小徽章（题号后的「B / AD」蓝底白字）：竖直方向几乎填满的彩色列，
        # 只覆盖徽章本身，不把后面的下划线/整行标题一起染色。
        if n_ch >= 40 and re.match(r"^\s*\d+\s*[.．、]", str(b.get("text") or "")):
            colcnt = chroma.sum(0)
            dense = colcnt >= max(6, 0.45 * h)
            if dense.any():
                idx = np.where(dense)[0]
                groups = []
                gs = gp = int(idx[0])
                for xx in idx[1:]:
                    xx = int(xx)
                    if xx - gp > max(3, int(0.04 * w)):
                        groups.append((gs, gp))
                        gs = xx
                    gp = xx
                groups.append((gs, gp))
                cand = [g for g in groups if 0.03 <= (g[1] - g[0] + 1) / max(1, w) <= 0.35 and g[0] / max(1, w) <= 0.25]
                if cand:
                    g0, g1 = max(cand, key=lambda g: float(chroma[:, g[0]:g[1] + 1].mean()))
                    badge = chroma[:, g0:g1 + 1]
                    if float(badge.mean()) >= 0.45:
                        col = np.median(reg[:, g0:g1 + 1][badge], axis=0)
                        if luma(col) < 190 and int(col.max() - col.min()) >= 45:
                            frac = min(0.4, (g1 + 1) / max(1, w) + 0.015)
                            out[str(b["i"])] = {"lead": {"frac": round(frac, 3), "bg": hex_rgb(col), "fg": "#ffffff"}}
                            continue
        # 1) 满底徽章：边框几乎全彩 + 染色占比高
        if cf >= 0.35 and bcf >= 0.55:
            col = np.median(reg[chroma], axis=0)
            if int(col.max() - col.min()) < 45:
                continue
            rec["bg"] = hex_rgb(col)
            if luma(col) < 185:
                rec["fg"] = "#ffffff"
            out[str(b["i"])] = rec
            continue
        # 2) 淡色底纹（浅蓝条/背景框）：真底色块几乎无中性白（红字抗锯齿粉边会带 35%+ 白像素）
        if lf >= 0.45 and blf >= 0.35 and neut_f <= 0.12:
            lcol = np.median(reg[light], axis=0)
            if luma(lcol) >= 185 and int(lcol.max() - lcol.min()) >= 8:
                rec["bg"] = hex_rgb(lcol)
        # 3) 彩色前缀 / 标签（集中在左侧，且不是满底）
        if n_ch >= 12 and cf >= 0.02 and xmax_frac <= 0.85 and not ("bg" in rec and cf >= 0.35):
            frac = min(0.85, max(0.06, xmax_frac + 0.03))
            ccol = np.median(reg[chroma], axis=0)
            if int(ccol.max() - ccol.min()) < 45:
                out[str(b["i"])] = rec if rec else out.get(str(b["i"]), {})
                continue
            # 前缀区域里彩色很密且偏深 ⇒ 是色底白字标签（如「技巧必背」）
            left_mask = np.zeros((h, w), dtype=bool)
            lx = max(1, int(w * xmax_frac))
            left_mask[:, :lx] = True
            left_cf = float(chroma[left_mask].mean()) if left_mask.any() else 0.0
            if luma(ccol) < 175 and left_cf >= 0.30:
                rec["lead"] = {"frac": round(frac, 3), "bg": hex_rgb(ccol), "fg": "#ffffff"}
            else:
                # 题号行若没检出徽章（如 OXR bbox 漏了左侧「1. BD」），只看到浅蓝下划线时
                # 不要把整行标题染蓝；保守不涂（比错误整行着色好）。
                is_qtitle = bool(re.match(r"^\s*\d+\s*[.．、]", str(b.get("text") or "")))
                if not (is_qtitle and luma(ccol) >= 185):
                    rec["lead"] = {"frac": round(frac, 3), "fg": hex_rgb(ccol)}
            if rec:
                out[str(b["i"])] = rec
            continue
        # 4) 整行彩色文字（横向铺开，或 2D 公式蓝字）
        if n_ch >= 12 and cf >= 0.025 and (xmax_frac - xmin_frac) >= 0.35 and not rec.get("bg"):
            ccol = np.median(reg[chroma], axis=0)
            if luma(ccol) < 175 and int(ccol.max() - ccol.min()) >= 45:
                rec["fg"] = hex_rgb(ccol)
        if rec:
            out[str(b["i"])] = rec
    return out


def main() -> int:
    if len(sys.argv) < 4:
        print("usage: page_colors.py <docId> <outDir> <stagesJson>", file=sys.stderr)
        return 2
    doc_id, out_dir, stages_path = sys.argv[1], Path(sys.argv[2]), Path(sys.argv[3])
    data = json.loads(stages_path.read_text(encoding="utf-8"))
    result: dict[str, dict] = {}
    for page in data.get("pages") or []:
        idx = int(page.get("index", 0))
        # 不同批次页图命名有 page-001/page-01/page-1 三种，按存在的取（找不到不猜）
        img = next(
            (out_dir / "pages" / f"page-{n:0{w}d}.png" for w in (3, 2, 1) for n in [idx + 1] if (out_dir / "pages" / f"page-{n:0{w}d}.png").exists()),
            out_dir / "pages" / f"page-{idx + 1:03d}.png",
        )
        got = analyze_page(img, page)
        if got:
            result[str(idx)] = {"blocks": got}
    print(json.dumps({"pages": result}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())