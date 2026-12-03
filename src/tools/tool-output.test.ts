import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { tool } from "ai";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { capToolOutputs, capToolResult, MAX_BYTES, MAX_LINES, truncateToolText } from "./tool-output";

const dirs: string[] = [];
function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-tool-output-"));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

const lines = (n: number, width = 10) => Array.from({ length: n }, (_, i) => `${i + 1}`.padEnd(width, "x")).join("\n");

describe("truncateToolText", () => {
  it("leaves short text alone", () => {
    expect(truncateToolText("hello\nworld", { dir: tempDir() })).toEqual({ text: "hello\nworld", truncated: false });
  });

  it("cuts at the line limit, saves the whole text and says where", () => {
    const dir = tempDir();
    const full = lines(MAX_LINES + 500);
    const result = truncateToolText(full, { dir });
    expect(result.truncated).toBe(true);
    const shown = result.text.split("\n[")[0] as string;
    expect(shown.split("\n")).toHaveLength(MAX_LINES);
    expect(result.text).toContain(`showing lines 1-${MAX_LINES} of ${MAX_LINES + 500}`);
    expect(result.savedPath && fs.readFileSync(result.savedPath, "utf8")).toBe(full);
    expect(result.text).toContain(result.savedPath as string);
  });

  it("cuts at the byte limit before the line limit, on a line boundary", () => {
    const full = lines(1000, 200); // ~200 KB in 1000 lines
    const result = truncateToolText(full, { dir: tempDir() });
    const shown = result.text.split("\n[")[0] as string;
    expect(Buffer.byteLength(shown)).toBeLessThanOrEqual(MAX_BYTES);
    expect(full.startsWith(shown)).toBe(true);
    expect(full[shown.length]).toBe("\n");
  });

  it("keeps the start of a single line that is longer than the byte limit", () => {
    const full = "y".repeat(MAX_BYTES * 3);
    const result = truncateToolText(full, { dir: tempDir() });
    const shown = result.text.split("\n[")[0] as string;
    expect(shown.length).toBe(MAX_BYTES);
    expect(result.text).toContain("last line cut");
  });

  it("still truncates when the full text cannot be saved", () => {
    const blocker = path.join(tempDir(), "file");
    fs.writeFileSync(blocker, "");
    const result = truncateToolText(lines(MAX_LINES + 1), { dir: path.join(blocker, "sub") });
    expect(result.truncated).toBe(true);
    expect(result.savedPath).toBeUndefined();
    expect(result.text).toContain("full output could not be saved");
  });
});

describe("capToolResult", () => {
  const dir = () => tempDir();

  it("caps output and error strings in a tool result, and keeps other fields", () => {
    const big = lines(MAX_LINES + 10);
    const capped = capToolResult({ success: false, output: big, error: big, diff: { patch: "p" } }, { dir: dir() }) as {
      output: string;
      error: string;
      diff: unknown;
    };
    expect(capped.output).toContain("showing lines 1-");
    expect(capped.error).toContain("showing lines 1-");
    expect(capped.diff).toEqual({ patch: "p" });
  });

  it("caps a plain string and the text parts of an MCP result", () => {
    const big = lines(MAX_LINES + 10);
    expect(capToolResult(big, { dir: dir() })).toContain("showing lines 1-");
    const mcp = capToolResult(
      {
        content: [
          { type: "text", text: big },
          { type: "image", data: "abc" },
        ],
      },
      { dir: dir() },
    ) as { content: { type: string; text?: string; data?: string }[] };
    expect(mcp.content[0]?.text).toContain("showing lines 1-");
    expect(mcp.content[1]).toEqual({ type: "image", data: "abc" });
  });

  it("returns small results unchanged, same object", () => {
    const small = { success: true, output: "ok" };
    expect(capToolResult(small, { dir: dir() })).toBe(small);
  });
});

describe("capToolOutputs", () => {
  it("wraps every tool's execute and leaves the rest of the tool as it was", async () => {
    const big = lines(MAX_LINES + 10);
    const tools = capToolOutputs(
      {
        echo: tool({
          description: "d",
          inputSchema: z.object({}),
          execute: async () => ({ success: true, output: big }),
        }),
        noexec: { description: "client side", inputSchema: z.object({}) } as never,
      },
      { dir: tempDir() },
    );
    expect(tools.echo?.description).toBe("d");
    const result = (await tools.echo?.execute?.({}, { toolCallId: "1", messages: [] })) as { output: string };
    expect(result.output).toContain("showing lines 1-");
    expect((tools.noexec as { execute?: unknown }).execute).toBeUndefined();
  });

  it("skips tools that page their own output", async () => {
    const big = lines(MAX_LINES + 10);
    const tools = capToolOutputs(
      { read_file: tool({ description: "d", inputSchema: z.object({}), execute: async () => big }) },
      { dir: tempDir(), skip: ["read_file"] },
    );
    expect(await tools.read_file?.execute?.({}, { toolCallId: "1", messages: [] })).toBe(big);
  });
});
