/** Default whole-turn tool-round budget when the user gives no value. */
export const DEFAULT_MAX_TOOL_ROUNDS = 400;

/**
 * Parse --max-tool-rounds. Invalid values (0, negative, NaN, fractional)
 * used to silently become 400 via `|| 400`; reject them with a clear error.
 */
export function parseMaxToolRounds(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === "") return DEFAULT_MAX_TOOL_ROUNDS;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`--max-tool-rounds must be a positive integer (got "${raw}").`);
  }
  return value;
}
