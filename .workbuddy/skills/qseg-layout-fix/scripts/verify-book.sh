#!/usr/bin/env bash
# 按册验收：快照新鲜度 →（可选）重新转换+导出 → 几何审计 → 保真像素审计。
#
# 用法（仓库根目录）：
#   .workbuddy/skills/qseg-layout-fix/scripts/verify-book.sh <docId>[,<docId2>...]
#   .workbuddy/skills/qseg-layout-fix/scripts/verify-book.sh --reconvert <docId>[,<docId2>...]
#
# 说明：
#   - --reconvert 会改 data/out/<docId>/ 的 layout/stages/oxr-dedupe 快照（data 不入 git），单册 173 页约 8–9 分钟。
#   - 审计失败退出码非 0 不在这里吞掉；本脚本最后打印每步状态并返回非 0，方便上游/Agent 判断。
#   - 改完 scripts/ 或 stages/ 交付前仍必须跑 `npm run check`（全量门），本脚本只覆盖两类版式验收。
set -u
cd "$(dirname "$0")/../../../.." || exit 2

RECONVERT=0
if [ "${1:-}" = "--reconvert" ]; then
  RECONVERT=1
  shift
fi
DOCS="${1:-}"
if [ -z "$DOCS" ]; then
  echo "用法: $0 [--reconvert] <docId>[,<docId2>...]" >&2
  exit 2
fi

fail=0
step() {
  local name="$1"; shift
  echo ""
  echo "=== [$name] $* ==="
  "$@"
  local code=$?
  if [ $code -ne 0 ]; then
    echo "✗ [$name] 退出码 $code"
    fail=$((fail + 1))
  else
    echo "✓ [$name] 通过"
  fi
}

step "preflight" npm run preflight --silent

if [ "$RECONVERT" = "1" ]; then
  step "reconvert+export" npx tsx scripts/key-books-update.ts --only "$DOCS" --no-bank --jobs 1
fi

step "audit:geometry" npm run audit:geometry --silent -- --doc="$DOCS"
step "audit:fidelity" npm run audit:fidelity --silent -- --doc="$DOCS"

echo ""
echo "--- 报告位置 ---"
echo "几何: tmp/geometry-audit/report.json"
echo "保真: tmp/fidelity-audit/（按册明细与截图见该目录）"
echo "--- 汇总: $fail 个步骤未通过（交付前另跑 npm run check） ---"
exit $([ "$fail" -eq 0 ] && echo 0 || echo 1)