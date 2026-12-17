// KaTeX 0.19.1 的最小类型声明（vendored，仅暴露展示层用到的 renderToString）。
export interface KatexOptions {
  displayMode?: boolean;
  output?: "html" | "mathml" | "htmlAndMathml";
  throwOnError?: boolean;
  errorColor?: string;
  strict?: boolean | string | ((errorCode: string, errorMsg: string, token?: unknown) => string | undefined);
  trust?: boolean;
  macros?: Record<string, string>;
  [key: string]: unknown;
}
declare const katex: {
  renderToString(tex: string, options?: KatexOptions): string;
  version?: string;
};
export default katex;
