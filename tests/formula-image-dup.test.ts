// tests/formula-image-dup.test.ts —— fb #33「公式裁图与文本 LaTeX 双绘」判据回归锁（门 formula-image-duplicate）。
// 判据：scripts/lib/formula-image-dup.ts。正例取自 2026 新高考版 p59 q6/q8（真公式裁图），
// 反例取自其它重点书目视确认被旧「几何重叠」规则误杀的真配图（p84 弹簧图 / 27版徽标 / 小图标等）。
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  filterFormulaDuplicateImages,
  findFormulaDupImages,
  hasFormulaMath,
  type FormulaDupBlock,
} from "../scripts/lib/formula-image-dup.js";

test("hasFormulaMath：$...$ 内含 LaTeX 命令或上下标才算严格公式", () => {
  assert.equal(hasFormulaMath("B. $\\sqrt[4]{\\frac{3Gm}{4R}}$"), true);
  assert.equal(hasFormulaMath("质量为 $F_{1}$ 的物体"), true);
  assert.equal(hasFormulaMath("夹角为 $30^{\\circ}$"), true);
  assert.equal(hasFormulaMath("价格为 $12 元，另一件 $13 元"), false, "纯数字不是公式");
  assert.equal(hasFormulaMath("A. 保持不变 B. 逐渐增大"), false);
  assert.equal(hasFormulaMath("空 $ 美元符号不成对"), false);
});

test("findFormulaDupImages：行内公式尺码的免费 OXR 图与公式文本重叠 ≥35% ⇒ 命中", () => {
  const blocks: FormulaDupBlock[] = [
    { kind: "text", bbox: [100, 200, 300, 212], text: "6. 某质点运动，则下列说法正确的是" },
    { kind: "text", bbox: [100, 215, 300, 227], text: "B. $\\sqrt[4]{\\frac{3Gm}{4R}}$ 的比值" },
    { kind: "image", bbox: [210, 214, 240, 245], img: "e87ee59203b1.png" }, // 30×31pt
  ];
  const hits = findFormulaDupImages(blocks);
  assert.equal(hits.length, 1);
  assert.equal(hits[0]!.index, 2);
  assert.equal(hits[0]!.img, "e87ee59203b1.png");
  assert.ok(hits[0]!.coverage >= 0.35);
});

test("findFormulaDupImages：真配图不误杀（校准图 / 内嵌图 / 小徽标 / 大插图 / 非公式行 / 重叠不足）", () => {
  const math = "D. $\\frac{4\\theta}{\\pi}$ 由以上条件可得";
  const cases: Array<[string, FormulaDupBlock]> = [
    ["已按原卷页图校准的图", { kind: "image", bbox: [100, 30, 150, 70], imgPlaced: true }],
    ["付费 OXR 内嵌图", { kind: "image", bbox: [100, 30, 150, 70], inline: true }],
    ["小徽标（高 < 24pt）", { kind: "image", bbox: [100, 30, 130, 50] }],
    ["大插图（高 > 40pt）", { kind: "image", bbox: [100, 10, 220, 90] }],
    ["超宽图（宽 > 130pt）", { kind: "image", bbox: [100, 30, 260, 62] }],
    ["与公式行错开（无重叠）", { kind: "image", bbox: [100, 60, 150, 90] }],
  ];
  for (const [name, img] of cases) {
    const blocks: FormulaDupBlock[] = [
      { kind: "text", bbox: [100, 36, 300, 48], text: math },
      { kind: "text", bbox: [100, 52, 300, 64], text: "第二行普通文字，无公式" },
      img,
    ];
    assert.deepEqual(findFormulaDupImages(blocks), [], `${name} 不应命中`);
  }
  // 重叠不足 35%：图只有一小角压在公式行上
  const partial: FormulaDupBlock[] = [
    { kind: "text", bbox: [100, 100, 300, 112], text: math },
    { kind: "image", bbox: [100, 108, 180, 144], img: "real.png" }, // 仅 4pt 重叠 / 36pt 高 ≈ 11%
  ];
  assert.deepEqual(findFormulaDupImages(partial), []);
});

test("filterFormulaDuplicateImages：就地删块、保留顺序、报告页序与命中", () => {
  const doc = {
    pages: [
      { index: 0, blocks: [{ kind: "text", bbox: [0, 0, 100, 10], text: "封面" }] },
      {
        index: 1,
        blocks: [
          { kind: "text", bbox: [100, 200, 300, 212], text: "D. $\\frac{4\\theta}{\\pi}$ 由以上条件可得" },
          { kind: "image", bbox: [210, 190, 270, 224], img: "b3be7491ab01.png" },
          { kind: "image", bbox: [400, 100, 520, 190], img: "real-figure.png" },
          { kind: "text", bbox: [100, 230, 300, 242], text: "8. 下一题题干" },
        ] as FormulaDupBlock[],
      },
    ],
  };
  const rep = filterFormulaDuplicateImages(doc);
  assert.equal(rep.removed, 1);
  assert.equal(rep.pages.length, 1);
  assert.equal(rep.pages[0]!.page, 1);
  assert.equal(doc.pages[1]!.blocks.length, 3);
  assert.deepEqual(
    doc.pages[1]!.blocks.map((b) => b.img ?? b.text?.slice(0, 2)),
    ["D.", "real-figure.png", "8."],
  );
});