/**
 * Render checks for the terminal UI, run under Bun: `bun run check:ui`.
 *
 * The vitest suite runs under Node, which cannot load OpenTUI's native
 * renderer, so nothing there draws a frame. This script renders the
 * motion, markdown and surface pieces through OpenTUI's test renderer and
 * checks the cells: glyphs, colours, and how they change over time.
 * It exits 1 on the first failure. Needs a truecolor environment, which it
 * sets itself; it never reads or writes the user's settings (HOME is moved).
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.HOME = mkdtempSync(join(tmpdir(), "cortex-ui-check-"));
process.env.COLORTERM = "truecolor";
delete process.env.CORTEX_NO_ANIMATION;

const { testRender } = await import("@opentui/react/test-utils");
const { useEffect, useState } = await import("react");
const { Markdown, StreamingMarkdown } = await import("../src/ui/markdown");
const { Railed } = await import("../src/ui/motion/rail");
await import("../src/ui/motion/eased-box");
const { resolveTheme } = await import("../src/ui/theme");

const t = resolveTheme("cortex");
const hex = (c: { r: number; g: number; b: number }) =>
  `#${[c.r, c.g, c.b]
    .map((v) =>
      Math.round(v * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let failures = 0;
function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failures++;
}

type Setup = Awaited<ReturnType<typeof testRender>>;
function cellOf(setup: Setup, needle: string): { fg: string; bg: string; attributes: number } | null {
  for (const line of setup.captureSpans().lines)
    for (const span of line.spans)
      if (span.text.includes(needle)) return { fg: hex(span.fg), bg: hex(span.bg), attributes: span.attributes };
  return null;
}
function columnColours(setup: Setup, x: number, rows: number): string[] {
  return setup
    .captureSpans()
    .lines.slice(0, rows)
    .map((line) => {
      let col = 0;
      for (const span of line.spans) {
        if (col + span.width > x) return hex(span.fg);
        col += span.width;
      }
      return "";
    });
}

// ── Markdown ───────────────────────────────────────────────────────────────
{
  const doc =
    "## Result\n\nUses **bold** and `code`.\n\n```ts\nconst x = 1;\n```\n\n| key | value |\n|---|---|\n| name | cortex |\n";
  const s = await testRender(
    <box backgroundColor={t.background} flexDirection="column" width={60}>
      <Markdown content={doc} t={t} />
    </box>,
    { width: 60, height: 20 },
  );
  await s.renderOnce();
  await sleep(200);
  await s.renderOnce();
  const frame = s.captureCharFrame();
  check("heading has the accent bar", cellOf(s, "▍")?.fg === t.mdHeadingBar.toLowerCase());
  check("bold is drawn bold in the bold colour", cellOf(s, "bold")?.fg === t.mdBold.toLowerCase());
  check("inline code sits on its chip", cellOf(s, "code")?.bg === t.mdCodeInlineBg.toLowerCase());
  check("code block shows its language", /\bts\s*$/m.test(frame));
  check("table cells use the text colour", cellOf(s, "cortex")?.fg === t.text.toLowerCase());
  await s.dispose();
}

// ── Streaming: chunks build without errors and each new block fades in ──────
{
  let set: (value: string) => void = () => {};
  function Live() {
    const [content, setContent] = useState("First paragraph.");
    useEffect(() => {
      set = setContent;
    }, []);
    return (
      <box backgroundColor={t.background} flexDirection="column">
        <StreamingMarkdown content={content} t={t} />
      </box>
    );
  }
  const s = await testRender(<Live />, { width: 60, height: 12 });
  await s.renderOnce();
  await sleep(300);
  await s.renderOnce();
  const full = "First paragraph.\n\n## Second\n\n```ts\nconst y = 2;\n```\n";
  let threw = false;
  try {
    for (let i = 16; i <= full.length; i += 3) {
      set(full.slice(0, i));
      await s.renderOnce();
    }
  } catch {
    threw = true;
  }
  check("streamed blocks rebuild without errors", !threw);
  set(`${full}\nA new paragraph arrives.`);
  await sleep(40);
  await s.renderOnce();
  const early = cellOf(s, "arrives")?.fg;
  await sleep(300);
  await s.renderOnce();
  const late = cellOf(s, "arrives")?.fg;
  check("a new block starts faded and ends at full colour", early !== t.text && late === t.text, `${early} → ${late}`);
  check("earlier blocks stay at full colour", cellOf(s, "First")?.fg === t.text.toLowerCase());
  await s.dispose();
}

// ── Rail ───────────────────────────────────────────────────────────────────
for (const mode of ["live", "settle"] as const) {
  const s = await testRender(
    <box backgroundColor={t.background} flexDirection="column" width={20}>
      <Railed color={t.textDim} glow={t.accent} mode={mode} cap={mode === "settle"}>
        <box paddingLeft={3} flexDirection="column">
          <text>one</text>
          <text>two</text>
          <text>three</text>
          <text>four</text>
        </box>
      </Railed>
    </box>,
    { width: 20, height: 5 },
  );
  const seen = new Set<string>();
  for (let i = 0; i < 8; i++) {
    await sleep(150);
    await s.renderOnce();
    for (const colour of columnColours(s, 0, 4)) seen.add(colour);
  }
  await sleep(mode === "settle" ? 400 : 0);
  await s.renderOnce();
  const rest = columnColours(s, 0, 4);
  if (mode === "live") check("live rail pulses through several shades", seen.size >= 4, `${seen.size} shades`);
  else
    check(
      "settle rail glows, then rests at the rail colour",
      seen.size >= 3 && rest.every((c) => c === t.textDim.toLowerCase()),
      `${seen.size} shades, rest ${rest[0]}`,
    );
  await s.dispose();
}

// ── Eased selection ─────────────────────────────────────────────────────────
{
  let select: (index: number) => void = () => {};
  function Menu() {
    const [selected, setSelected] = useState(0);
    useEffect(() => {
      select = setSelected;
    }, []);
    return (
      <box backgroundColor={t.backgroundPanel} flexDirection="column" width={20}>
        {["one", "two"].map((label, i) => (
          <box key={label} backgroundColor={i === selected ? t.selectedBg : undefined}>
            <text>{label}</text>
          </box>
        ))}
      </box>
    );
  }
  const s = await testRender(<Menu />, { width: 20, height: 3 });
  await s.renderOnce();
  await sleep(100);
  await s.renderOnce();
  select(1);
  const samples: string[] = [];
  for (let i = 0; i < 6; i++) {
    await sleep(25);
    await s.renderOnce();
    samples.push(cellOf(s, "one")?.bg ?? "");
  }
  await sleep(150);
  await s.renderOnce();
  const panelL = t.backgroundPanel.toLowerCase();
  const inBetween = samples.some((c) => c !== panelL && c !== t.selectedBg.toLowerCase());
  const settled = cellOf(s, "one")?.bg === panelL && cellOf(s, "two")?.bg === t.selectedBg.toLowerCase();
  // The fading row must never go darker than the panel (no dip toward black).
  const lum = (h: string) => Number.parseInt(h.slice(1, 3), 16) + Number.parseInt(h.slice(3, 5), 16);
  const dipped = samples.some((c) => c && lum(c) < lum(panelL));
  check("selection highlight eases between rows", inBetween && settled);
  check("a fading highlight never dips below the panel", !dipped);
  await s.dispose();
}

console.log(failures === 0 ? "\nall UI checks passed" : `\n${failures} UI check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
