/**
 * latex-display.d.ts —— 展示层 LaTeX→Unicode 美化（纯显示用途，不改引擎数据）。
 * 实现见同目录 latex-display.js；红线：本目录不 import 引擎代码。
 */
export function prettifyLatex(text: string): string;
/** 展示用美化：公式交 KaTeX（vendored）；宽度模型/审计仍走 prettifyLatex。 */
export function stripSmilesWrapper(text: string): string;
export function prettifyLatexForDisplay(text: string): string;
export function separateOptionMarks(text: string): string;
export function spaceEmptyParens(text: string): string;
export function collapseImmediateRepeat(text: string): string;
export const KNOWN_COMMANDS: Set<string>;
export const STRUCTURAL_COMMANDS: Set<string>;
export function findCommandAmbiguities(text: string): { command: string; alternative: string; index: number }[];
