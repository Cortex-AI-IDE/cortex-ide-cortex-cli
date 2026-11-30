import path from "path";
import { ripgrep } from "ripgrep";
import type { ToolResult } from "../types/index";
import { cleanEnv } from "./grep";

const MAX_RESULTS = 500;

interface GlobParams {
  pattern: string;
  path?: string;
}

/**
 * List files matching a gitignore-style glob pattern, using ripgrep's
 * `--files` mode (the same engine the grep tool uses).
 */
export async function executeGlob(params: GlobParams, cwd: string): Promise<ToolResult> {
  if (!params.pattern?.trim()) {
    return { success: false, error: "pattern is required" };
  }

  const searchCwd = params.path ? path.resolve(cwd, params.path) : cwd;
  const args = ["--files", "--hidden", "--glob=!.git/*", `--glob=${params.pattern}`];

  try {
    const result = await ripgrep(args, {
      buffer: true,
      env: cleanEnv(),
      preopens: { ".": searchCwd },
    });

    const stdout = (result.stdout as string) ?? "";
    const code = result.code ?? 1;

    if (code !== 0 && code !== 1 && code !== 2) {
      const stderr = (result.stderr as string) ?? "";
      return { success: false, error: stderr.trim() || `ripgrep failed with code ${code}` };
    }

    const files = stdout
      .split(/\r?\n/)
      .filter(Boolean)
      .map((file) => path.normalize(file))
      .sort();

    if (files.length === 0) {
      return { success: true, output: "No files matched." };
    }

    const capped = files.slice(0, MAX_RESULTS);
    const rebase = (file: string) => path.relative(cwd, path.resolve(searchCwd, file));
    const lines = capped.map(rebase);
    if (files.length > MAX_RESULTS) {
      lines.push(`... and ${files.length - MAX_RESULTS} more (showing first ${MAX_RESULTS})`);
    }

    return { success: true, output: lines.join("\n") };
  } catch (err: unknown) {
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  }
}
