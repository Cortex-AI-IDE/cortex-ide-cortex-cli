import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as zlib from "node:zlib";
import { BUNDLED_SKILLS_FILE_COUNT, BUNDLED_SKILLS_GZIP_BASE64, BUNDLED_SKILLS_HASH } from "./bundled-data";

/**
 * The bundled skills are embedded in the binary as one gzipped JSON map so a
 * compiled build works with no sibling checkout, then unpacked once per content
 * hash under `~/.cortex/cli/skills/<hash>/`.
 *
 * The hash doubles as the cache key: a new CLI build ships a new hash, so a
 * stale extraction is never read, and the old directory is left alone rather
 * than deleted under a session that is still using it.
 */

const STAMP_FILE = ".complete";

export function bundledSkillsRoot(homeDir: string = os.homedir()): string {
  return path.join(homeDir, ".cortex", "cli", "skills");
}

export function bundledSkillsDir(homeDir: string = os.homedir()): string {
  return path.join(bundledSkillsRoot(homeDir), BUNDLED_SKILLS_HASH);
}

export function bundledSkillsStampPath(homeDir: string = os.homedir()): string {
  return path.join(bundledSkillsDir(homeDir), STAMP_FILE);
}

/**
 * Decode the embedded payload. The generator writes `{ version, files }`; a bare
 * `{ path: content }` map is accepted too so an older artefact still unloads.
 * Throws only if the build artefact itself is corrupt.
 */
function decodePayload(): Record<string, string> {
  const raw = zlib.gunzipSync(Buffer.from(BUNDLED_SKILLS_GZIP_BASE64, "base64")).toString("utf8");
  const parsed: unknown = JSON.parse(raw);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("bundled skills payload is not an object");
  }

  const container = parsed as Record<string, unknown>;
  const candidate = container.files ?? container;
  if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
    throw new Error("bundled skills payload has no file map");
  }

  const files: Record<string, string> = {};
  for (const [rel, content] of Object.entries(candidate as Record<string, unknown>)) {
    if (typeof content === "string") files[rel] = content;
  }
  if (Object.keys(files).length === 0) throw new Error("bundled skills payload has no text files");
  return files;
}

/**
 * Join a payload-relative path under `root`, refusing anything that would land
 * outside it. The payload is ours, but a corrupt or tampered artefact must not
 * be able to write through `../../` into the user's home.
 */
function safeJoin(root: string, rel: string): string | null {
  if (!rel || typeof rel !== "string") return null;
  const normalized = path.normalize(rel.replace(/^[/\\]+/, ""));
  if (!normalized || normalized === "." || normalized.startsWith("..")) return null;
  const dest = path.join(root, normalized);
  const relBack = path.relative(root, dest);
  if (!relBack || relBack.startsWith("..") || path.isAbsolute(relBack)) return null;
  return dest;
}

/**
 * Unpack the bundled skills if this content hash is not already extracted.
 *
 * Returns the skills directory, or null when it cannot be written. A read-only
 * home directory must never stop a session from starting, so every failure is
 * contained here rather than thrown at the caller.
 */
export function ensureBundledSkills(homeDir: string = os.homedir()): string | null {
  const target = bundledSkillsDir(homeDir);
  const stamp = path.join(target, STAMP_FILE);

  try {
    if (fs.existsSync(stamp)) return target;
  } catch {
    // Fall through to a write attempt; the catch below handles a dead home.
  }

  const temp = `${target}.tmp-${process.pid}-${Date.now().toString(36)}`;
  try {
    fs.mkdirSync(temp, { recursive: true });
    const files = decodePayload();
    let written = 0;
    for (const [rel, content] of Object.entries(files)) {
      const dest = safeJoin(temp, rel);
      if (!dest) continue;
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, content, "utf8");
      written++;
    }
    fs.writeFileSync(path.join(temp, STAMP_FILE), `${BUNDLED_SKILLS_HASH} ${written}\n`, "utf8");

    try {
      fs.renameSync(temp, target);
    } catch (err) {
      // Two sessions started together: the loser cleans up and uses the winner's copy.
      if (fs.existsSync(stamp)) {
        fs.rmSync(temp, { recursive: true, force: true });
        return target;
      }
      throw err;
    }
    return target;
  } catch (err) {
    if (process.env.CORTEX_DEBUG_BUNDLED) console.error("[bundled-skills]", err);
    try {
      fs.rmSync(temp, { recursive: true, force: true });
    } catch {
      // Nothing else to do: a read-only or missing home leaves no residue.
    }
    return null;
  }
}

/** File count the payload should produce, for tests and diagnostics. */
export function bundledSkillFileCount(): number {
  return BUNDLED_SKILLS_FILE_COUNT;
}
