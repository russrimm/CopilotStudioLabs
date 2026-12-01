/**
 * Color math shared by the deck builders: relative luminance, WCAG contrast, and "the nearest readable tone". Self-contained
 * (no imports) so both the training-deck design system and the topic-deck builder can use it without importing each other.
 */

function normalizeHex(input, fallback = "000000") {
  const cleaned = String(input || "").trim().replace(/^#/, "");
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) return cleaned.toUpperCase();
  if (/^[0-9a-fA-F]{3}$/.test(cleaned)) {
    return cleaned
      .split("")
      .map((ch) => ch + ch)
      .join("")
      .toUpperCase();
  }
  return fallback;
}

function blend(hexA, hexB, weightB) {
  const a = normalizeHex(hexA);
  const b = normalizeHex(hexB);
  const w = Math.max(0, Math.min(1, Number(weightB) || 0));
  const channel = (offset) => {
    const va = Number.parseInt(a.slice(offset, offset + 2), 16);
    const vb = Number.parseInt(b.slice(offset, offset + 2), 16);
    return Math.round(va * (1 - w) + vb * w)
      .toString(16)
      .padStart(2, "0")
      .toUpperCase();
  };
  return `${channel(0)}${channel(2)}${channel(4)}`;
}

function channelValue(hex, offset) {
  const v = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

/** Relative luminance of a hex color: 0 (black) to 1 (white). */
export function luminance(hex) {
  const h = normalizeHex(hex);
  return 0.2126 * channelValue(h, 0) + 0.7152 * channelValue(h, 2) + 0.0722 * channelValue(h, 4);
}

/** WCAG contrast ratio between two colors. */
export function contrastRatio(a, b) {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/**
 * `color` itself when it reads on every background at `min`; otherwise the nearest tone toward black (on light
 * backgrounds) or toward white (on dark ones) that does. The hue stays, so the look does not change.
 */
export function readableOn(color, backgrounds, min = 4.5) {
  const list = (Array.isArray(backgrounds) ? backgrounds : [backgrounds]).map((b) => normalizeHex(b));
  const start = normalizeHex(color);
  const passes = (c) => list.every((bg) => contrastRatio(c, bg) >= min);
  if (passes(start)) return start;
  const lightBackgrounds = list.reduce((sum, bg) => sum + luminance(bg), 0) / list.length > 0.4;
  const toward = lightBackgrounds ? "000000" : "FFFFFF";
  for (let step = 1; step <= 50; step += 1) {
    const candidate = blend(start, toward, step * 0.02);
    if (passes(candidate)) return candidate;
  }
  return toward;
}

/** A fill that carries white text at `min`: the color itself, or darkened just enough. */
export function fillForWhiteText(color, min = 4.5) {
  return readableOn(color, "FFFFFF", min);
}
