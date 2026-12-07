// @ts-check
/** @typedef {{ contentCount: number, tolerance?: number, note?: string }} RenderInkDocBaseline */
/** @typedef {{ version: 1, tolerance: number, docs: Record<string, RenderInkDocBaseline> }} RenderInkBaseline */
/** @typedef {{ configured: boolean, contentCount: number, tolerance: number, note: string }} ResolvedRenderInkBaseline */

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isRecord(value) {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

/**
 * @param {unknown} raw
 * @returns {string | null}
 */
export function validateRenderInkBaseline(raw) {
  if (!isRecord(raw)) return "基线必须是对象";
  if (raw["version"] !== 1) return "version 必须为 1";
  const tolerance = raw["tolerance"];
  if (typeof tolerance !== "number" || !Number.isSafeInteger(tolerance) || tolerance < 0) {
    return "tolerance 必须是非负整数";
  }
  const docs = raw["docs"];
  if (!isRecord(docs)) return "docs 必须是对象";
  for (const [doc, entry] of Object.entries(docs)) {
    if (!doc) return "docs 键不能为空";
    if (!isRecord(entry)) return `${doc} 的基线必须是对象`;
    const count = entry["contentCount"];
    if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 0) {
      return `${doc}.contentCount 必须是非负整数`;
    }
    const ownTolerance = entry["tolerance"];
    if (
      ownTolerance !== undefined &&
      (typeof ownTolerance !== "number" || !Number.isSafeInteger(ownTolerance) || ownTolerance < 0)
    ) {
      return `${doc}.tolerance 必须是非负整数`;
    }
    if (entry["note"] !== undefined && typeof entry["note"] !== "string") {
      return `${doc}.note 必须是字符串`;
    }
  }
  return null;
}

/**
 * @param {unknown} baseline
 * @param {string} docId
 * @returns {ResolvedRenderInkBaseline}
 */
export function resolveRenderInkBaseline(baseline, docId) {
  if (!isRecord(baseline) || !isRecord(baseline["docs"])) {
    return { configured: false, contentCount: 0, tolerance: 0, note: "" };
  }
  const entry = baseline["docs"][docId];
  if (!isRecord(entry)) return { configured: false, contentCount: 0, tolerance: 0, note: "" };
  const fallback = baseline["tolerance"];
  const tolerance = entry["tolerance"] ?? fallback;
  return {
    configured: true,
    contentCount: Number(entry["contentCount"]),
    tolerance: typeof tolerance === "number" ? tolerance : 0,
    note: typeof entry["note"] === "string" ? entry["note"] : "",
  };
}

/**
 * @param {unknown} baseline
 * @param {readonly string[]} docIds
 * @returns {string[]}
 */
export function missingRenderInkBaselineDocs(baseline, docIds) {
  return docIds.filter((doc) => !resolveRenderInkBaseline(baseline, doc).configured);
}

/**
 * @param {{ contentCount: number, ratio?: number }} ink
 * @param {ResolvedRenderInkBaseline} baseline
 * @returns {{ configured: boolean, over: boolean, baseline: number, tolerance: number, limit: number }}
 */
export function judgeRenderInk(ink, baseline) {
  const limit = baseline.contentCount + baseline.tolerance;
  return {
    configured: baseline.configured,
    over: baseline.configured && ink.contentCount > limit,
    baseline: baseline.contentCount,
    tolerance: baseline.tolerance,
    limit,
  };
}
