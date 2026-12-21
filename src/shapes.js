export const SHAPES = [['16:9', 16, 9], ['4:3', 4, 3], ['2.39:1', 239, 100], ['1.85:1', 185, 100], ['1:1', 1, 1], ['4:5', 4, 5], ['3:4', 3, 4], ['9:16', 9, 16]];

/** The usual name for a shape, or its number. */
export function shapeName(r) {
  const hit = SHAPES.find(([, w, h]) => Math.abs(r / (w / h) - 1) < 0.012);
  return hit ? hit[0] : `${Math.round(r * 100) / 100}:1`;
}

export function parseShape(s) {
  const m = /^\s*(\d+(?:\.\d+)?)\s*(?:[:x/]\s*(\d+(?:\.\d+)?))?\s*$/i.exec(s ?? '');
  const w = Number(m?.[1]), h = Number(m?.[2] ?? 1);
  if (!m || !(w > 0) || !(h > 0) || w / h > 20 || h / w > 20) throw new Error(`"${s}" is not a shape. Use 16:9, 4:3 or 2.39.`);
  return [w, h];
}
