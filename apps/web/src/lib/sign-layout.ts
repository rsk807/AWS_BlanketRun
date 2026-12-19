/**
 * Layout for the physical name boards in the village. Pure, so it can be
 * tested without a browser: `measure` returns a line's width in metres when
 * set at a font size of 1 metre.
 *
 * Strategy, in order:
 *   1. One line at the standard size, widening the board up to `maxWidth`.
 *   2. One line, shrinking the type a little (never below the minimum).
 *   3. Two balanced lines at the standard size (or as large as fits).
 *   4. Last resort (a single unbreakable word): shrink until it fits.
 * The full name is always shown; nothing is clipped or truncated.
 */

export const SIGN = {
  /** Standard cap-to-descender size of the lettering, in metres. */
  font: 0.2,
  /** Smallest size a one-line name may shrink to before wrapping. */
  minFont: 0.17,
  padX: 0.15,
  padY: 0.1,
  lineHeight: 1.16,
  minWidth: 1.3,
} as const;

export interface SignLayout {
  lines: string[];
  /** Font size in metres. */
  font: number;
  width: number;
  height: number;
}

export function layoutSign(text: string, maxWidth: number, measure: (line: string) => number): SignLayout {
  const name = text.trim().replace(/\s+/g, " ");
  const inner = maxWidth - 2 * SIGN.padX;
  const build = (lines: string[], font: number): SignLayout => {
    const textW = Math.max(...lines.map((l) => measure(l) * font));
    return {
      lines,
      font,
      width: Math.max(SIGN.minWidth, textW + 2 * SIGN.padX),
      height: lines.length * font * SIGN.lineHeight + 2 * SIGN.padY,
    };
  };

  // 1 + 2: a single line, at the standard size or slightly smaller.
  const oneLine = measure(name);
  const oneLineFont = Math.min(SIGN.font, inner / oneLine);
  if (oneLineFont >= SIGN.minFont) return build([name], oneLineFont);

  // 3: two lines, split at the space that keeps them most even.
  const words = name.split(" ");
  if (words.length > 1) {
    let best: string[] = [name];
    let bestW = Infinity;
    for (let i = 1; i < words.length; i++) {
      const pair = [words.slice(0, i).join(" "), words.slice(i).join(" ")];
      const w = Math.max(measure(pair[0]), measure(pair[1]));
      if (w < bestW) {
        bestW = w;
        best = pair;
      }
    }
    return build(best, Math.min(SIGN.font, inner / bestW));
  }

  // 4: one long word.
  return build([name], inner / oneLine);
}
