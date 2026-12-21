import { type ToolSet, tool } from "ai";
import { z } from "zod";
import {
  computerClick,
  computerFocusWindow,
  computerGet,
  computerLaunch,
  computerListWindows,
  computerMouseMove,
  computerPress,
  computerScreenshot,
  computerScroll,
  computerSnapshot,
  computerType,
  computerWait,
} from "../tools/computer";

/** The desktop-control tools, registered only in agent mode. */
export function registerComputerTools(tools: ToolSet, cwd: () => string): void {
  tools.computer_snapshot = tool({
    description:
      "Capture a semantic accessibility snapshot of a desktop app using agent-desktop. Prefer this before desktop interaction. It returns stable refs like @e1 that remain valid until the next snapshot.",
    inputSchema: z.object({
      app: z.string().optional().describe("Optional application name to scope the snapshot"),
      window_id: z.string().optional().describe("Optional window id from computer_list_windows"),
      interactive_only: z
        .boolean()
        .optional()
        .describe("If true or omitted, include only interactive elements with refs"),
      include_bounds: z.boolean().optional().describe("Include element bounds in the snapshot"),
      compact: z.boolean().optional().describe("Collapse single-child unnamed nodes to reduce tree depth"),
      max_depth: z.number().int().min(1).max(30).optional().describe("Maximum tree depth"),
      surface: z
        .enum(["window", "focused", "menu", "menubar", "sheet", "popover", "alert"])
        .optional()
        .describe("Optional UI surface to snapshot"),
    }),
    execute: async (input, { abortSignal }) => {
      return computerSnapshot(input, cwd(), abortSignal);
    },
  });

  tools.computer_screenshot = tool({
    description:
      "Capture a PNG screenshot of a desktop app window using agent-desktop. Use for visual confirmation or when the accessibility snapshot is insufficient.",
    inputSchema: z.object({
      output_path: z
        .string()
        .optional()
        .describe("Optional output path for the screenshot. Defaults to .cortex/shots/*.png"),
      app: z.string().optional().describe("Optional application name to capture"),
      window_id: z.string().optional().describe("Optional window id from computer_list_windows"),
    }),
    execute: async (input, { abortSignal }) => {
      return computerScreenshot(input, cwd(), abortSignal);
    },
  });

  tools.computer_click = tool({
    description:
      "Click a desktop element via agent-desktop. Prefer `ref` values from computer_snapshot. Coordinates are a fallback only when accessibility refs are unavailable.",
    inputSchema: z.object({
      ref: z.string().optional().describe("Element ref from computer_snapshot, such as @e3"),
      x: z.number().optional().describe("Fallback absolute screen X coordinate"),
      y: z.number().optional().describe("Fallback absolute screen Y coordinate"),
      button: z.enum(["left", "right", "middle"]).optional().describe("Mouse button to click"),
      count: z.number().int().min(1).max(3).optional().describe("Number of clicks"),
    }),
    execute: async (input, { abortSignal }) => {
      return computerClick(input, cwd(), abortSignal);
    },
  });

  tools.computer_mouse_move = tool({
    description: "Hover over a desktop element or coordinates via agent-desktop. Prefer refs from computer_snapshot.",
    inputSchema: z.object({
      ref: z.string().optional().describe("Element ref from computer_snapshot, such as @e3"),
      x: z.number().optional().describe("Fallback absolute screen X coordinate"),
      y: z.number().optional().describe("Fallback absolute screen Y coordinate"),
      duration_ms: z.number().int().min(0).optional().describe("Optional hover duration in milliseconds"),
    }),
    execute: async (input, { abortSignal }) => {
      return computerMouseMove(input, cwd(), abortSignal);
    },
  });

  tools.computer_type = tool({
    description:
      "Type text into a specific desktop element via agent-desktop. Pass a ref from computer_snapshot. For shortcuts like cmd+k or enter, prefer computer_press.",
    inputSchema: z.object({
      ref: z.string().describe("Element ref from computer_snapshot, such as @e5"),
      text: z.string().describe("Text to type"),
    }),
    execute: async (input, { abortSignal }) => {
      return computerType(input, cwd(), abortSignal);
    },
  });

  tools.computer_press = tool({
    description: "Press a key or key chord via agent-desktop, optionally targeting a specific app first.",
    inputSchema: z.object({
      key: z.string().describe("Key or key chord such as enter or cmd+s"),
      app: z.string().optional().describe("Optional application name to focus before pressing"),
    }),
    execute: async (input, { abortSignal }) => {
      return computerPress(input, cwd(), abortSignal);
    },
  });

  tools.computer_scroll = tool({
    description: "Scroll a desktop element via agent-desktop. Pass the element ref from computer_snapshot.",
    inputSchema: z.object({
      ref: z.string().describe("Element ref from computer_snapshot, such as @e8"),
      direction: z.enum(["up", "down", "left", "right"]).describe("Scroll direction"),
      amount: z.number().int().min(1).max(100).optional().describe("Optional scroll amount"),
    }),
    execute: async (input, { abortSignal }) => {
      return computerScroll(input, cwd(), abortSignal);
    },
  });

  tools.computer_launch = tool({
    description: "Launch an application by name or bundle id using agent-desktop and wait for its window to appear.",
    inputSchema: z.object({
      app: z.string().describe("Application name or bundle id"),
      timeout_ms: z.number().int().min(100).max(120000).optional().describe("Optional launch timeout in milliseconds"),
    }),
    execute: async (input, { abortSignal }) => {
      return computerLaunch(input, cwd(), abortSignal);
    },
  });

  tools.computer_list_windows = tool({
    description:
      "List visible desktop windows using agent-desktop. Use this to discover window ids before focusing or scoping snapshots.",
    inputSchema: z.object({
      app: z.string().optional().describe("Optional application name to filter windows"),
    }),
    execute: async (input, { abortSignal }) => {
      return computerListWindows(input, cwd(), abortSignal);
    },
  });

  tools.computer_focus_window = tool({
    description: "Bring a desktop window to the front using a window id, app name, or title.",
    inputSchema: z.object({
      window_id: z.string().optional().describe("Window id from computer_list_windows"),
      app: z.string().optional().describe("Application name"),
      title: z.string().optional().describe("Partial window title match"),
    }),
    execute: async (input, { abortSignal }) => {
      return computerFocusWindow(input, cwd(), abortSignal);
    },
  });

  tools.computer_wait = tool({
    description:
      "Wait for time, an element ref, a window title, or text to appear using agent-desktop. Use after launches, dialogs, or UI transitions.",
    inputSchema: z.object({
      milliseconds: z.number().int().min(0).max(120000).optional().describe("Optional pause duration in milliseconds"),
      element: z.string().optional().describe("Wait until this element ref appears"),
      window: z.string().optional().describe("Wait until a window title appears"),
      text: z.string().optional().describe("Wait until text appears in the accessibility tree"),
      timeout_ms: z.number().int().min(100).max(120000).optional().describe("Timeout for element/window/text waits"),
      app: z.string().optional().describe("Optional app scope for the wait"),
      menu: z.boolean().optional().describe("Wait until a menu is open"),
      menu_closed: z.boolean().optional().describe("Wait until a menu is dismissed"),
    }),
    execute: async (input, { abortSignal }) => {
      return computerWait(input, cwd(), abortSignal);
    },
  });

  tools.computer_get = tool({
    description: "Read a property like text, value, title, bounds, role, or states from a desktop element ref.",
    inputSchema: z.object({
      ref: z.string().describe("Element ref from computer_snapshot, such as @e4"),
      property: z.enum(["text", "value", "title", "bounds", "role", "states"]).optional().describe("Property to read"),
    }),
    execute: async (input, { abortSignal }) => {
      return computerGet(input, cwd(), abortSignal);
    },
  });
}
