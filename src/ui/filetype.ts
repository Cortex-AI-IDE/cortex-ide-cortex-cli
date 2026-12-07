import { basename, extname } from "path";

/**
 * Language detection for syntax highlighting. Pure text logic, kept separate
 * from the renderer so it can be tested without loading the native TUI.
 */

/** Extensions mapped to the language names the highlighter understands. */
const EXTENSIONS: Record<string, string> = {
  bash: "bash",
  c: "c",
  cc: "cpp",
  cjs: "javascript",
  cpp: "cpp",
  cs: "csharp",
  css: "css",
  go: "go",
  h: "c",
  hpp: "cpp",
  html: "html",
  java: "java",
  js: "javascript",
  json: "json",
  jsonc: "json",
  jsx: "jsx",
  kt: "kotlin",
  lua: "lua",
  md: "markdown",
  mjs: "javascript",
  php: "php",
  py: "python",
  rb: "ruby",
  rs: "rust",
  scss: "scss",
  sh: "bash",
  sql: "sql",
  swift: "swift",
  toml: "toml",
  ts: "typescript",
  tsx: "tsx",
  txt: "",
  xml: "xml",
  yaml: "yaml",
  yml: "yaml",
  zsh: "bash",
};

/** Files whose name, not extension, names the language. */
const NAMES: Record<string, string> = {
  dockerfile: "dockerfile",
  gemfile: "ruby",
  makefile: "make",
  "package.json": "json",
  rakefile: "ruby",
  "tsconfig.json": "json",
};

/**
 * Best-effort language for a path. Unknown files return `""`, which makes the
 * renderer show plain text instead of guessing wrong.
 */
export function filetypeFor(filePath: string): string {
  if (!filePath) return "";
  const name = basename(filePath).toLowerCase();
  const byName = NAMES[name];
  if (byName) return byName;
  const ext = extname(name).slice(1);
  if (!ext) return "";
  return EXTENSIONS[ext] ?? "";
}
