/** A level counts as towering when it holds more than this many times the median level's characters. */
const OUTLIER_RATIO = 4;
/** Cutting the axis only pays off when the tallest bar would otherwise be at least this many times the ceiling. */
const MINIMUM_OVERFLOW = 2;

/**
 * The y-axis ceiling and ticks for the level distribution, cut below the few levels that tower over
 * the rest (usually 1 and 60) so the others stay readable; null when every bar fits on one scale.
 */
export function levelAxisBreak(counts: number[]): { ceiling: number; ticks: number[] } | null {
  const sorted = counts.filter(count => count > 0).sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  if (!median) return null;
  const body = sorted.filter(count => count <= median * OUTLIER_RATIO);
  const tallest = body[body.length - 1];
  // Round steps, with one more above the tallest ordinary level so only cut bars reach the top.
  const power = 10 ** Math.floor(Math.log10(tallest / 4));
  const step = Math.max(1, [1, 2, 5, 10].map(factor => factor * power).find(candidate => candidate >= tallest / 4)!);
  const ceiling = (Math.floor(tallest / step) + 1) * step;
  if (sorted[sorted.length - 1] < ceiling * MINIMUM_OVERFLOW) return null;
  return { ceiling, ticks: Array.from({ length: ceiling / step + 1 }, (_, index) => index * step) };
}
