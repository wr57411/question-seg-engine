#!/usr/bin/env python3
"""B⑤ 彩色徽章原型证据（只读）：扫描原卷页图里的彩色墨迹连通区域。

用法：python3 scripts/lib/color_regions.py <page.png> [<page2.png> ...]
输出：JSON 数组，每项 {file, width, height, regions:[{bbox:[x0,y0,x1,y1](0..1), areaFrac, rgb, kind}]}。
kind: blue/red/green/yellow/purple（按色相粗分）。用于对照成品页截图/快照，判断蓝色题号徽章、
彩色底纹等是否在展示层丢失（像素保真 colorRatio 的细化证据）。仅原型证据工具，不接入 check。
"""
import json
import sys

import numpy as np
from PIL import Image

SAT_MIN = 70
VAL_MAX = 240


def region_kind(r, g, b):
    mx = max(r, g, b)
    mn = min(r, g, b)
    if mx == mn:
        return "gray"
    if mx == r:
        h = 60 * ((g - b) / (mx - mn))
    elif mx == g:
        h = 60 * (2 + (b - r) / (mx - mn))
    else:
        h = 60 * (4 + (r - g) / (mx - mn))
    h = (h + 360) % 360
    if h < 15 or h >= 345:
        return "red"
    if h < 45:
        return "orange"
    if h < 70:
        return "yellow"
    if h < 165:
        return "green"
    if h < 260:
        return "blue"
    return "purple"


def scan(path):
    im = Image.open(path).convert("RGB")
    W, H = im.size
    ds = 2 if max(W, H) <= 1600 else 4
    small = im.resize((max(1, W // ds), max(1, H // ds)), Image.BILINEAR)
    a = np.asarray(small, dtype=np.int32)
    mx = a.max(2)
    mn = a.min(2)
    mask = ((mx - mn) > SAT_MIN) & (mx < VAL_MAX)
    h, w = mask.shape
    visited = np.zeros_like(mask, dtype=bool)
    regions = []
    for y in range(h):
        xs = np.nonzero(mask[y] & ~visited[y])[0]
        for x in xs:
            if visited[y, x]:
                continue
            stack = [(y, int(x))]
            visited[y, x] = True
            pts = []
            while stack:
                cy, cx = stack.pop()
                pts.append((cy, cx))
                for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                    ny, nx = cy + dy, cx + dx
                    if 0 <= ny < h and 0 <= nx < w and mask[ny, nx] and not visited[ny, nx]:
                        visited[ny, nx] = True
                        stack.append((ny, nx))
            if len(pts) < 12:
                continue
            ys = [p[0] for p in pts]
            xs2 = [p[1] for p in pts]
            rgb = a[[p[0] for p in pts], [p[1] for p in pts]].mean(axis=0)
            regions.append(
                {
                    "bbox": [
                        round(min(xs2) * ds / W, 4),
                        round(min(ys) * ds / H, 4),
                        round((max(xs2) + 1) * ds / W, 4),
                        round((max(ys) + 1) * ds / H, 4),
                    ],
                    "areaFrac": round(len(pts) * ds * ds / (W * H), 5),
                    "rgb": [int(v) for v in rgb],
                    "kind": region_kind(*[int(v) for v in rgb]),
                }
            )
    regions.sort(key=lambda r: -r["areaFrac"])
    return {"file": path, "width": W, "height": H, "regions": regions[:40]}


if __name__ == "__main__":
    print(json.dumps([scan(p) for p in sys.argv[1:]], ensure_ascii=False))
