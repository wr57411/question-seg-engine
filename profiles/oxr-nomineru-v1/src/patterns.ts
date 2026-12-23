/**
 * patterns.ts —— 语言层：题号/选项/大题/答案区的正则模式库（正式件）
 *
 * 定位：只回答「某块首行是不是某类语言模式」，不回答「要不要切题」——
 * 切割决策由组合规则层（rule-engine）结合版面信息裁决，避免纯正则误切。
 * 因此这里不限制行长：题号判定只看「块首」形状，正文数字误配产生的
 * 误切由组合层的置信度/review 机制兜底（宁错审，不错放）。
 * 每个模式独立命名 + 注释用途，便于单测和逐条调优。
 */

export interface TextMatch {
  ok: true;
  kind: "question_no" | "sub_question" | "option" | "section" | "chapter" | "answer_zone";
  /** 题号原文（如 "1"），用于答案对号和去噪 */
  captured: string;
  /** 大题标题纯编号（如 "一"），section 用 */
  indexNumeral?: string;
  /** 章/节标题正文（如 "相互作用" / "牛顿第三定律"） */
  title?: string;
  /** 选项键，如 "A" */
  optionKey?: string;
  /**
   * 该 `section` 是**教辅栏目板块头**（`教材实验 10 …` / `教材知识萃取 …` / `教材素材变式 …`），
   * 不是章/节。区别很重要：节号参与「题号唯一键」，板块头不能覆盖它（`DECISIONS §78`）。
   */
  band?: boolean;
}

export type LineMatch = TextMatch | { ok: false; kind: "other" };

/**
 * 阿拉伯数字题号：1. / 1． / 1、 / 1) 等（半角全角分隔符容忍）。
 *
 * **域约束：首位数字必须是 1-9** —— 题号从 1 开始，`0` 永远不是题号。
 * 这条不是风格偏好，是**实测踩过的坑**（2026-10-12）：答案册第 19 页第 6 题解答里
 * 一行原文是 `0.5~1.5 s内 mg sinθ−μmg cosθ=ma₂`，MinerU 把 `0.5` 的 `5` 数学化成 `$5`，
 * 该行变成 `0.$5 \sim 1 . 5 …`。下面「半角点后接数字才算小数」的守卫拦的是 `0.5`，
 * 而 `0.$` 后面是 `$` 不是数字 ⇒ **守卫被绕过，凭空切出一道「第 0 题」**，
 * 且它在页面上表现为「6 后面跟一个 0」——不合逻辑到人一眼可见，机器却放过了。
 * ⇒ 与其枚举「点号后可能是哪些非数字字符」，不如直接锁死值域：**0 出域即非题号**。
 *
 * 其它守卫：
 * - 半角点后接数字视为小数（`0.5`、`0.4kg`），不是题号——题干续行常以「0.8,不计…」开头。
 * - 分支 1 保留 `\s*` 容忍（"1 . 设" 可判题号），负前瞻允许跳过空白后断言非数字
 *   （"0 . 2," 空格后仍接数字 → 仍拒）。
 */
const ARABIC_QUESTION = /^([1-9]\d{0,2})\s*\.(?!\s*\d)|^([1-9]\d{0,2})[．、)）]/;

/**
 * 徽标题号：题号印在彩色方块/圆形图标里，OCR 只拿到数字，没有点号。
 *
 * 实测（2026-10-28《教材基础练 磁场》）：行首形如 `1 2024年1月浙江卷 [鲁科版…]`、
 * `2[鲁科版必修三 P146…]`、`3[多选][人教版…]`、`4 [人教版…]`。8 卷基线扫描 **0 命中**，
 * 新书 OXR **35 命中 / MinerU 25 命中**。
 *
 * 守卫（AND）：数字后必须是 `[`/`【`，或**四位年份**（后不接数字）—— 不接普通中文/字母，
 * 避免把「10 m 的…」「2 个…」这类正文数字当成题号。年份后可能没有「年」字
 * （实测 `4 2024 广西卷`；MinerU 还会粘成 `42024广西卷`），故不要求「年」。
 *
 * `题` 必须在排除名单里（2026-10-29 实测）：出处标注在折行处会留下
 * `5 题设问变式] 如图是…` 这样的残片，行首「5 + 空格 + 题」会命中，
 * 于是上一题题干被截成 `3[鲁科版必修三 P115 第`（14 字），正文被搬进一道
 * 假的第 5 题、并与真正的第 5 题同号。全 15 册扫描该形态 3 处，全是这种残片。
 * 与 `§77` 的 `GLUED_NOT_QUESTION_CHARS` 同口径：数字后接「题」是标签的一部分。
 */
const BARE_BADGE_QUESTION =
  /^([1-9]\d{0,2})\s*(?=[\[【「]|\d{4}(?!\d))|^([1-9]\d{0,2})\s+(?!个|种|条|根|块|只|次|段|米|秒|名|位|张|台|辆|本|页|道|项|题)[\u4e00-\u9fa5]/;

/**
 * 括号小题号：（1） / (2) / （3），常见于解答题大题内。
 *
 * ⚠️ **不是题号**（2026-10-12 定案）：实测把它当题号切题，会让「小问」变成独立题目，
 * 题号变成 `（2）` —— 答案册里这样切出 21 个假题，题册里 2 个，直接破坏「题号唯一且连续」。
 * ⇒ 现在返回 `kind: "sub_question"`，由决策层**并入当前题的题干**并记录小问标记，
 * 绝不新开一道题。
 */
const PAREN_QUESTION = /^[（(]\s*(\d{1,2})\s*[)）]/;

/** 汉字/阿拉伯数字 → 阿拉伯数字（章、节号归一化用） */
const CN_DIGIT: Record<string, number> = {
  一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9,
};

/** 章/节标题里的编号归一化为阿拉伯数字字符串（"二"→"2"；"十一"→"11"）。 */
export function numeralToArabic(s: string): string {
  const t = s.replace(/[零〇\s]/g, "");
  if (/^\d+$/.test(t)) return String(Number(t));
  if (t === "十") return "10";
  const m = /^([一二三四五六七八九])?十([一二三四五六七八九])?$/.exec(t);
  if (m) return String((m[1] ? CN_DIGIT[m[1]]! : 1) * 10 + (m[2] ? CN_DIGIT[m[2]]! : 0));
  return CN_DIGIT[t] !== undefined ? String(CN_DIGIT[t]) : t;
}

/**
 * 章标题：`第二章 相互作用` / `第2章 …`（数字可用阿拉伯或汉字，容忍空格）。
 *
 * ⚠️ 原实现只有汉字大题型 `一、`，**`第N章/第N节` 一律识别不到** ⇒ 答案册 165 道题的
 * `section` 全为空，题号在节内重启后无法区分（`#1` 出现 22 次）—— 题库要按
 * 「章 + 节 + 题号」做唯一键，缺了节就没法一一对应（2026-10-12）。
 */
const CHAPTER_HEAD = /^第\s*(\d{1,3}|[一二三四五六七八九十]{1,3})\s*章[　\s]*(.*)$/;

/** 节标题：`第2节 牛顿第三定律` / `第2 节 …` / `第二节 …`（容忍数字与「节」之间的空格）。 */
const SECTION_HEAD = /^第\s*(\d{1,3}|[一二三四五六七八九十]{1,3})\s*节[　\s]*(.*)$/;

/**
 * 必刷题系列**非「第N节」形态**的节标题（2026-10-12 实测补）：
 * `专题 连接体动态平衡问题` / `全章综合测试` / `真题自测 考点复盘`。
 * 漏掉它们的后果与漏掉 `第N节` 一样：节内的题号重启（1..N 再来一遍）被并进上一节
 * → 同一节里出现多个 `1`，唯一键失效（题册节5 曾并进 4 组、答案册节5 并进 3 组）。
 */
const SECTION_HEAD_ALT = /^(专题[　\s]*(.{0,26})|全章综合测试\s*(.{0,26})|真题自测[　\s]*(.{0,26}))$/;

/**
 * **目录页锚**（B-62，2026-11-22）：目录页的标题行（「CONTENTS 目录」「目录 CONTENTS」）。
 * 页内含此锚 ⇒ 整页是目录页，抑制开题（rule-engine 页级守卫消费）。
 * 全库实测（2026-11-22）：该形态仅 2026 新高考版 p1-p4（目录 5 页每页都有锚），其余 36 册 0 命中
 * ⇒ 零误伤。正文真题行不含此形态。
 */
export const TOC_PAGE_ANCHOR = /^(CONTENTS|目\s*录)\s*(?:CONTENTS|目\s*录)?$/;

/**
 * 教材类教辅的栏目标题（不是题，也不是正文）：
 * `教材知识萃取 回归教材，萃精华` / `教材素材变式 多维变式，夯基础`；
 * 以及 `变式1 磁现象和磁场` 这类小节标题（题号在变式内从 1 重启）。
 * 实测（2026-10-28《教材基础练 磁场/电路》）：漏掉它们时，栏目标题会被并进上一题
 * 的题干/选项（电路 p1 选项 D 里混进「教材知识萃取…答案 P046」）。
 */
const BAND_HEAD =
  /^[☑□▶■●◆◇○•·\-—]?\s*(教材知识萃取|教材素材变式|教材实验\s*\d+|教材知识\s*\d+|教材模型\s*\d+|教材模型攻略|大单元素养聚焦|素养演练|单元设计)/;
/**
 * 教辅栏目板块的**序号**（`教材实验 10 长度的测量…` → `"10"`），用于「整块无题号时按栏目序号开题」
 * （`DECISIONS §79`）。只认 `教材实验 N`：其它板块（教材素材变式/教材知识萃取/素养演练）没有序号，
 * 返回 null ⇒ 不开题。
 */
export function bandOrdinal(title: string): string | null {
  const m = /^[☑□▶■●◆◇○•·\-—]?\s*教材实验\s*(\d{1,2})(?!\d)/.exec(title.trim());
  return m && m[1] ? m[1] : null;
}

const VARIANT_HEAD = /^[☑□▶■●◆◇○•·\-—]?\s*变式\s*(\d{1,2})[　\s]+(.{1,30})$/;

/**
 * 必刷题页顶的**分组行**：`必刷知识T1~2、4~5、7~8、10、12`
 * （可含 必刷方法/必刷考点，段间用 `&`/空格连接，也会拆成两个块）。
 * 它只在**节起点**出现，且列出该节的题号集合 ⇒ 既当节边界信号，又当**独立校验源**。
 */
const T_LINE = /必刷(?:知识|方法|考点|题型)\s*T/;

/** 该块是不是 T 分组行 */
export function isTLine(text: string): boolean {
  return T_LINE.test(text);
}

/**
 * 解析 T 分组行里的题号集合：`T1~2、4~5、7~8、10、12` → [1,2,4,5,7,8,10,12]。
 * 支持 `~`/`～`/`-` 区间、`、`/`,`/`&` 分隔；不是 T 行返回 null。
 * 用途：确定性校验「该节的题号集合是否恰好是 T 行列出的那批」。
 */
export function parseTLine(text: string): number[] | null {
  if (!T_LINE.test(text)) return null;
  const out = new Set<number>();
  for (const m of text.matchAll(/T\s*([\d、~～\-&\s]+)/g)) {
    for (const part of (m[1] ?? "").split(/[、&,，\s]+/)) {
      const range = /^(\d{1,3})\s*[~～\-]\s*(\d{1,3})$/.exec(part);
      if (range) {
        const a = Number(range[1]);
        const b = Number(range[2]);
        for (let i = a; i <= b && i - a < 200; i++) out.add(i);
        continue;
      }
      const one = /^(\d{1,3})$/.exec(part);
      if (one) out.add(Number(one[1]));
    }
  }
  return out.size ? [...out].sort((x, y) => x - y) : null;
}

/** 行内次要括号编号（用于识别 "（1）…；（2）…" 小题列表行） */
const SECOND_PAREN_TAG = /[（(]\s*\d{1,2}\s*[)）]/;

/** 汉字大题编号：一、 / 二、 / 三四、 （顶多两位，避免误吃正文） */
const CHINESE_SECTION = /^([一二三四五六七八九十]{1,2})[、．.]\s*/;

/** 参考答案区标识：只认**带答案语义的完整词形**
 * （参考答案 / 参考答案及解析 / 答案及解析 / 答案与解析 / 试题答案 / 答案解析）。
 *
 * ⚠️ **不接受裸 `解析`**（2026-10-29，`DECISIONS §71`）：教辅正文里 `【解析】` 会被上游拆成
 * 碎片块，其中一块的文本恰好就是 `解析`（实测 `答案册-合订本` p77 有个 21×11px 的碎片）。
 * 裸 `解析` 一旦被当成答案区标识，引擎就**不可逆**切进 answers 模式，后半册全部静默变成
 * 「答案续行」—— 该册题数从 1108 掉到 503，且零条 review。
 * 同理不接受裸 `答案`（碎片风险一样）。
 *
 * 调用方还需叠加**位置守卫**（见 `rule-engine.ts` 的 `case "answer_zone"`）：
 * 这些词形也会出现在封面/扉页/页脚上，纯文本判据分不开。
 */
function isAnswerZone(s: string): boolean {
  // 剥前置「一、」与**括号包裹**（`DECISIONS §82`）：夸克系题库的答案页标题长这样 ——
  // `(答案&解析)`。原判据只认行首直接是「答案…」，括号一挡就整页失效，
  // 于是 8 页的《23必刷题 光学》后 3 页被当成题目继续切（实测切出 16 道假题，
  // 内容是【解析】，`【解析】` 字样与原卷页图逐字对上）。
  const body = s
    .replace(/^[一二三四五六七八九十]{1,2}[、．.]\s*/, "")
    .replace(/^[(（]\s*/, "")
    .replace(/\s*[)）]$/, "");
  return /^(参考答案?(及|与|附|&|＆)?(解析)?|答案(及|与|附|&|＆)?解析|试题答案|答案解析?)([:：]|$)/.test(
    body,
  );
}
const ANSWER_ZONE_GUARD = isAnswerZone;

/** 选项行：行首单字母 + 分隔符，如 A． / B. / C) / D、 */
const OPTION_LINE = /^([A-Ha-h])\s*[.．、)）:：]/;

/**
 * **方框内编号列表的锚点**：行首实心三角 + 编号（`▶1.` / `▶2、`）。
 *
 * 为什么单独认它：教辅用「方法技巧 / 易错警示」这类**方框**放辅助说明，
 * 方框内的条目会自带编号（`▶1. …` `2. …` `3. …`），**它们不是题目**。
 * 而 `ARABIC_QUESTION` 只看行首形状 ⇒ `2.` `3.` 会被当成题号，切出**假题**。
 *
 * 实测（2026-10-12 用户指出，2026-10-14 定位）：答案册 p15 的
 * `方法技巧·等时圆模型` 方框里是三条图示说明（图甲/乙/丙）：
 * ```
 * ▶1. 质点从竖直圆环上沿不同的光滑弦上端由静止开始滑到环的最低点所用时间相等，如图甲所示.
 * 2. 质点从竖直圆环上最高点沿不同的光滑弦由静止开始滑到下端所用时间相等，如图乙所示.
 * 3. 两个竖直圆环相切且两圆环的竖直直径均过切点，…如图丙所示.
 * ```
 * 其中 `2.` `3.` 被切成两道假题，插在真题号 1 与 2 之间 ⇒ 组内序列变成
 * `1,2,3,2,3,4…`（看起来「从 3 回退到 2」，实为两道假题）。`▶1.` 因行首 `▶` 侥幸躲过。
 *
 * 为什么用 `▶N.` 当锚点而不是「方框头关键词」：锚点**自带编号**，才能确定方框里是
 * 「编号列表」；实测 25 处方框里只有 1 处带编号列表，其余都是无编号的 `▶` 段落
 * ⇒ 用锚点触发，爆炸半径最小（无编号方框完全不受影响）。
 */
const BOX_LIST_BULLET = /^▶\s*([1-9]\d{0,2})\s*[.．、)）]/;

/** 行首若是方框编号列表锚点（`▶N.`），返回其编号；否则 null。 */
export function matchBoxListItem(line: string): number | null {
  const m = BOX_LIST_BULLET.exec(line.trimStart());
  return m ? Number(m[1]) : null;
}

/**
 * 该行是否**长得像答案条目**：`N.` 之后紧跟 答案字母 / 小问括号 / 数学源码 / 【解析】 / 必刷标签。
 *
 * 用途：**方框守卫的收窄条件** —— 方框内编号列表只吞**不像答案条目**的行。
 * 为什么需要这道 AND 条件（对抗性审查发现的静默误吞路径）：
 * 设想某方框有 k 条编号条目，紧跟其后的**真题号恰好是 k+1**（例如方框 2 条、下一条真题是 3）
 * —— 只按「序号恰好 +1」判，那道**真题会被静默吞进方框**，而 N4 因为「有抑制记录」也不会变红。
 * 加这道条件后：真答案条目（`2.B必刷模型…` / `9.$(1)…$` / `6. (1)…`）带答案形态 ⇒ 不吞。
 *
 * 实测支撑（答案册 165 条真题首行）：**164 条**符合此形态，唯一例外是 p10 的 `10.`（答案在下一行）。
 * ⇒ 判据取最严（AND），宁可漏（漏了会被 audit 的 N7 组内回退抓住），不可错。
 */
const ANSWER_SHAPE = /^[1-9]\d{0,2}\s*[.．、)）]\s*(?:[A-H]{1,4}(?![A-Za-z])|[（(]|\$|【|必刷)/;

export function looksLikeAnswerEntry(line: string): boolean {
  return ANSWER_SHAPE.test(line.trimStart());
}

/**
 * 页面家具行：教辅每页页眉的固定装饰行（"刷基础 计划用时【】分钟·答案D11"、
 * "必刷知识T1~2、必刷考点T6"），以及艺术字 logo 块（单字"刷"）。
 * MinerU 对它们的去留不稳定（有的页丢进 discarded_blocks，有的页留在正文），
 * 留在正文时会被上一页跨页未关的题吞进题干/选项（2026-10-07 p4 假第5题实证）。
 * 判定只用于「页顶带的跳过」，不影响正常题目内容。
 */
const FURNITURE_LINE = /计划用时|必刷(?:知识|方法|考点|题型)|答案\s*[A-Z]?\d+|高考基础练|对应练见/;

export function isPageFurniture(text: string): boolean {
  const s = text.trim();
  return s === "刷" || FURNITURE_LINE.test(s);
}

/**
 * 首行是否以**题号**开头（含小问形态）。
 *
 * 用途：**页眉家具守卫必须让位于题号**。
 * 实测（2026-10-12）：答案册的题号行天然带「必刷知识/方法/考点」标签 ——
 * MinerU 把标签行并进了题号行，块文本形如 `7. CD 必刷知识·摩擦力`。
 * 它同时命中「页顶带」与 `FURNITURE_LINE` 的 `必刷(知识|方法|考点)` ⇒ 整块被当页眉丢弃，
 * **连题号一起扔掉**（答案册 162 个题号里漏了 16 个，全是这个原因）。
 * 题号是显式结构信号，优先级高于模糊的家具关键词。
 */
export function startsWithQuestionNumber(line: string): boolean {
  const s = line.trimStart();
  return ARABIC_QUESTION.test(s) || BARE_BADGE_QUESTION.test(s) || PAREN_QUESTION.test(s);
}

/**
 * 物体列举守卫：「字母+顿号+字母」是物理题干高频的对象列举
 * （"A、B用两根轻绳连""A、B、C均处于平衡"），不是选项行。
 * 误判后果严重：伪选项 A 占住 expectOptionKey，后续真选项全部
 * 被「键不连续」裁决挤成乱序、整组丢失（2026-10-07 真实 15 页回归，
 * 4 道题因它丢选项）。真实选项「A、xxx」正文紧跟字母的情形极罕见，可牺牲。
 */
function isObjectEnumeration(marker: string, rest: string): boolean {
  return marker.endsWith("、") && /^[A-Ha-h]/.test(rest);
}

/**
 * 答案区条目：题号开头（答案区内的 "1．B"），复用题号模式两分支结构。
 * 与 ARABIC_QUESTION 同款守卫：半角点后接数字（0.5…/0 . 5…）不当作题号前缀；
 * 分支 1 同款 \s* 容忍（"1 . B" 可解析），负前瞻跳过空白后断言非数字。
 * 域约束同 ARABIC_QUESTION：首位数字 1-9（`0` 不是题号，见其注释）。
 */
const ANSWER_ENTRY = /^([1-9]\d{0,2})\s*\.(?!\s*\d)\s*(\S.*)$|^([1-9]\d{0,2})\s*[．、)）]\s*(\S.*)$/;

/**
 * 「题号后紧跟数字答案」的歧义形态：`6.2 0.55` / `7.4 加强 向下` / `6. 600 K`。
 * 2026-12-15 实测（合订本答案册）：上游把题号与以数字开头的答案之间的空格吞掉，
 * `ARABIC_QUESTION` 的小数守卫 `(?!\s*\d)` 为防小数误判把它们全拒 ⇒ 6 条答案被并入上一题。
 * 消歧只靠结构信号：题号恰好等于调用方传入的期望下一题（同节 prev+1）。
 * 无上下文 / 期望不符 ⇒ 仍按小数拒，绝不因形状放行。
 */
const QUESTION_NUMBER_DIGIT = /^([1-9]\d{0,2})\s*\.\s*(\d.*)$/;

/**
 * **数字答案条目的「新组首题」识别**（2026-12-15 用户核查答案册 p175）：
 * 答案行形如 `1. 0.43 0.32`（题号后空格 + 数字答案），被小数守卫拒掉后整题并入上一题。
 * 消歧不用任何计数阈值（「满 9 题」是拟合，不可靠），只用块流结构信号，三条缺一不可：
 *   ① 本行是「题号 + 分隔符 + 空格 + 数字」形（`DIGIT_RESTART_SHAPE`），且题号为 1
 *      （新组必从 1 开始；非 1 的数字答案行走 QUESTION_NUMBER_DIGIT 的期望续接路径）；
 *   ② 下一个文本块首行以 `【解析】` 开头（答案条目的解析紧随其后）；
 *   ③ 后方第一个强信号题号恰为 2（本组序列起始 1→2 连续，排除小数续行把
 *      「1.5 …」之类正文数字误认成新组）。
 * 任一不满足返回 null，调用方退回原行为（并入当前题，不猜）。
 */
const DIGIT_RESTART_SHAPE = /^([1-9]\d{0,2})\s*[.．、]\s+\d/;

export function matchDigitRestartQuestionNumber(
  line: string,
  nextLine: string | null | undefined,
  followingStrongNumber: number | null | undefined,
): string | null {
  const s = line.trimStart();
  const m = DIGIT_RESTART_SHAPE.exec(s);
  if (!m) return null;
  const num = Number(m[1]);
  if (num !== 1) return null;
  if (nextLine === null || nextLine === undefined) return null;
  if (!/^\s*【解析】/.test(nextLine)) return null;
  return followingStrongNumber === num + 1 ? (m[1] ?? null) : null;
}


function matchKind(ok: boolean, kind: TextMatch["kind"]): LineMatch {
  return ok ? ({ ok: true, kind, captured: "" } as TextMatch) : { ok: false, kind: "other" };
}

/** 尝试对某块首行做全部语言模式判定（按优先级：区间 > 大题 > 括号 > 题号 > 选项） */
/**
 * **页内噪声块**（不是正文，`DECISIONS §83`）：页中的答案标记（`[答案 P014]` / `答案 P049]`），
 * 以及被上游拆出的孤立括号 `()`。
 *
 * 只认「整块恰好是这些形态」，不做子串删除 —— 避免误伤正文里的「答案」二字。
 *
 * 为什么抽成函数：这条判据原先内联在 `rule-engine.process()` 里，而**板块开题路径**
 * 把收集到的块直接拼进题干、绕过了它 ⇒ 实测 `教材实验12` 的题干混进了 `答案 P049]`。
 * 同一判据两处实现必然漂移，提出来共用。
 */
/**
 * **真题的教材出处标注**（`DECISIONS §84`）：`[鲁科版必修二 P108 第5题设问变式]`、`[多选][人教版…]`。
 *
 * 用途：`教材知识萃取` 板块里混着两类东西 —— 知识条目（`定义:/内容:/表达式:/1. 公式：`）
 * 与**带出处标注的真题**。原来的 `extractBand` 一刀切抑制**所有**编号，把真题也丢了
 * （实测机械能守恒 p7 的 `1[粤教版必修二P114第4题拓展变式]不考虑空气`、
 * `4[多选][鲁科版必修二P34第1题模型变式]如图所` 两道真题没有切成题）。
 *
 * 用「教材版本名 + 版」当白名单：知识条目不会长这样，真题一定带它。
 */
export function hasTextbookSource(text: string): boolean {
  return /\[(人教|鲁科|粤教|沪科|教科|苏教|北师大|外研|冀教|湘教)版/.test(text);
}

/**
 * **广告申领编号行守卫**（2026-12-15 用户核查 p282，与主仓同口径）：封底广告页奖金申领说明
 * `1. 班主任的任教学校…` / `2. 你的姓名、联系电话…` 不是题号。仅匹配确切形态，与物理设问零交集。
 */
export function isPromotionClaimLine(line: string): boolean {
  const s = line.trim();
  return (
    /^[1-9]\d{0,2}\s*[.．、]\s*班主任的任教学校/.test(s) ||
    /^[1-9]\d{0,2}\s*[.．、]\s*你的姓名、联系电话/.test(s)
  );
}

export function isPageNoiseLine(text: string): boolean {
  const t = text.trim();
  return /^\[?答案\s*[A-Z]?\d+\]?$/.test(t) || /^[（）()\s]+$/.test(t);
}

/**
 * 块首行 → 语言层标签。
 *
 * @param line 块首行
 * @param expectedNext 期望的下一题题号（上一题 + 1）；**只用于「徽标题号」弱信号分支的
 *   序号佐证**（`DECISIONS §97`）。未知（首题 / 刚过节标题）时传 `null` 或省略，
 *   此时不施加该守卫，行为与加守卫前一致。
 */
/**
 * @param {string} line
 * @param {number|null} expectedNext
 * @param {{ nextLine?: string | null; followingStrongNumber?: number | null }} [ctx]
 * @returns {LineMatch}
 */
export function matchFirstLine(line: string, expectedNext: number | null = null, ctx?: { nextLine?: string | null; followingStrongNumber?: number | null }): LineMatch {
  const s = line.trimStart();

  if (isPromotionClaimLine(s)) return { ok: false, kind: "other" };

  if (ANSWER_ZONE_GUARD(s)) {
    return matchKind(true, "answer_zone");
  }

  // 章 / 节标题先于题号判定：它是「题号在节内重启」的**唯一上下文来源**，
  // 缺了它就没法把「题号」变成唯一键（见 CHAPTER_HEAD 注释）。
  // 长度守卫：题干里出现「第2节」字样通常不在行首，且在行首时整行不会很短。
  if (s.length <= 40) {
    const ch = CHAPTER_HEAD.exec(s);
    if (ch) {
      return { ok: true, kind: "chapter", captured: numeralToArabic(ch[1] ?? ""), title: (ch[2] ?? "").trim() };
    }
    const sec = SECTION_HEAD.exec(s);
    if (sec) {
      return { ok: true, kind: "section", captured: numeralToArabic(sec[1] ?? ""), title: (sec[2] ?? "").trim() };
    }
    const alt = SECTION_HEAD_ALT.exec(s);
    if (alt) {
      const title = (alt[2] ?? alt[3] ?? alt[4] ?? "").trim();
      return { ok: true, kind: "section", captured: "", title: title || s };
    }
    const band = BAND_HEAD.exec(s);
    if (band) {
      return { ok: true, kind: "section", captured: "", title: s, band: true };
    }
    const variant = VARIANT_HEAD.exec(s);
    if (variant) {
      return {
        ok: true,
        kind: "section",
        captured: "",
        indexNumeral: variant[1] ?? "",
        title: s.slice((variant[0] ?? "").length).trim(),
      };
    }
    const section = CHINESE_SECTION.exec(s);
    if (section) {
      return {
        ok: true,
        kind: "section",
        captured: "",
        indexNumeral: section[1] ?? "",
        title: s.slice((section[0] ?? "").length).trim(),
      };
    }
  }

  const paren = PAREN_QUESTION.exec(s);
  if (paren) {
    // 一行（1）…（2）… 并列的「小题列表行」最常见形态是题干续行/解答题述要，
    // 行内出现第二个括号编号 → 不是独立题切口，按普通文本处理
    const rest = s.slice((paren[0] ?? "").length);
    if (SECOND_PAREN_TAG.test(rest)) {
      return { ok: false, kind: "other" };
    }
    // **小问**，不是题号：由决策层并入当前题（见 PAREN_QUESTION 注释）
    return { ok: true, kind: "sub_question", captured: paren[1] ?? "" };
  }

  const arabic = ARABIC_QUESTION.exec(s);
  if (arabic) {
    /**
     * **折行残片守卫**（`DECISIONS §78`）：`1)条刻线的总长度相等。常见的几种卡尺分类`
     * 是原文 `(n-1)条刻线…` 被 PDF 折断后的尾巴，不是题号。
     *
     * 判据只有一条：分隔符后**紧跟量词/标签字**（与 `§77` 的 `GLUED_NOT_QUESTION_CHARS`
     * 同一份语义；此处内联，避免跨定义顺序引用）。真题号后面接的是「下列/如图/某」这类
     * 起句字，不会是「条/个/种/题/页」。
     * 宁漏不误：真出现 `1)条…` 的真题会退回题干，不会凭空造题。
     */
    const tail =
      /^[1-9]\d{0,2}\s*[．、)）]([题个种条根块只张段次名位台辆本页章节道项分度所示米秒])/.exec(s);
    if (tail) return { ok: false, kind: "other" };
    /**
     * **N) 后接汉字残行守卫**（2026-12-15 用户核查 p256）：块 `3)为了得到平抛物体的运动轨迹…`
     * 是上一题第（3）小问的题干续行（括号被上游读丢）。`N)` 形态后面直接跟汉字、且题号
     * 不是期望下一题（或无上下文）时按残行拒；正好续接则放行，真变式题不受影响。
     * 窄口径：仅 `)` 分隔符；`.、）` 后接数字的形态走上方停靠守卫与纯公式守卫。
     */
    if (/^[1-9]\d{0,2}\s*\)\s*[\u4e00-\u9fff]/.test(s)) {
      const num = Number(arabic[1] ?? arabic[2] ?? "");
      if (expectedNext === null || num !== expectedNext) {
        return { ok: false, kind: "other" };
      }
    }
    /**
     * **顿号后接数字续行守卫**（2026-12-15 用户核查 p244）：原文块
     * `2、1.40.保持光的入射方向…` 是 #4 题干中段残行（`1.40.` 是编号 `1.4` 后跟 `.0` 的碎读），
     * 但顿号分支让整行直接认成题号 2 ⇒ 切出假题、与真 #2 撞号。
     * 判据：分隔符（、.．)）后紧跟数字，且读出的题号不是 expectedNext（或无上下文）⇒ 按续行拒；
     * 序号正好续上则放行（真题号后是数字答案的形态仍须能切）。
     */
    const listEnum = /^[1-9]\d{0,2}\s*、\s*\d[\u4e00-\u9fff]/.test(s);
    if (/^[1-9]\d{0,2}\s*[、.．)）]\s*\d/.test(s)) {
      const num = Number(arabic[1] ?? arabic[2] ?? "");
      if (listEnum || expectedNext === null || num !== expectedNext) {
        return { ok: false, kind: "other" };
      }
    }
    /**
     * **纯小问标记碎块守卫**（B-63，2026-11-22）：OXR 把原卷小问标记 `(2)` 读丢
     * 开括号成独立碎块「2)」（2026 新高考版 p249 实测：第 6 题小问 (2) 的标记被
     * 读成独立块 → 切出假题号 2，吞掉真题 6 的小问正文「则水柱的电阻…」，
     * 与真题 2 撞 bank 唯一键 17|66|2、并造成答案位倒挂——原卷 page-249.png 裁定：
     * 该处无题号，是真题 6 小问 (2) 的标记）。真题「N)」形态后面必有正文（同行
     * 题干），整行只剩「N)」必是折行/碎读残片 —— 拒绝，内容并入当前题不丢。
     */
    if (/^[1-9]\d{0,2}\s*[)）]$/.test(s)) return { ok: false, kind: "other" };
    /**
     * **裸题号（独占一行 `N.` / `N．` / `N、`）序号守卫**（2026-12-15）：
     * 答案册 p75 答案 #16 末尾「$m_A/m_B=2$ 或 5.」的「5.」被 `ARABIC_QUESTION` 的
     * `(?!\d)` 命中（点后无字符也算非数字）⇒ 从答案中间切出假 #5（后接小问续行 (3)…）。
     * 光学卷（`23必刷题 光学`）确实有「题号独占一行、题干下一栏」的版面，所以不能一律拒：
     * 只要求序号衔接（题号 = 上一题+1）或 `expectedNext === null`（节首/首题，重启无参照）。
     * 其余（如 #16 之后的「5.」）按续行处理，内容并入当前题不丢。
     */
    if (/^[1-9]\d{0,2}\s*[.．、]$/.test(s)) {
      const num = Number(arabic[1] ?? arabic[2] ?? "");
      if (expectedNext !== null && num !== expectedNext) return { ok: false, kind: "other" };
    }
    /**
     * **纯公式行守卫**（B-61，2026-11-22）：编号推导方程行
     * `1. $mgh+W=\frac{1}{2}…$` 被切成假题（实测 6维解析册 p40 b52 → q298，
     * 证据 docs/evidence/2026-11-22-6维解析册-假题q298-动能定理编号方程.png）。
     * 判据（最严 AND）：① 分隔符后紧跟 `$`；② 整行无汉字。
     * 真题的公式行后面必然跟中文正文（「下列说法…/则…/求…」），纯公式行是
     * 解答步骤编号方程的唯一形态 —— 两条同时成立才拒绝，宁漏不误。
     */
    const after = s.replace(/^[1-9]\d{0,2}\s*[.．、)）]\s*/, "");
    if (/^\$/.test(after) && !/[\u4e00-\u9fff]/.test(after)) {
      // 收窄（2026-12-15 用户核查）：不带 `=` 的物理量式（如 `4. $p_{0}V$ 28` 的答案）
      // 不再连坐；仅「带等号的推导方程行」按 B-61 拒，无等号时还要题号续得上才放行。
      const num = Number(arabic[1] ?? arabic[2] ?? "");
      const sequential = expectedNext !== null && num === expectedNext;
      if (after.includes("=") || !sequential) {
        return { ok: false, kind: "other" };
      }
    }
    return { ok: true, kind: "question_no", captured: arabic[1] ?? arabic[2] ?? "" };
  }

  // 小数守卫拒掉的形态：题号恰好续上期望题号才放行（见 QUESTION_NUMBER_DIGIT 注释）。
  if (expectedNext !== null) {
    const d = QUESTION_NUMBER_DIGIT.exec(s);
    if (d && Number(d[1]) === expectedNext) {
      return { ok: true, kind: "question_no", captured: d[1]! };
    }
  }

  // 数字答案的新组首题（见 matchDigitRestartQuestionNumber）：结构信号三条 AND，
  // 不满足不认——小数续行（`1.5 s内…`）没有「次行【解析】+ 后方强题号 2」的组合。
  const restarted = matchDigitRestartQuestionNumber(s, ctx?.nextLine ?? null, ctx?.followingStrongNumber ?? null);
  if (restarted !== null) {
    return { ok: true, kind: "question_no", captured: restarted };
  }

  const badge = BARE_BADGE_QUESTION.exec(s);
  if (badge) {
    /**
     * **弱信号守卫**（2026-10-31，`DECISIONS §97`）：
     * `BARE_BADGE_QUESTION` 有两条分支 ——
     *   ① 数字 + `[`/`【` 或四位年份（**有出处标注/年份佐证**，强信号）；
     *   ② 数字 + 空格 + 汉字（**纯形状**，弱信号）。
     * ② 当初是为「题号印在彩色方块里、OCR 只拿到数字」而开的，但形状太松：
     * 实测《教材基础练 磁场》原卷页图 —— `10 月 5 日晚,我国多地出现绝美极光…`
     * 被判成题号 **10**（真相是第 3 题，`10` 来自「2024 年 10 月 5 日」）；
     * `16 第3题设问变式]Oxy坐标…` 被判成题号 **16**（真相是变式 2 的第 3 题，
     * `16` 来自出处标注「人教版选修二 P16」）。两处都切出了「题号错 + 题干从中间起 +
     * 与真题重复」的假题 —— 而假题会污染题库/配对/题号审计，比漏切危险。
     *
     * 守卫（只作用于弱信号分支）：必须有**序号佐证**才认 ——
     * 等于上一题 + 1（强信号），或是本组第一题（`1`，题号重启的正规形态）。
     * 两者都不是 ⇒ 不放行，退回普通文本（正文并入当前题，不丢内容）。
     * 代价：徽标题号若真跳号会漏切 —— 按 L2「宁可漏判也不能误判」取此口径。
     * `expectedNext === null`（无上下文：首题/刚过节标题）时不判，保持原行为。
     */
    const weak = badge[1] === undefined;
    /**
     * **前置页导航守卫**（B-62，2026-11-22）：封面导览行「1 刷基础 / 3刷提分 /
     * 5 刷实验 6 刷情境…」是必刷题系列**封面栏目导航**（全库实测：仅 2026 新高考版
     * 封面 8 处、正文 0 处），数字+空格+汉字落入弱信号分支②且文档首题无序号佐证
     * （`expectedNext === null` 放行）→ 切出「封面+目录拼合」假题 q0。
     * 导航词锚定、不依赖上下文，直接拒绝 —— 封面块并入当前题或作无主块，
     * 内容在 stages 的 discarded/uncovered 可见，不静默。
     */
    if (/^[1-9]\d{0,2}\s*刷(基础|提分|难关|实验|情境|真题|综合)/.test(s)) {
      return { ok: false, kind: "other" };
    }
    if (weak && expectedNext !== null) {
      const num = Number(badge[2]);
      // 2026-12-15：原先 `|| num === 1` 无条件放行，导致答案册续行 `1 所示…` / `1 滴油酸…`
      // 在 #7→#8、#4→#5 中间被切成假的第 1 题。真正的节重启时调用方传 null，不需要这个例外。
      if (num !== expectedNext) return { ok: false, kind: "other" };
    }
    return { ok: true, kind: "question_no", captured: badge[1] ?? badge[2] ?? "" };
  }

  const opt = OPTION_LINE.exec(s);
  if (opt) {
    const rest = s.slice(opt[0].length);
    if (!isObjectEnumeration(opt[0], rest)) {
      const key = (opt[1] ?? "").toUpperCase();
      return { ok: true, kind: "option", captured: "", optionKey: key };
    }
  }

  return { ok: false, kind: "other" };
}

/** 答案区条目：题号 + 答案文本。只在答案区内调用 */
export function matchAnswerEntry(line: string): { number: string; text: string } | null {
  const m = ANSWER_ENTRY.exec(line.trimStart());
  if (!m) return null;
  return { number: m[1] ?? m[3] ?? "", text: (m[2] ?? m[4] ?? "").trim() };
}

/** 剥离块首的题号前缀，返回纯题干（如 "1．设集合 A=..." → "设集合 A=..."）。
 * 分支 1 与 ARABIC_QUESTION 同款：数字与半角点间空格容忍、负前瞻跳空白后断言非数字、
 * 首位数字 1-9，保证「判定层接受的题号形态，剥离层一定剥得掉」（"1 . 设" 剥为 "设"），
 * 也保证「判定层拒的（`0.$5…`），剥离层一个字都不动」（题干原文必须原样保留）。 */
/**
 * **题号黏正文**识别（`DECISIONS §77`）：`2为了减少阻力对实验结果的影响…`
 *
 * 为什么单独一个函数而不是放宽 `ARABIC_QUESTION`：`ARABIC_QUESTION` 只认
 * `N.` / `N、` / `N[` 等**有分隔符**的形态。而实验题的题号常直接黏在正文前
 * （实测 `机械能守恒` p13：`2为了减少阻力…`），既没点也没空格 ⇒ 整道实验题切不出来
 * （含实验标记的 8 页里 5 页 0 题，62%）。
 *
 * 为什么不能只靠形状：全量扫描「数字紧跟汉字」有 247 行，绝大多数是**续行**
 * （`30m,汽车减速…`、`45°时…`、`2m的货车…`）或**表格/栏目**内容
 * （`10分度、20分度`、`2必刷考点`）。放宽形状必然造出大量假题。
 *
 * ⇒ 判据取最严（AND，任一不满足即不认）：
 *   1. 行首是 1~2 位数字，**紧跟**一个汉字（无空格、无标点、无单位字母）；
 *   2. 该数字**必须等于上一题题号 + 1**（序号连续 —— 这是最强的信号，
 *      续行里的 `30m`/`45°`/`2m` 几乎不可能恰好等于上一题 +1）；
 *   3. 整行长度 ≥ 12（真题干是长句；`1所示`、`2所受…` 这类续行碎片更短）；
 *   4. 调用方保证：不在答案区、不在方框列表、不在教材知识萃取区、有当前题目。
 * @param line 块首行（已 trimStart）
 * @param expectedNext 期望的下一题题号（上一题 + 1）；未知时传 null
 * @returns 题号字符串；不满足判据返回 null
 */
/**
 * 「数字紧跟它 ⇒ 不是题号」的字：量词、标签字、比较/连接词。
 * 只收高置信的，宁可漏切也不造出假题（假题会污染题库与配对）。
 */
const GLUED_NOT_QUESTION_CHARS = /^[题个种条根块只张段次名位台辆本页章节道项分度所示米秒克牛伏安欧瓦焦倍比之与和及的了是有在]$/;

export function matchGluedQuestionNumber(line: string, expectedNext: number | null): string | null {
  if (expectedNext === null || !Number.isFinite(expectedNext) || expectedNext < 1) return null;
  const s = line.trimStart();
  const m = /^([1-9]\d{0,1})([\u4e00-\u9fa5])/.exec(s);
  if (!m) return null;
  const num = Number(m[1]);
  if (num !== expectedNext) return null;
  // 紧跟字守卫：数字后面接的是**量词/标签字**时，这个数字不是题号。
  // 实测反例（磁场 p4）：原文 `3题模型变式]如图所示…` —— 「3」是标签「第3题」的一部分，
  // 按题号切出来的题干以「题模型变式]」开头（标签残片），属于误报。
  // 名单只收「数字后接它必然不是题号」的字，宁漏不误。
  if (GLUED_NOT_QUESTION_CHARS.test(m[2] ?? "")) return null;
  // 长度守卫：真题干是长句。12 是实测下界（最短的真例 `2宇宙中存在一些…` 远长于 12；
  // 而 `1所示，粒子运动时间最长时轨` 这类续行碎片被这条挡住）
  if (s.length < 12) return null;
  return m[1] ?? null;
}

/**
 * **无题号真题块**（B-56 / B-50③，2026-11-20）：行首直接是出处标注，没有题号。
 *
 * 实测（M5-A 切 OXR 后）：OXR 解析**偶发丢掉行首题号**，块首变成
 * `2023 北京卷 [人教版…` / `[人教版必修二 P94 第 5 题设`；同一页里
 * `2.[粤教版…` / `4 2024 安徽卷` 又带着题号 ⇒ 不是格式差异，是上游逐块丢失。
 * 引擎认不出 ⇒ 整题丢失，或更糟：被并进上一题题干（《曲线运动》p15 实测）。
 *
 * 判据最严（AND）：行首是「四位年份 + 卷」或「`[` + 教材版本 + `版`」+ 块足够长。
 * 只回答「像不像真题开头」，**不回答题号**（号数由决策层向后反推）。
 * 宁漏不误：不满足返回 false，退回原行为（正文并入当前题），不硬切、不造假题。
 */
const UNNUMBERED_QUESTION = /^(?:\d{4}\s*\S{0,8}卷|\[(?:人教|鲁科|粤教|沪科|教科|苏教|北师大|外研|冀教|湘教)版)/;

export function matchUnnumberedQuestionLine(line: string): boolean {
  const s = line.trimStart();
  if (s.length < 12) return false;
  return UNNUMBERED_QUESTION.test(s);
}

/**
 * **标签折行残片**（B-50③）：出处标注被折行、且**带题号的前半段整块丢失**，
 * 只剩尾部 `第4题情境变式]…` / `[题设问变式]…`（实测《电路》p3、p11）。
 *
 * 与「标签正常折行」的区分：正常折行的前半段（`3[多选][鲁科版…`）本身就是题号块，
 * 会先开题，残片只是它的续行 ⇒ 传 `prevLine` 用于排除（`matchFirstLine` 认作题号即跳过）。
 */
const LABEL_FRAGMENT = /^(?:第\s*\d+\s*题|\[\s*题)\S{0,8}变式\]/;

export function matchLabelFragmentQuestionLine(line: string, prevLine: string | null): boolean {
  const s = line.trimStart();
  if (s.length < 8 || !LABEL_FRAGMENT.test(s)) return false;
  if (prevLine !== null) {
    const pm = matchFirstLine(prevLine);
    if (pm.ok && pm.kind === "question_no") return false;
  }
  return true;
}

/**
 * **强信号题号**（B-56 反推用）：`N.` / `N．、)）` / `N[` / `N【` / `N「` / `N`+四位年份。
 *
 * 为什么不能直接用 `matchFirstLine`：它的弱信号分支（`N 空格 汉字`，如 `1 被踢出后…`、
 * `32 第 15 题条件变式]…`）需要 `expectedNext` 佐证，而「向后反推」时没有该上下文 ⇒
 * 会把正文行误当题号（实测《机械能守恒》p4 的 `1 被踢出后…`、《运动和力》p8 的 `32 第 15 题…`）。
 * 强信号不依赖上下文，可安全用于反推。
 */
const STRONG_QUESTION_NO =
  /^(?:([1-9]\d{0,2})\s*\.(?!\s*\d)|([1-9]\d{0,2})[．、)）]|([1-9]\d{0,2})\s*(?=[\[【「]|\d{4}(?!\d)))/;

/** 折行残片守卫（与 {@link matchFirstLine} 的 `ARABIC_QUESTION` 分支同款）：`1)条刻线…` 不是题号。 */
const STRONG_TAIL_GUARD = /^[1-9]\d{0,2}\s*[．、)）][题个种条根块只张段次名位台辆本页章节道项分度所示米秒]/;

export function matchStrongQuestionNumber(line: string): number | null {
  const s = line.trimStart();
  const m = STRONG_QUESTION_NO.exec(s);
  if (!m || STRONG_TAIL_GUARD.test(s)) return null;
  const n = Number(m[1] ?? m[2] ?? m[3]);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * **题号重启头**（B-56 反推用）：跨过它题号会重启，「下一题号 − 1」不再成立 ⇒ 反推必须停。
 * 只含**重启编号**的头：章 / 第N节 / 专题·全章综合测试·真题自测 / 汉字序号 / 栏目标题
 * （`教材素材变式`、`教材知识萃取`、`教材实验 N`…）。
 * `变式 N`（VARIANT_HEAD）**不算**：实测《机械能守恒》p0 / 《万有引力》p3 / 《运动和力》p3，
 * 变式头两侧的题号是连续的（变式 1→#1、变式 2→#2…），跨它反推才正确。
 */
export function isNumberingRestartHeader(line: string): boolean {
  const s = line.trimStart();
  if (s.length > 40) return false;
  return Boolean(
    CHAPTER_HEAD.exec(s) ||
      SECTION_HEAD.exec(s) ||
      SECTION_HEAD_ALT.exec(s) ||
      CHINESE_SECTION.exec(s) ||
      BAND_HEAD.exec(s),
  );
}

export function stripQuestionPrefix(line: string): string {
  return line
    .trimStart()
    .replace(/^[1-9]\d{0,2}\s*\.(?!\s*\d)|^[1-9]\d{0,2}\s*[．、)）]/, "")
    .replace(/^[1-9]\d{0,2}\s*(?=[\[【「]|\d{4}(?!\d))|^[1-9]\d{0,2}\s+(?=(?!个|种|条|根|块|只|次|段|米|秒|名|位|张|台|辆|本|页|道|项)[\u4e00-\u9fa5])/, "")
    .replace(/^[（(]\s*\d{1,2}\s*[)）]/, "")
    .trimStart();
}

/**
 * 教辅栏目**板块内的知识小标题**（不是题号）——`DECISIONS §78`。
 *
 * 实测（2026-10-29《教材基础练 电路》p6 原卷页图）：栏目「教材实验 10 长度的测量」下面是
 * `1. 游标卡尺` + 【工作原理】+【读数方法】、`2. 螺旋测微器` + 【工作原理】…
 * 它们是**讲解条目**，不是题。当前引擎把它们当成题号 1、2，于是：
 *   ① 题库混进假题；② 同组题号重号；③ 「2. 螺旋测微器」那道假题一路延伸到 p7/p9/p10，
 *   把三页实验内容全吞进去。
 *
 * 判据取最严（AND，任一不满足即「是题」）：
 *   - 剥离题号后首行**没有句读**（`。，；：！？`）—— 题干是句子，小标题不是；
 *   - 分支 A：整块就是一行，且 ≤ 8 字（`游标卡尺` 4、`螺旋测微器` 5；`下列说法正确的是` 9 被挡）；
 *   - 分支 B：块内有 `【…】` 小标题，且首行 ≤ 18 字（`安阻法、伏阻法测电源电动势和内阻` 16）。
 * 宁可漏判（把知识条目当题）也不误判（把真题当知识条目）——漏判只是继续脏，误判是丢题。
 *
 * ⚠️ 调用方还必须保证「处于教辅栏目板块内」——本函数只看块的形状，不看上下文。
 */
export function isBandSubheading(text: string): boolean {
  const lines = text
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
  const first = lines[0];
  if (!first) return false;
  const head = stripQuestionPrefix(first).trim();
  if (!head) return false;
  if (/[。，,；;：:！!？?]/.test(head)) return false;
  // 顿号是**枚举标题**的特征（`安阻法、伏阻法测电源电动势和内阻`）；
  // 题干不会只有一串并列名词而没有任何句读。带顿号且 ≤20 字 ⇒ 小标题。
  if (/、/.test(head) && head.length <= 20) return true;
  if (lines.length === 1) return head.length <= 8;
  return head.length <= 18 && /【[^】]{1,12}】/.test(text);
}

/** 剥离块首的选项前缀，返回选项文本 */export function stripOptionPrefix(line: string): string {
  return line.trimStart().replace(/^[A-Ha-h]\s*[.．、)）:：]/, "").trimStart();
}

/** 选项键的期望后继（A→B…），用于验证选项组连续性 */
export function nextKey(key: string): string {
  return String.fromCharCode(key.charCodeAt(0) + 1);
}

/**
 * 粘连选项的后续标记：块内任意位置的 [A-H]+分隔符（允许与上文无空格粘连，如 "…上B.重力…"）。
 * 注意三点：
 * 1) 不校验后继字符——原 lookahead 方案（(?=[A-H][.．、)）:：]|$)）在 "B.3:5" / "B.重…"
 *    （标记后直接是选项正文）时拆不动，与测试契约矛盾；是否「整块为选项连排」交给
 *    splitConjoinedOptions 的块首标记守卫 + 调用方的门控裁决。
 * 2) 不带 /g 标志——非全局 exec 无 lastIndex 状态污染，每次都在「截到上一标记之后」的
 *    rest 上从头找首个标记（即下一个选项起点），语义恰好正确。
 * 3) 顿号带守卫：[、](?![A-Ha-h])——「设A、B接触」里的 "A、" 是物体列举不是选项
 *    边界（见 isObjectEnumeration），拆分时必须跳过，否则题干被拆出伪选项段。
 * 4) 不含右括号 )/）——物理公式 "(F+G)/2"（G=重力）里的 "G)" 是括号配对不是选项
 *    标记（2026-10-07 实证）；行首 "A) 选项" 形式由 OPTION_LINE 保留。
 */
const OPTION_SPLIT = /([A-H])\s*(?:[.．:：]|[、](?![A-Ha-h]))/;

/**
 * 粘连选项拆分：块内文本含多个连续选项标记时按标记切分（layout 行级展开缺失时的兜底，
 * 或某行本身含多个选项如 "A.3:4 B.3:5"）。题干文本（无连续 A-D 标记）返回空数组。
 * 注意：
 * - 只处理「块首为选项标记且块内另有 ≥1 个后续标记」形态；混入正文数字/字母、
 *   缺首标记的题干文本返回空（由上层走原路径）。
 * - 连续同键合并取更长文本：上游 MinerU 偶发整行重复
 *   （"C.M所受…大C.M所受…大小一定一直增加"），拆出 C、C 两个同键段会撞上
 *   expectOptionKey 门控误判「键不连续」而丢整组（2026-10-07 真实回归）。
 * - 仍不做非相邻同键去重：正文若重现同名标记（如 "A.x B.y A.z"），
 *   去重/连续性由 rule-engine 的 expectOptionKey 门控裁决（不连续即 settle+review+文本回退）。
 */
export function splitConjoinedOptions(text: string): { key: string; text: string }[] {
  const trimmed = text.trim();
  const first = /^([A-H])\s*(?:[.．)）:：]|[、](?![A-Ha-h]))\s*/.exec(trimmed);
  if (!first) return [];
  const out: { key: string; text: string }[] = [];
  let rest = trimmed.slice(first[0].length);
  let key = first[1]!.toUpperCase();
  for (;;) {
    const m = OPTION_SPLIT.exec(rest);
    if (!m) break;
    const seg = rest.slice(0, m.index).trim();
    if (seg) out.push({ key, text: seg });
    key = (m[1] ?? "").toUpperCase();
    rest = rest.slice(m.index + m[0].length); // 直接跳过本标记（如 "B."），继续找下一个
  }
  // 最后一段
  if (rest.trim()) out.push({ key, text: rest.trim() });
  // 连续同键合并（上游整行重复防护）：同名段取更长文本
  const merged: { key: string; text: string }[] = [];
  for (const seg of out) {
    const last = merged[merged.length - 1];
    if (last && last.key === seg.key) {
      if (seg.text.length > last.text.length) last.text = seg.text;
    } else {
      merged.push(seg);
    }
  }
  return merged;
}