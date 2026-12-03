import { describe, expect, it } from "vitest";
import {
  normalizeSkillText,
  type RankableSkill,
  rankForPrompt,
  scoreSkill,
  scoreTerm,
  searchSkills,
  skillTerms,
} from "./skill-rank";

const library: RankableSkill[] = [
  { name: "seo-audit", description: "Full technical and on-page search audit." },
  { name: "seo", description: "Search engine optimisation basics and technical audit advice." },
  { name: "pdf", description: "Create PDF reports with reportlab." },
  { name: "build-isometric-arpg", description: "Build isometric action RPG combat." },
  { name: "build-threejs-enemy-systems", description: "Build enemy AI for Three.js games." },
  { name: "3d-website-architect", description: "Plan an interactive 3D website." },
  { name: "debugging-and-error-recovery", description: "Root cause debugging when tests fail." },
];

describe("normalizeSkillText", () => {
  it("collapses every separator to one space", () => {
    expect(normalizeSkillText("3D-Website_Architect")).toBe("3d website architect");
  });

  it("treats a space and a hyphen as the same thing", () => {
    expect(normalizeSkillText("3d website")).toBe(normalizeSkillText("3d-website"));
  });
});

describe("skillTerms", () => {
  it("splits on separators and drops empties", () => {
    expect(skillTerms("  seo--audit  ")).toEqual(["seo", "audit"]);
  });
});

describe("scoreTerm", () => {
  it("ranks a whole-word hit above a mid-word hit", () => {
    const word = scoreTerm("audit", "seo audit", "", "");
    const sub = scoreTerm("dit", "seo audit", "", "");
    expect(word).toBeGreaterThan(0);
    expect(word).toBeGreaterThan(sub);
  });

  it("ranks a name hit above a description hit", () => {
    const name = scoreTerm("audit", "audit", "", "");
    const desc = scoreTerm("audit", "other", "", "does an audit");
    expect(name).toBeGreaterThan(desc);
  });

  it("returns 0 when the term is nowhere", () => {
    expect(scoreTerm("zebra", "seo audit", "", "search")).toBe(0);
  });
});

describe("scoreSkill", () => {
  it("returns 0 when any single term misses, so more words narrow the list", () => {
    expect(scoreSkill({ name: "seo" }, "seo audit")).toBe(0);
    expect(scoreSkill({ name: "seo-audit" }, "seo audit")).toBeGreaterThan(0);
  });

  it("prefers the skill whose name is the whole phrase", () => {
    const combined = scoreSkill({ name: "seo-audit" }, "seo audit");
    const single = scoreSkill({ name: "seo", description: "technical audit" }, "seo audit");
    expect(combined).toBeGreaterThan(single);
  });

  it("returns 0 for an empty query", () => {
    expect(scoreSkill({ name: "seo" }, "   ")).toBe(0);
  });
});

describe("searchSkills", () => {
  it("sorts alphabetically when the query is empty", () => {
    const names = searchSkills(library, "").map((s) => s.name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
  });

  it("finds a hyphenated name from a spaced query", () => {
    expect(searchSkills(library, "3d website")[0]?.name).toBe("3d-website-architect");
  });

  it("puts the phrase match first for a two-word query", () => {
    expect(searchSkills(library, "seo audit")[0]?.name).toBe("seo-audit");
  });

  it("returns nothing rather than everything when no skill matches", () => {
    expect(searchSkills(library, "quantum chromodynamics")).toEqual([]);
  });
});

describe("rankForPrompt", () => {
  it("ignores stopwords and short words", () => {
    expect(rankForPrompt(library, "the a for and it")).toEqual([]);
  });

  it("ignores terms that match nothing instead of disqualifying the skill", () => {
    const ranked = rankForPrompt(library, "debug a failing test please now");
    expect(ranked[0]?.name).toBe("debugging-and-error-recovery");
  });

  it("down-weights a term that matches half the library", () => {
    // "build" matches two skills, "pdf" and "report" match one, so the pdf
    // skill must win even though "build" scored higher per term.
    const ranked = rankForPrompt(library, "build a pdf report");
    expect(ranked[0]?.name).toBe("pdf");
  });

  it("ranks the relevant skill above an unrelated one", () => {
    const ranked = rankForPrompt(library, "my tests fail with a weird error");
    const names = ranked.map((s) => s.name);
    expect(names.indexOf("debugging-and-error-recovery")).toBe(0);
  });

  it("respects the limit", () => {
    const many = Array.from({ length: 50 }, (_, i) => ({
      name: `tailwind-skill-${i}`,
      description: "tailwind css layout helper",
    }));
    expect(rankForPrompt(many, "tailwind layout", 5)).toHaveLength(5);
  });

  it("returns an empty array when nothing matched", () => {
    expect(rankForPrompt(library, "quantum chromodynamics")).toEqual([]);
  });
});
