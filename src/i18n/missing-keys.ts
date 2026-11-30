type Messages = { [key: string]: string | Messages };

// Lists every key in `from` that `to` does not have, as dotted paths
// ("Home.cta"), so a failing test says exactly which translation is missing.
export function missingKeys(
  from: Messages,
  to: Messages,
  prefix = "",
): string[] {
  return Object.entries(from).flatMap(([key, value]) => {
    const path = prefix + key;
    const other = to[key];

    if (typeof value === "object") {
      // A whole missing group still lists each key inside it.
      return missingKeys(
        value,
        typeof other === "object" ? other : {},
        `${path}.`,
      );
    }
    return other === undefined ? [path] : [];
  });
}
