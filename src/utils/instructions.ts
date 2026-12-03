import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { executeEventHooks } from "../hooks/index";
import type { InstructionsLoadedHookInput } from "../hooks/types";
import { findGitRoot } from "./git-root";

const instructionsHookFiredFor = new Set<string>();

function readNonEmptyFile(filePath: string): string | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const text = fs.readFileSync(filePath, "utf-8").trim();
    return text.length > 0 ? text : null;
  } catch {
    return null;
  }
}

function directoryChain(fromRoot: string, toCwd: string): string[] {
  const rel = path.relative(fromRoot, toCwd);
  if (rel === "") return [fromRoot];
  if (rel.startsWith("..")) return [toCwd];

  const segments = rel.split(path.sep).filter(Boolean);
  const chain: string[] = [];
  let acc = fromRoot;
  chain.push(acc);
  for (const segment of segments) {
    acc = path.join(acc, segment);
    chain.push(acc);
  }
  return chain;
}

function loadAgentsSegments(canonicalCwd: string, homeDir: string): string[] {
  const segments: string[] = [];

  const globalAgents = readNonEmptyFile(path.join(homeDir, ".cortex/cli", "AGENTS.md"));
  if (globalAgents) segments.push(globalAgents);

  const root = findGitRoot(canonicalCwd) ?? canonicalCwd;
  for (const dir of directoryChain(root, canonicalCwd)) {
    const overridePath = path.join(dir, "AGENTS.override.md");
    if (fs.existsSync(overridePath)) {
      const text = readNonEmptyFile(overridePath);
      if (text) segments.push(text);
      continue;
    }
    const text = readNonEmptyFile(path.join(dir, "AGENTS.md"));
    if (text) segments.push(text);
  }

  return segments;
}

/**
 * `homeDir` is a parameter for the same reason `bundledSkillsDir` takes one:
 * it makes the global `AGENTS.md` an input the test controls instead of a
 * property of the machine running it.
 */
export function loadCustomInstructions(cwd: string, homeDir: string = os.homedir()): string | null {
  let canonical: string;
  try {
    canonical = fs.realpathSync.native(cwd);
  } catch {
    canonical = path.resolve(cwd);
  }

  const parts: string[] = [...loadAgentsSegments(canonical, homeDir)];

  if (parts.length === 0) return null;

  if (parts.length > 0 && !instructionsHookFiredFor.has(canonical)) {
    instructionsHookFiredFor.add(canonical);
    const hookInput: InstructionsLoadedHookInput = {
      hook_event_name: "InstructionsLoaded",
      files_loaded: parts.length,
      cwd: canonical,
    };
    executeEventHooks(hookInput, canonical).catch(() => {});
  }

  return parts.join("\n\n");
}
