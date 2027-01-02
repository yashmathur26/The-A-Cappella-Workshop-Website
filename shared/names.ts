/**
 * A name the way it's usually written: "bo nix" and "BO NIX" become "Bo Nix".
 * A name that already mixes capitals, like "Leo McDonald", was typed with care,
 * so only words with no capitals at all change.
 */
export function properName(name: string): string {
  const clean = name.trim().replace(/\s+/g, " ");
  const shouting = clean.length > 3 && clean === clean.toUpperCase();
  return clean.split(" ").map((word) => {
    if (!shouting && word !== word.toLowerCase()) return word;
    // Also after a hyphen or bracket, and in names like O'Brien.
    return word.toLowerCase().replace(/(^|[-("])([a-z\u00C0-\uFFFF])/g, (_m, before: string, letter: string) => before + letter.toUpperCase())
      .replace(/^([A-Z]['’])([a-z\u00C0-\uFFFF])(?=.)/, (_m, before: string, letter: string) => before + letter.toUpperCase());
  }).join(" ");
}
