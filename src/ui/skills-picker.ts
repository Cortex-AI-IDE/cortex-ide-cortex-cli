import { flipActiveName, saveActiveSkillNames } from "../skills/state";
import type { DiscoveredSkill } from "../utils/skills";
import { buildSkillRows, firstActiveIndex } from "./skills-rows";

/**
 * What the `/skills` picker does when it opens and when space is pressed.
 *
 * Both used to live inline in app.tsx, where the tests could not reach them,
 * and both broke there: the picker opened on row 0 of 251, so a switched-on
 * skill looked missing, and space re-read the state file keeping only the rows
 * the search showed, which switched off every active skill the search hid.
 * app.tsx only calls these two functions.
 */

export interface OpenedSkillsPicker {
  query: string;
  index: number;
  active: string[];
}

/** Picker state on open: no search, cursor on the first switched-on skill. */
export function openSkillsPicker(skills: readonly DiscoveredSkill[], active: readonly string[]): OpenedSkillsPicker {
  return { query: "", index: firstActiveIndex(buildSkillRows(skills, "", active)), active: [...active] };
}

/**
 * Space on a row: flip that one name in `active` and save the whole list.
 * `active` must be the full saved set, never one narrowed to the rows on
 * screen or to the skills found in this folder, or the names left out are
 * switched off when it is saved.
 */
export function toggleSkillsPickerRow(
  active: readonly string[],
  name: string,
  save: (names: string[]) => void = saveActiveSkillNames,
): { next: string[]; notice: string } {
  const wasActive = active.includes(name);
  const next = flipActiveName(active, name);
  save(next);
  return { next, notice: `${name} ${wasActive ? "off" : "on"}` };
}
