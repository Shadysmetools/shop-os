// Default logo (design review 2026-12-09): the first letter of the shop name
// on a coloured tile. The colour comes from a hash of the shop id, so a shop
// always gets the same one. All colours give 4.5:1 or better with white text.
const COLOURS = [
  "#0F766E",
  "#4338CA",
  "#BE123C",
  "#B45309",
  "#0369A1",
  "#475569",
];

export function logoLetter(name: string): string {
  let n = name.trim();
  // Skip the Arabic "ال": "المحل" shows "م".
  if (n.startsWith("ال") && Array.from(n).length > 2) n = n.slice(2);
  return Array.from(n.trim())[0]?.toUpperCase() ?? "م";
}

export function logoColour(shopId: string): string {
  let h = 0;
  for (const ch of shopId) h = (h * 31 + ch.codePointAt(0)!) >>> 0;
  return COLOURS[h % COLOURS.length];
}
