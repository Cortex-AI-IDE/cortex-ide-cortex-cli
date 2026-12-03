/**
 * Ranked matching over the skill library, ported from Cortex Desktop's
 * `src/ui/skill_search.py`.
 *
 * Why this exists: with 248 bundled skills, a flat catalogue costs about 12k
 * tokens on every request. Desktop keeps the prompt small by ranking skills
 * against what the user actually asked and spending the description budget on
 * the plausible ones. These are the scoring rules it uses.
 *
 * Two shapes are needed and they are not the same:
 *
 * - `rankForPrompt` gets the user's whole sentence. A term that matches nothing
 *   is ignored, stopwords are dropped, and each term is weighted by how rare it
 *   is in the library, so "build" cannot drown out "pdf".
 * - `searchSkills` gets a short query from the "/" menu (one to three words).
 *   Every term must match, so typing more words narrows the list.
 *
 * Pure functions, no file system, so the UI and the agent share one behaviour.
 */

/** Where a term matched, best first. Name beats tag beats description. */
const EXACT_NAME = 1000;
const NAME_PREFIX = 500;
const NAME_WORD = 300;
const NAME_SUB = 150;
const TAG_EXACT = 120;
const TAG_SUB = 60;
const DESC_WORD = 40;
const DESC_SUB = 10;

/**
 * Matching the whole query as a phrase in the name outranks any per-term
 * total. Without this, "seo audit" ranks plain `seo` first: its exact-name hit
 * (1000) plus "audit" appearing in its prose beats `seo-audit` matching both
 * words in its name.
 */
const PHRASE_EXACT = 5000;
const PHRASE_PREFIX = 2000;
const PHRASE_SUB = 800;

/** Weight for covering more of the request, added once per matched term. */
const COVERAGE_WEIGHT = 200;

const SEPARATORS = /[\s\-_/.,:]+/g;

/**
 * Lowercase, and collapse every separator to a single space. This is the whole
 * reason "3d website" finds `3d-website-architect`: both sides become
 * "3d website ...".
 */
export function normalizeSkillText(text: string): string {
  return (text ?? "").toLowerCase().replace(SEPARATORS, " ").trim();
}

export function skillTerms(query: string): string[] {
  return normalizeSkillText(query).split(" ").filter(Boolean);
}

/**
 * True when the term starts a word. "audit" matches "seo audit", "dit" does
 * not, so partial noise ranks below a real hit.
 */
function wordMatch(haystack: string, term: string): boolean {
  return haystack === term || haystack.startsWith(`${term} `) || haystack.includes(` ${term}`);
}

export function scoreTerm(term: string, name: string, tags: string, desc: string): number {
  if (name === term) return EXACT_NAME;
  if (name.startsWith(term)) return NAME_PREFIX;
  if (wordMatch(name, term)) return NAME_WORD;
  if (name.includes(term)) return NAME_SUB;
  if (tags) {
    if (wordMatch(tags, term)) return TAG_EXACT;
    if (tags.includes(term)) return TAG_SUB;
  }
  if (wordMatch(desc, term)) return DESC_WORD;
  if (desc.includes(term)) return DESC_SUB;
  return 0;
}

export interface RankableSkill {
  name: string;
  description?: string;
  tags?: string[];
}

function normalizeTags(tags: RankableSkill["tags"]): string {
  if (!tags) return "";
  return normalizeSkillText(Array.isArray(tags) ? tags.join(" ") : String(tags));
}

/**
 * Total score for an AND search, or 0 when the skill does not match. Every
 * term must match somewhere: with 248 skills an OR search returns almost
 * everything, which is worse than no search at all.
 */
export function scoreSkill(skill: RankableSkill, query: string): number {
  const qs = skillTerms(query);
  if (qs.length === 0) return 0;

  const name = normalizeSkillText(skill.name);
  const desc = normalizeSkillText(skill.description ?? "");
  const tags = normalizeTags(skill.tags);

  let total = 0;
  for (const term of qs) {
    const s = scoreTerm(term, name, tags, desc);
    if (s === 0) return 0;
    total += s;
  }

  const phrase = qs.join(" ");
  if (name === phrase) total += PHRASE_EXACT;
  else if (name.startsWith(phrase)) total += PHRASE_PREFIX;
  else if (name.includes(phrase)) total += PHRASE_SUB;
  return total;
}

/** Skills matching `query`, best first. An empty query sorts alphabetically. */
export function searchSkills<T extends RankableSkill>(skills: readonly T[], query: string): T[] {
  if (skillTerms(query).length === 0) {
    return [...skills].sort((a, b) => a.name.localeCompare(b.name));
  }

  const scored: Array<{ score: number; skill: T }> = [];
  for (const skill of skills) {
    const score = scoreSkill(skill, query);
    if (score > 0) scored.push({ score, skill });
  }
  scored.sort((a, b) => b.score - a.score || a.skill.name.localeCompare(b.skill.name));
  return scored.map((entry) => entry.skill);
}

/**
 * Ordinary English carries no signal about which skill to load. Dropping it
 * keeps "make the thing feel nicer" from matching on "make" and "the".
 */
const STOPWORDS = new Set(
  `a an and are as at be been but by can could do does doing for from get got
   had has have how i if in into is it its just like make makes me my need
   needs of on or our out please should so some that the their them then there
   these they this to up us use used using want was we were what when where
   which who why will with would you your`
    .split(/\s+/)
    .filter(Boolean),
);

/**
 * Skills most plausibly relevant to a free-text request, best first.
 *
 * Unlike `searchSkills`, a term that matches nothing is ignored rather than
 * disqualifying the skill, and stopwords are dropped. Returns an empty array
 * when nothing matched at all, so the caller can fall back to names instead of
 * injecting noise.
 */
export function rankForPrompt<T extends RankableSkill>(skills: readonly T[], text: string, limit = 30): T[] {
  const qs = skillTerms(text).filter((term) => term.length > 2 && !STOPWORDS.has(term));
  if (qs.length === 0) return [];

  const prepped = skills.map((skill) => ({
    skill,
    name: normalizeSkillText(skill.name),
    tags: normalizeTags(skill.tags),
    desc: normalizeSkillText(skill.description ?? ""),
  }));

  // Weight each term by rarity. Without this, "build a pdf report" returns
  // build-isometric-arpg and build-threejs-enemy-systems first, because
  // "build" prefixes dozens of names and swamps the one useful term.
  const documentFrequency = new Map<string, number>();
  for (const term of qs) {
    documentFrequency.set(
      term,
      prepped.filter((entry) => scoreTerm(term, entry.name, entry.tags, entry.desc) > 0).length,
    );
  }
  const n = Math.max(1, prepped.length);
  const idf = new Map<string, number>();
  for (const term of qs) {
    const count = documentFrequency.get(term) ?? 0;
    idf.set(term, Math.log(1 + n / (1 + count)));
  }

  const scored: Array<{ score: number; skill: T }> = [];
  for (const entry of prepped) {
    let total = 0;
    let coverage = 0;
    for (const term of qs) {
      const s = scoreTerm(term, entry.name, entry.tags, entry.desc);
      if (s === 0) continue;
      const weight = idf.get(term) ?? 0;
      total += s * weight;
      coverage += weight;
    }
    // Covering more of the request ranks higher, but weighted by rarity rather
    // than counted, so two throwaway words cannot beat the one word that
    // carried the request.
    if (total > 0) scored.push({ score: total + coverage * COVERAGE_WEIGHT, skill: entry.skill });
  }

  scored.sort((a, b) => b.score - a.score || a.skill.name.localeCompare(b.skill.name));
  return scored.slice(0, Math.max(1, limit)).map((entry) => entry.skill);
}
