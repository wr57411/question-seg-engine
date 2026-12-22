#!/usr/bin/env python3
"""audit-fidelity.ts 的像素度量助手（只读）：把「原卷页图 vs 成品页截图」换算成可比较的标量。

用法： python3 scripts/lib/fidelity_metrics.py <orig.png> <rendered.png> <columns> <page_w_pt> <page_h_pt>
输出： 一行 JSON（stdout）。依赖 PIL + numpy（本机 /opt/homebrew/bin/python3 自带）。

口径（对应 60 页保真体检的四个像素尺子）：
  - gutter：原卷双栏页中央的空白栏沟（列投影近似 0 的连续带，宽 ≥ 8pt 且两侧有墨）。
    `gutterInk` = 成品页在该栏沟带内的墨迹像素占比；原卷应≈0，成品页 >2% 即「栏沟被压没」。
  - inkRatio：成品页墨迹总量 / 原卷墨迹总量（整体字号/行密度是否接近原卷）。
  - rowCoverage：原卷每一「行带」（水平投影连续墨迹行）中心处，成品页是否有墨（行位保真）。
  - bottomInk：成品页最底部 1.5% 页高内的墨迹占比（页底溢出/裁切信号；原卷通常≈0）。
  - colorRatio：成品页彩色像素占比 / 原卷彩色像素占比（蓝徽章/红底/彩色题号丢失信号，B⑤）。
"""
import json
import sys

import numpy as np
from PIL import Image

GRAY_INK = 180  # 灰度阈值：<180 视为墨迹
COLOR_SAT = 70  # 最大通道差 >45 且非过亮视为彩色墨迹


def load_rgb(path):
    return Image.open(path).convert("RGB")


def ink_mask(rgb):
    a = np.asarray(rgb, dtype=np.int32)
    gray = (a[..., 0] * 299 + a[..., 1] * 587 + a[..., 2] * 114) // 1000
    return gray < GRAY_INK, a


def color_frac(a):
    mx = a.max(axis=2)
    mn = a.min(axis=2)
    sat = mx - mn
    return float(((sat > COLOR_SAT) & (mx < 240)).mean())


def find_gutter(mask, page_w_pt, page_h_pt):
    """原卷中央栏沟：中段 40%–60% 宽内近似空白的连续列带，宽 ≥ 8pt 且两侧有墨。"""
    H, W = mask.shape
    x0 = int(0.40 * W)
    x1 = int(0.60 * W) + 1
    band = mask[:, x0:x1]
    col_ink = band.mean(axis=0)
    blank = col_ink < 0.0015
    min_w = max(2, int(round((8.0 / page_w_pt) * W)))
    best = None
    i = 0
    while i < len(blank):
        if not blank[i]:
            i += 1
            continue
        j = i
        while j < len(blank) and blank[j]:
            j += 1
        run = (x0 + i, x0 + j)
        has_left = mask[:, max(0, x0 + i - 6):x0 + i].size > 0 and mask[:, max(0, x0 + i - 6):x0 + i].mean() > 0.002
        has_right = mask[:, x0 + j:min(W, x0 + j + 6)].size > 0 and mask[:, x0 + j:min(W, x0 + j + 6)].mean() > 0.002
        if (run[1] - run[0]) >= min_w and has_left and has_right:
            center = (run[0] + run[1]) / 2 / W
            if best is None or abs(center - 0.5) < abs(best[0] - 0.5):
                best = (center, run[0], run[1])
        i = j
    return None if best is None else (best[1], best[2])


def row_coverage(orig_mask, rend_mask):
    H = orig_mask.shape[0]
    row_ink = orig_mask.mean(axis=1)
    rows = row_ink > 0.004
    bands = []
    i = 0
    while i < H:
        if not rows[i]:
            i += 1
            continue
        j = i
        while j < H and rows[j]:
            j += 1
        bands.append((i, j))
        i = j
    # 合并间隙 ≤ 2px 的相邻行带（抗锯齿抖动）
    merged = []
    for b in bands:
        if merged and b[0] - merged[-1][1] <= 2:
            merged[-1] = (merged[-1][0], b[1])
        else:
            merged.append(b)
    if not merged:
        return 1.0, 0
    rad = max(2, int(round(0.004 * H)))
    rend_row = rend_mask.mean(axis=1)
    ok = 0
    for a, b in merged:
        c = (a + b) // 2
        lo = max(0, c - rad)
        hi = min(H, c + rad + 1)
        if rend_row[lo:hi].max(initial=0) > 0.002:
            ok += 1
    return ok / len(merged), len(merged)


def main():
    orig_path, rend_path, columns, page_w, page_h = sys.argv[1:6]
    columns = int(columns)
    page_w = float(page_w)
    page_h = float(page_h)
    orig = load_rgb(orig_path)
    rend = load_rgb(rend_path)
    W, H = orig.size
    if rend.size != (W, H):
        rend = rend.resize((W, H), Image.BILINEAR)
    om, oa = ink_mask(orig)
    rm, ra = ink_mask(rend)

    ink_o = float(om.mean())
    ink_r = float(rm.mean())
    out = {
        "origInk": round(ink_o, 5),
        "inkRatio": round(ink_r / ink_o, 4) if ink_o > 0 else None,
        "colorRatio": round(color_frac(ra) / color_frac(oa), 4) if color_frac(oa) > 0.0005 else None,
    }

    cov, nb = row_coverage(om, rm)
    out["rowCoverage"] = round(cov, 4)
    out["rowBands"] = nb

    bh = max(1, int(round(0.015 * H)))
    out["bottomInk"] = round(float(rm[-bh:, :].mean() - om[-bh:, :].mean()), 5)

    if columns >= 2:
        g = find_gutter(om, page_w, page_h)
        if g:
            g0, g1 = g
            out["gutterW"] = round((g1 - g0) / W, 4)
            out["gutterInk"] = round(float(rm[:, g0:g1].mean()), 5)
            out["gutterOrigInk"] = round(float(om[:, g0:g1].mean()), 5)
        else:
            out["gutterW"] = 0
    print(json.dumps(out, ensure_ascii=False))


if __name__ == "__main__":
    main()