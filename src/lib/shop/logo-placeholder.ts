// Default logo (design review 2026-12-09): the first letter of the shop name
// on a brand teal tile (bg-primary, set in globals.css).
export function logoLetter(name: string): string {
  let n = name.trim();
  // Skip the Arabic "ال": "المحل" shows "م".
  if (n.startsWith("ال") && Array.from(n).length > 2) n = n.slice(2);
  return Array.from(n.trim())[0]?.toUpperCase() ?? "م";
}
