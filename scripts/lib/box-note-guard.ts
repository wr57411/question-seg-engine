/**
 * 非题目内容守卫（2026-12-16，主链/profile 导出器共用）
 *
 * 教辅里的两类内容不是题目，但切题规则会把它们切成假题，污染题号组/配对：
 * 1. **方框注释里的编号条目**：`关键点拨 / 易错提示 / 规律总结 / 知识归纳 / 方法技巧 / 实验攻略 …`
 *    之后的 `1. …` `2. …`（如 6维解析册 p3 刹车类问题注意事项、27版答案解析 p113 机械能变化量方法）。
 *    判据：进入方框后，编号后**不是答案字母开头**（`4. AC …` 才是真答案条目）⇒ 把行首 `N.`
 *    改成 `· `，内容保留、不再开题；遇到真答案条目/解析/标题/章节即退出方框。
 * 2. **封面/目录/宣传页**：`本书亮点展示`、`目录/索引`（多处 `……`）、`配套学习资源/扫码获取`、
 *    `为什么好题在天星` 等页面上的编号/年份行会被当题号。判据命中整页 ⇒ 给文本块加
 *    `【非题目】` 前缀（内容保留，显示层可见，不再匹配题号/板块头）。
 *
 * 只改块文本前缀，不删块；报告写入 `stages.json.boxNoteGuard`，可审计。
 */

export interface GuardBlock {
  kind: string;
  text?: string;
  firstLine?: string;
  fromOcr?: boolean;
  fromCorrection?: boolean;
}

export interface GuardPage {
  index: number;
  blocks: GuardBlock[];
}

export interface GuardDoc {
  pages: GuardPage[];
}

export interface GuardItem {
  page: number;
  blockIndex: number;
  from: string;
  to: string;
  reason: string;
}

export interface GuardReport {
  boxItemsNeutralized: number;
  pagesGuarded: number;
  blocksNeutralized: number;
  items: GuardItem[];
}

const BOX_HEAD_RE =
  /^(?:易错提示|易错警示|规律总结|知识归纳|方法技巧|关键点拨|实验攻略|模型透析|思维点拨|误区警示|归纳总结|特别提醒|温馨提示|模型分析|方法归纳|规律方法)\s*(?:>>>|>>|▶|$|\s)/;
const BOX_EXIT_RE =
  /^(?:第\s*\d+\s*[章节]|专题\s*\d+|教材知识\s*\d+|教材模型\s*\d+|第\s*\d+\s*讲|考点\s*\d+|【解析】|【参考答案】)/;
const TITLE_START_RE = /^(?:[A-H]{1,4}\s*)?(?:[突实]破点|考查点|命题点|创新点|情境解读|题图剖析)/;
const NUMBERED_RE = /^([1-9]\d{0,1})\s*[.．、)）]\s*(.*)$/;
const ANSWER_REST_RE = /^[A-H]{1,4}(?=[\s\u4e00-\u9fa5·•▶►\-—:：、]|$)/;
const REAL_ENTRY_REST_RE = /^(?:[A-H]{1,4}(?=[\s\u4e00-\u9fa5·•▶►\-—:：、]|$)|[（($【]|\d|[突实]破点|考查点|命题点|创新点|情境解读|题图剖析|必刷)/;

function trimLead(s: string): string {
  return s.trimStart();
}

export function guardNonQuestionContent(doc: GuardDoc): GuardReport {
  const report: GuardReport = { boxItemsNeutralized: 0, pagesGuarded: 0, blocksNeutralized: 0, items: [] };
  let boxActive = false;
  for (const page of doc.pages) {
    // ── 整页守卫：封面/目录/宣传页 ──
    const texts = page.blocks.filter((b) => b.kind === "text" && b.text).map((b) => b.text!.trim());
    const joined = texts.join("\n");
    const tocHits = texts.filter((t) => /(?:…{2,}|\.{4,}|·{4,})\s*\d{1,3}\s*$/.test(t)).length;
    const isMarketing = /本书亮点展示|夯实物理根基/.test(joined);
    const isToc = tocHits >= 4 && texts.length >= 10;
    const isPromo =
      /活动规则|你反馈，我有礼|活动说明|扫码反馈|奖励方案|配套学习资源|扫码获取|5年高考真题Word|为什么好题在天星|品控远超国标/.test(
        joined,
      );
    if (isMarketing || isToc || isPromo) {
      report.pagesGuarded++;
      const reason = isMarketing ? "封面/亮点展示页" : isToc ? "目录/索引页" : "宣传/增值页";
      page.blocks.forEach((b, idx) => {
        if (b.kind !== "text" || !b.text || b.text.startsWith("【非题目】")) return;
        const old = b.text;
        b.text = `【非题目】${old}`;
        b.firstLine = `【非题目】${b.firstLine ?? old}`;
        report.blocksNeutralized++;
        report.items.push({ page: page.index, blockIndex: idx, from: old.slice(0, 80), to: b.text.slice(0, 80), reason });
      });
      boxActive = false;
      continue;
    }

    // ── 方框注释编号列表 ──
    page.blocks.forEach((b, idx) => {
      if (b.kind !== "text" || !b.text) return;
      const t = b.text.trim();
      // 表头/参数行：`10 分度 | 1 | 9 | 0.1` 被弱徽标题号误认（教材基础练 p119）
      const tableRow = /^([1-9]\d{0,1})\s+(?=分度|刻度|量程|倍率|规格|型号|序号|页码)/.exec(t);
      if (tableRow) {
        const old = b.text;
        b.text = `· ${t.replace(/^[1-9]\d{0,1}\s+/, "")}`;
        b.firstLine = `· ${(b.firstLine ?? old).trim().replace(/^[1-9]\d{0,1}\s+/, "")}`;
        report.boxItemsNeutralized++;
        report.items.push({ page: page.index, blockIndex: idx, from: old.slice(0, 80), to: b.text.slice(0, 80), reason: "表头/参数行（非题号）" });
        return;
      }
      if (BOX_HEAD_RE.test(t)) {
        boxActive = true;
        return;
      }
      if (!boxActive) return;
      if (BOX_EXIT_RE.test(t) || TITLE_START_RE.test(t)) {
        boxActive = false;
        return;
      }
      const m = NUMBERED_RE.exec(t);
      if (!m) return;
      const rest = (m[2] ?? "").trim();
      if (REAL_ENTRY_REST_RE.test(rest) || rest.startsWith("【解析】") || rest.startsWith("【参考答案】")) {
        boxActive = false;
        return;
      }
      const old = b.text;
      b.text = `· ${rest}`;
      b.firstLine = `· ${(b.firstLine ?? old).trim().replace(/^[1-9]\d{0,1}\s*[.．、)）]\s*/, "")}`;
      report.boxItemsNeutralized++;
      report.items.push({
        page: page.index,
        blockIndex: idx,
        from: old.slice(0, 80),
        to: b.text.slice(0, 80),
        reason: "方框注释编号条目（非题目）",
      });
    });
  }
  return report;
}
