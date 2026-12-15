/** 把 agent 的最终文本拆成微信气泡。纯函数。 */

/**
 * 气泡边界只由显式隔断符决定：
 * - 只要出现 `[[分泡]]` 就拆，包括行内代码和 fenced code block
 * - 没有隔断符 → 整段一个气泡
 * - 换行、句号、代码块都不自动拆分
 *
 * maxBubbles / maxChars 保留参数兼容旧调用，但不再用于猜测边界。
 */
export const BUBBLE_SEPARATOR = '[[分泡]]';

export function splitBubbles(text) {
  return String(text || '')
    .split(BUBBLE_SEPARATOR)
    .map((part) => part.trim())
    .filter(Boolean);
}
