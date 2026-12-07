// Pin placement maths, written once for every renderer: the web PinComment
// (kit-ui) and the React Native one (kit-native) both use it. A pin is stored as
// x and y fractions (0 to 1) of the image box, so it stays on the same spot of
// the picture when the box resizes. Drawing and gestures stay with each renderer.

export type PinPoint = { x: number; y: number }

/** `n` held between 0 and 1. */
export const clampUnit = (n: number) => (Number.isNaN(n) ? 0 : Math.min(1, Math.max(0, n)))

/** A press's spot as 0 to 1 fractions of `rect`, clamped to the box. */
export function pointToFraction(
  clientX: number,
  clientY: number,
  rect: { left: number; top: number; width: number; height: number },
): PinPoint {
  const f = (v: number, size: number) => (size > 0 ? clampUnit(v / size) : 0)
  return { x: f(clientX - rect.left, rect.width), y: f(clientY - rect.top, rect.height) }
}

/** A pin's CSS-style percentage position, like "42%". */
export const pinPercent = (n: number) => `${clampUnit(n) * 100}%`

/** The first `count` words of `text`, with an ellipsis when it was longer. */
export function firstWords(text: string | undefined, count = 4): string {
  const words = (text ?? "").trim().split(/\s+/).filter(Boolean)
  return words.length > count ? `${words.slice(0, count).join(" ")}…` : words.join(" ")
}
