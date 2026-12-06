/**
 * Keep a cumulative streamed string and emit only what is new.
 *
 * The TUI used to re-sanitize and re-render the whole accumulated answer on
 * every frame. This reconciler keeps the last rendered value and returns a
 * suffix when the next value extends it, or the full replacement when the
 * stream rewrites earlier text (tool output interleaving, replay).
 */
export type FragmentDelta = { type: "none" } | { type: "append"; suffix: string } | { type: "replace"; text: string };

export function createStreamFragment(initial = "") {
  let text = initial;
  return {
    value() {
      return text;
    },
    project(next: string): FragmentDelta {
      if (next === text) return { type: "none" };
      if (next.startsWith(text)) {
        const suffix = next.slice(text.length);
        text = next;
        return { type: "append", suffix };
      }
      if (text.startsWith(next)) {
        // Covered by a replay of an older prefix: keep the longer text.
        return { type: "none" };
      }
      text = next;
      return { type: "replace", text };
    },
    reset(next = "") {
      text = next;
    },
  };
}
