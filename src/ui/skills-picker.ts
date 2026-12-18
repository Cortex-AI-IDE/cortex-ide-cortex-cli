import type { DiscoveredSkill } from "../utils/skills";

/**
 * What the `/skills` picker does when it opens.
 *
 * Skills have no ON/OFF state any more: picking one adds it to the message
 * being written, the same as choosing it from the "/" menu.
 */
export interface OpenedSkillsPicker {
  query: string;
  index: number;
}

/** Picker state on open: no search, cursor on the first row. */
export function openSkillsPicker(_skills: readonly DiscoveredSkill[]): OpenedSkillsPicker {
  return { query: "", index: 0 };
}
