# Cortex spinners v2: real-looking, full-colour spinners in the terminal

Status: Phases 1 and 2 **done** (2026-11-30). Phase 3 (real images) **not pursued**: kept the half-block spinners by choice; the probe script was written but not run in Ptyxis.

## The question

Can the CLI show spinners that look like Cortex Desktop's
(`src/ui/html/ai_chat/spinner_demo.html`): smooth shapes, fading tails,
glows, each in its own colour, instead of the current one-colour braille dot
matrix (`src/ui/spinners.ts`)?

## Short answer

Yes, much closer than today, but a terminal is a grid of characters, not a
canvas. There are three levels, each closer to desktop and each with a cost:

| Level | How | Looks like desktop? | Works in |
|---|---|---|---|
| 1. Colour dot matrix | Today's braille shapes + demo colours + brightness fades per frame | Shapes yes, tails/glow only roughly | Every terminal |
| 2. True-colour pixels | Each character cell = 2 pixels (`▀` with separate fg/bg colours), every pixel blended with real alpha onto the background | Close: smooth fades, ghost tails, glow, but blocky | Every true-colour terminal (Ptyxis/VTE yes) |
| 3. Real images | Draw the demo's canvas code to an image and show it with the Kitty graphics protocol or Sixel | Same as desktop, anti-aliased | Kitty, Ghostty, WezTerm, Konsole, foot, iTerm2; Ptyxis only if its VTE build has Sixel on |

### Why there's a limit

- **One colour per character.** A braille character's 8 dots all share one
  colour, so a tail that fades dot by dot is impossible inside one character.
  Level 2 fixes this by using one colour per half-cell instead.
- **Inline space is one row.** A running-tool line is one text row. At level 2
  that row holds only 2 pixels of height, too little for a ring. So level 2
  needs a bigger spinner area (for example 6 columns × 3 rows = 6×6 pixels)
  where there is room: the "Planning next moves" block, overlays, the start
  screen. Inline tool lines keep the compact level-1 spinner.
- **Images need terminal support and OpenTUI help.** OpenTUI (our TUI engine)
  only *detects* Sixel; it has no API to draw images, and it repaints cells
  every frame, which can overwrite or flicker an image. Your terminal is
  Ptyxis 50.1 on VTE 0.84: VTE can do Sixel, but only when built with it, and
  it does not support the Kitty protocol.

## Recommendation

Do **level 1 + level 2 now**, and **level 3 only after a spike** proves it
works without flicker in your terminal.

## Phases

### Phase 1: Colour dot matrix (small)
- Use the demo's exact per-spinner colours (they differ from desktop's
  per-kind tokens): read `#58a6ff`, list_dir `#79c0ff`, edit `#3fb950`,
  write `#56d364`, grep `#bc8cff`, glob `#d2a8ff`, search `#bc8cff`,
  terminal `#f0883e`, web_search `#56d4dd`, web_fetch `#39c5cf`,
  thought `#7c6ce7`, task `#e3b341`, todo `#a89df0`, team `#ff7b72`,
  semantic search `#bc8cff`.
- Give each spinner a per-frame brightness (head bright, tail dim) by
  blending its colour toward the background, like desktop's alpha.
- Split each spinner's two characters so the "head" side and "tail" side
  can carry different brightness where the shape allows.
- Done when: every spinner matches the demo's colour and visibly fades.

### Phase 2: True-colour pixel spinners (medium)
- New renderer: an RGBA pixel buffer (e.g. 12×12) → `▀` cells with fg = top
  pixel, bg = bottom pixel, both alpha-blended onto the theme background.
- Port the demo's `draw*` functions (`drawArc`, `drawOrbit`, `drawRadar`, ...)
  from canvas calls to a tiny software rasteriser (circles, arcs, lines,
  rounded rects with alpha), so motion, tails and glow match the demo.
- Use it where a 3+ row area exists: "Planning next moves", `/btw`
  answering, the start screen while loading, and future compaction / memory
  overlays. Inline tool lines keep Phase 1.
- Done when: side-by-side with the demo, each spinner is recognisable and
  its tail/glow fades smoothly in Ptyxis.

### Phase 3: Real image spinners (spike first, then decide)
- Spike (half a day): render the arc spinner to PNG frames and draw them
  after OpenTUI's render via Kitty protocol (placement IDs, so frames replace
  in place) and Sixel. Measure flicker and CPU in Ptyxis, Kitty, WezTerm.
- Check Ptyxis Sixel: a one-line test image tells whether your VTE build
  has it.
- If it holds up: detect support at startup (OpenTUI already reports `sixel`;
  query Kitty support), use images there, fall back to Phase 2 / Phase 1.
- If it flickers or fights OpenTUI's repaint: stop at Phase 2.

### Phase 4: Keep in sync
- One shared spinner spec (names, colours, speeds) so the CLI and desktop
  don't drift; at minimum a test that compares the CLI colour table with the
  demo's.

## Decisions needed

1. Colours: the **demo's** per-spinner colours, or the **desktop app's**
   per-kind tokens (`tokens.py`)? They differ for list_dir, write, glob,
   web_fetch, task and todo. Recommendation: the demo's, since that is the
   design reference.
2. Is a 3-row spinner acceptable for "Planning next moves" and overlays,
   while tool lines stay one row?
3. Spend the spike on real images (Phase 3), or stop at Phase 2?
