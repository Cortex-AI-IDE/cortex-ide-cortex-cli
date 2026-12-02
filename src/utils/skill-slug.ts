/**
 * One home for the display-name to slug rule, so `/skill design-taste-frontend`,
 * the slash menu rows and the active-set file all agree on the same spelling.
 * Kept dependency-free: `utils/skills.ts` pulls in the 3 MB bundled payload, and
 * the fast UI modules must not have to load it just to build a slug.
 */
export function slugifySkillName(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}
