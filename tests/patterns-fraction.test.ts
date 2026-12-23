// tests/patterns-fraction.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { matchAnswerEntry, matchFirstLine, stripQuestionPrefix } from "../src/patterns.js";

test("0.x 小数行不再判为题号（幽灵题号守卫）", () => {
  for (const line of ["0.2,最大静摩擦力与滑动摩擦力大小相等", "0.8,不计滑轮与轻绳间的摩擦", "0.5,最大静摩擦力等于滑动摩擦力", "0.4kg的小球，劲度系数为"]) {
    assert.notEqual(matchFirstLine(line).kind, "question_no", `「${line}」不应是题号`);
    assert.equal(matchFirstLine(line).kind, "other");
  }
});

/**
 * 真实回归（2026-10-12）：域约束「题号首位 1-9」。
 * 答案册 p19 第 6 题解答里一行原文 `0.5~1.5 s内 mg sinθ−μmg cosθ=ma₂`，
 * MinerU 把 `0.5` 的 `5` 数学化成 `$5` ⇒ 该行首变成 `0.$5 …`。
 * 旧的「半角点后接数字才算小数」守卫看到 `$` 便放行，凭空切出一道「第 0 题」，
 * 页面上表现为「6 后面跟一个 0」。
 */
test("域约束：题号首位必须是 1-9，`0.$5 …` 这类被读碎的小数不再是题号", () => {
  const brokenDecimal = "0.$5 \\sim 1 . 5 \\mathrm { ~ s ~ }$内$m g \\sin \\theta - \\mu m g \\cos \\theta = m a _ { 2 }$";
  assert.equal(matchFirstLine(brokenDecimal).kind, "other", "`0.$5 …` 不是题号");
  assert.equal(stripQuestionPrefix(brokenDecimal), brokenDecimal, "被拒的形态，剥离层必须一个字都不动");
  assert.equal(matchAnswerEntry("0.$5,不"), null, "答案条目同样不得把 0 当题号");
  assert.equal(matchFirstLine("0.5~1.5 s内，小煤块…").kind, "other", "区间号 `0~` 也不是题号");
  // ⚠️ **残留缺口（不在此处断言，登记备查）**：同族里 `1.$5 …`（即 1.5 被读碎）**仍会被判成题号 1**
  // —— 域约束只挡 0，挡不住首位合法的被读碎小数。这类行只能靠「组内题号非单调」这类
  // **上下文合理性**判据发现（见 scripts/audit-numbering.ts 的 N7 提示项）。
});

test("真题号形态不受影响", () => {
  assert.equal(matchFirstLine("1．设集合 A = {x}，则…").kind, "question_no");
  assert.equal(matchFirstLine("1. 设集合 A = {x}，则…").kind, "question_no");
  assert.equal(matchFirstLine("2.已知函数 f(x) = 2x - 4，则…").kind, "question_no");
  // N) 后接汉字：题号续接 expectedNext 才认（2026-12-15 残行守卫后，无上下文不再认）
  assert.equal(matchFirstLine("3) 求 a、b 的值", 3).kind, "question_no");
  // 2026-10-12：括号小问改为 sub_question（并入当前题，不新开题）
  assert.equal(matchFirstLine("（2）求 f(x) 的最大值").kind, "sub_question");
});

test("分支 1 加固：数字与半角点间空格容忍，但空格后接数字仍拒（0 . 2）", () => {
  assert.equal(matchFirstLine("1 . 设集合 A = {x}，则…").kind, "question_no", "「1 . 设」应恢复容忍");
  assert.equal(matchFirstLine("12 . 已知函数 f(x)，则…").kind, "question_no", "两位数 + 空格 + 半角点也应放行");
  assert.notEqual(matchFirstLine("0 . 2,最大静摩擦力与滑动摩擦力大小相等").kind, "question_no", "「0 . 2,」空格后仍接数字 → 仍应拒");
  assert.equal(matchFirstLine("0 . 2,最大静摩擦力与滑动摩擦力大小相等").kind, "other");
});

test("stripQuestionPrefix：小数行前缀保留进题干，真题号正常剥除", () => {
  // 守卫：0.x 行不作为题号剥离，前缀原样保留进题干（Task 2 手工实测的自动化契约）
  assert.equal(stripQuestionPrefix("0.5,最大静摩擦力等于滑动摩擦力，重力加速度"), "0.5,最大静摩擦力等于滑动摩擦力，重力加速度");
  assert.equal(stripQuestionPrefix("0.4kg的小球，劲度系数为"), "0.4kg的小球，劲度系数为");
  // 真题号两分支形态正常剥除（含数字与半角点间空格 → 与 ARABIC_QUESTION 判定层一致）
  assert.equal(stripQuestionPrefix("1．设集合 A = {x}"), "设集合 A = {x}");
  assert.equal(stripQuestionPrefix("2.已知函数 f(x) = 2x - 4"), "已知函数 f(x) = 2x - 4");
  assert.equal(stripQuestionPrefix("1 . 设集合 A = {x}"), "设集合 A = {x}", "「1 . 设」判定层可过，剥离层必须同步剥除");
  // 空格后接数字仍不剥（"0 . 2," 与 "0.2," 同属小数形态）
  assert.equal(stripQuestionPrefix("0 . 2,最大静摩擦力与滑动摩擦力大小相等"), "0 . 2,最大静摩擦力与滑动摩擦力大小相等");
});

test("matchAnswerEntry：答案条目「1．B」正常解析，0.x 行守卫生效", () => {
  assert.deepEqual(matchAnswerEntry("1．B"), { number: "1", text: "B" });
  assert.deepEqual(matchAnswerEntry("2. C"), { number: "2", text: "C" });
  assert.deepEqual(matchAnswerEntry("3) A、B"), { number: "3", text: "A、B" });
  assert.equal(matchAnswerEntry("0.5,不"), null, "0.x 行不应判为答案条目");
  assert.equal(matchAnswerEntry("0 . 5,不"), null, "「0 . 5」空格后仍接数字 → 仍应拒");
  assert.deepEqual(matchAnswerEntry("1 . B"), { number: "1", text: "B" }, "与判定层一致的「1 . B」应可解析");
});

test("matchFirstLine：答案行题号后紧跟数字，仅「题号＝期望下一题」放行（2026-12-15 合订本答案册）", () => {
  // 上游把答案题号与数字答案之间的空格吞掉（`6.2 0.55` / `7.4 加强 向下` / `6. 600 K`），
  // 小数守卫 `(?!\s*\d)` 把它们全拒 ⇒ 6 条答案被并入上一题，题册侧显示「无答案」。
  const cases: [string, number][] = [
    ["6.2 0.55", 6],
    ["7.4 加强 向下", 7],
    ["10.4 0.5 向下运动", 10],
    ["5. 1.1 $\\times10^{5}$ 1:10", 5],
    ["6. 600 K", 6],
    ["8. 1.5", 8],
  ];
  for (const [line, num] of cases) {
    assert.equal(matchFirstLine(line).kind, "other", `无上下文必须拒（防小数）：${line}`);
    assert.equal(matchFirstLine(line, num - 1).kind, "other", `期望不符必须拒：${line}`);
    const m = matchFirstLine(line, num);
    assert.equal(m.kind, "question_no", `期望相符才认：${line}`);
    assert.equal(m.captured, String(num));
    // 刻意不剥前缀：紧跟题号的数字是答案内容（`7.4 加强` 的 `4`），剥离会丢内容。
    assert.ok(stripQuestionPrefix(line).length > 0);
  }
  assert.equal(matchFirstLine("0.5,不能放行", 1).kind, "other", "0.x 任何情况下都不是题号");
});
test("徽标题号：数字后接 [ / 【 / 四位年份 才判题号（2026-10-28《教材基础练 磁场》）", () => {
  for (const line of [
    "1 2024年1月浙江卷 [鲁科版选修二P8第3题设问变式]磁电式电表",
    "2[鲁科版必修三 P146 科学书屋拓展变式]中国宋代科学家沈括",
    "3[多选][人教版必修三P108第4题角度变式]如图,某科技小组",
    "4 [人教版必修三 P111 图 13.2]反亥姆霍兹线圈",
    "4 2024 广西卷 [人教版必修三 P71 图 11.4-9 拓展变式]将横截面相同",
    "42024广西卷人教版必修三P71图11.4-9拓展",
    "1 火灾逃生的首要原则",
    "2「粤教版必修一P83图3-5-5角度变式]如图所示",
  ]) {
    assert.equal(matchFirstLine(line).kind, "question_no", `「${line}」应判徽标题号`);
  }
  // 正文数字不误伤：数字后接普通单位/量词 → 仍不是题号
  for (const line of ["10 m 的位移", "2 个相同的小木块", "3 种情况", "2024年1月浙江卷"]) {
    assert.notEqual(matchFirstLine(line).kind, "question_no", `「${line}」不应判题号`);
  }
  assert.equal(stripQuestionPrefix("2[鲁科版必修三 P146 科学书屋拓展变式]"), "[鲁科版必修三 P146 科学书屋拓展变式]");
  assert.equal(stripQuestionPrefix("1 2024年1月浙江卷 [鲁科版]"), "2024年1月浙江卷 [鲁科版]");
  assert.equal(stripQuestionPrefix("4 2024 广西卷 [人教版]"), "2024 广西卷 [人教版]");
  assert.equal(stripQuestionPrefix("42024广西卷人教版"), "2024广西卷人教版", "MinerU 粘连形态也要能剥");
  assert.equal(stripQuestionPrefix("1 火灾逃生的首要原则"), "火灾逃生的首要原则");
});

test("教材栏目标题：教材知识萃取/教材素材变式/变式N 不是题干", () => {
  for (const line of ["教材知识萃取 回归教材，萃精华", "教材知识萃取回归教材，萃精华", "教材素材变式 多维变式，夯基础", "教材素材变式多维变式，夯基础", "教材知识 55 电路中的能量转化", "教材模型3 等时圆模型", "教材模型攻略 剖析模型，通思路", "变式1 磁现象和磁场", "变式3 电路的串、并联", "☑ 变式 3 转动关联模型"]) {
    assert.equal(matchFirstLine(line).kind, "section", `「${line}」应为栏目标题`);
  }
});

test("徽标题号弱信号：题号 1 只在节重启时放行（2026-12-15 合订本答案册 p114/p153）", () => {
  // 这两行是解析正文的续行，开头的「1」是图号/数量，不是题号。
  // 旧守卫无条件放行 num===1 ⇒ 在 #7→#8、#4→#5 之间切出假的第 1 题。
  for (const line of [
    "1 所示，粒子运动时间最长时轨迹如图乙中的优弧 2 所示。由几何关系知",
    "1 滴油酸酒精溶液含油酸体积为 $V=\\frac{0.5\\times10^{-6}}{1000\\times91}\\ \\text{m}^{3}$",
  ]) {
    assert.notEqual(matchFirstLine(line, 8).kind, "question_no", `期望 #8 时不得认作题号：${line.slice(0, 20)}`);
    assert.notEqual(matchFirstLine(line, 5).kind, "question_no", `期望 #5 时不得认作题号：${line.slice(0, 20)}`);
    assert.equal(matchFirstLine(line, null).kind, "question_no", "真节重启（无上文）仍按原行为放行");
  }
});

test("纯公式行守卫：不带等号的物理量式答案不再被拒（2026-12-15 用户核查 p157 #4）", () => {
  // 答案册第 4 题：`4. $p_{0}V$ 28` —— 题号后紧跟公式、整行无汉字，被 B-61 拒掉并入第 3 题。
  // 推导方程 `1. $mgh+W=\frac{1}{2}…$` 必有等号；物理量式无等号。窄化后者不拦。
  const m = matchFirstLine("4. $p_{0}V$ 28", 4);
  assert.equal(m.kind, "question_no");
  assert.equal(m.ok && m.captured, "4");
  assert.equal(matchFirstLine("4. $p_{0}V$ 28").kind, "other", "无上下文仍按守卫拒（防方程步假题）");
  assert.equal(matchFirstLine("1. $mgh+W=\\frac{1}{2}mv_{0}^{2}$", 1).kind, "other", "带等号的推导方程仍拒");
  assert.equal(matchFirstLine("4. $p_{0}V=\\frac{1}{2}mv^{2}$", 4).kind, "other", "带等号的式子仍拒");
});

test("顿号后接数字且题号不连续 ⇒ 续行残片，不得切题（2026-12-15 线索：2、1.40.）", () => {
  const line = "2、1.40.保持光的入射方向不变,入射点从A向";
  // 期望是 5 时读出的「2」不是下一题；无上下文时引擎也不应据此开题（家具/残行守卫兜底）
  assert.equal(matchFirstLine(line, 5).kind, "other");
  assert.equal(matchFirstLine(line, null).kind, "other");
  // 序号正好续上仍应认（真题号紧跟数字答案的既有行为不能被堵死）
  assert.equal(matchFirstLine(line, 2).kind, "question_no");
  // 对照组：正常「题号+顿号+中文」不受影响
  assert.equal(matchFirstLine("2、如图", 2).kind, "question_no");
  // 顿号后接「数字+汉字」列举（p124「3、4是相邻计数点」）即使续号也不能当题号
  assert.equal(matchFirstLine("3、4是相邻计数点，相邻计数点之间还有四个计时点未标出", 3).kind, "other");
});

test("N) 后紧跟汉字且题号非 expectedNext ⇒ 小问残行，不切题（2026-12-15 p256 3)为了得到…）", () => {
  const line = "3)为了得到平抛物体的运动轨迹，同学们 还提出了以下三种方案";
  assert.equal(matchFirstLine(line, 6).kind, "other");
  assert.equal(matchFirstLine(line, null).kind, "other");
  assert.equal(matchFirstLine(line, 3).kind, "question_no", "题号正好续接时放行（真变式体不受影响）");
});

test("广告申领编号行不得切题（2026-12-15 p282 广告页）", () => {
  assert.equal(matchFirstLine("1. 班主任的任教学校、班级、地址。", 1).kind, "other");
  assert.equal(matchFirstLine("2. 你的姓名、联系电话、学校、地址、联系电话", 2).kind, "other");
  assert.equal(matchFirstLine("1. 班主任的任教学校、班级、地址。", null).kind, "other");
  // 真题不受影响：带物理量/设问的编号行照常认
  assert.equal(matchFirstLine("1. 质量为m的物块从斜面滑下", 1).kind, "question_no");
  assert.equal(matchFirstLine("2. 已知函数 f(x)=2x-4，则…", 2).kind, "question_no");
});

test("结构信号：数字答案新组首题认作 #1，计数不参与（2026-12-15 答案册 176 页铜块题）", () => {
  const line = "1. 0.43 0.32";
  const m = matchFirstLine(line, 10, { nextLine: "【解析】本题考查计算动摩擦因数的实验.", followingStrongNumber: 2 });
  assert.equal(m.kind, "question_no");
  assert.equal(m.ok && (m as any).captured, "1");
  // 无结构信号（只有形状）仍按小数拒，不冒认
  assert.equal(matchFirstLine(line, 10).kind, "other");
  // 无当前题（节首）+ 结构信号齐全 ⇒ 认（expectedNext=null 不豁免结构信号，反而是新组的正规位置）
  assert.equal(matchFirstLine(line, null, { nextLine: "【解析】x", followingStrongNumber: 2 }).kind, "question_no");
});

test("matchDigitRestartQuestionNumber：结构信号三条 AND（2026-12-15 答案册 176 页铜块题）", async () => {
  const { matchDigitRestartQuestionNumber } = await import("../src/patterns.js");
  const line = "1. 0.43 0.32";
  // 三条齐 → 认
  assert.equal(matchDigitRestartQuestionNumber(line, "【解析】本题考查计算动摩擦因数的实验.", 2), "1");
  // 任一条不满足 → 不认
  assert.equal(matchDigitRestartQuestionNumber(line, "根据题表可知记录的图像", 2), null, "次行不是【解析】开头不认");
  assert.equal(matchDigitRestartQuestionNumber(line, "【解析】x", 3), null, "后方强题号不是 2 不认");
  assert.equal(matchDigitRestartQuestionNumber(line, "【解析】x", null), null, "后方无强题号不认");
  assert.equal(matchDigitRestartQuestionNumber("1.5 s内，小煤块", "【解析】x", 2), null, "无空格的真小数不认");
  assert.equal(matchDigitRestartQuestionNumber("2. 8.5", "【解析】x", 3), null, "非 1 的题号不走重启（走期望续接）");
  assert.equal(matchDigitRestartQuestionNumber("1. 0.43", null, 2), null, "无次行不认");
});

test("合成：数字答案新组首题开题（次行【解析】+后方强 #2）与小数续行不误切", async () => {
  const { ruleStrategy } = await import("../src/strategy.js");
  const tb = (text: string, y: number): any => ({
    kind: "text", bbox: [0, y, 500, y + 20], text, firstLine: text, lineCount: 1, maxFontSize: 12,
  });
  const docOf = (blocks: any[]): any => ({
    docId: "restart-digit",
    pages: [{ index: 0, width: 800, height: 1000, blocks }],
  });
  // 结构齐：9 题后以 `1. 0.43` 开新组，下一行解析、后方有 #2
  const seq = ["1.A 题", "2.B 题", "3.C 题", "4.D 题", "5.E 题", "6.F 题", "7.G 题", "8.H 题", "9.I 题", "1. 0.43 0.32", "【解析】本题考查计算动摩擦因数的实验.", "2. (1)1.0 2.0 (2)9.7"];
  const r = ruleStrategy.segment(docOf(seq.map((t, i) => tb(t, i * 25))));
  const numbers = r.questions.map((q: any) => q.number);
  assert.ok(numbers.includes("1") && numbers.filter((n: string) => n === "1").length >= 2, "新组 #1 必须独立成题: " + numbers.join(","));
  // 结构不齐：次行不是【解析】⇒ 不得误切（小数续行并入上一题）
  const seq2 = ["1.A 题", "9.I 题", "1. 0.43 0.32", "根据题表可知记录的图像", "2. (1)1.0 2.0"];
  const r2 = ruleStrategy.segment(docOf(seq2.map((t, i) => tb(t, i * 25))));
  const nums2 = r2.questions.map((q: any) => q.number);
  assert.equal(nums2.filter((n: string) => n === "1").length, 1, "结构不全时不得多切一道 #1: " + nums2.join(","));
});
