import type { DownloadProgress } from "./install-manager";

interface ProgressOutput {
  isTTY: boolean;
  write(text: string): unknown;
}

export interface UpdateProgressReporter {
  onProgress: (progress: DownloadProgress) => void;
  finish: () => void;
}

/** Animate update activity on TTYs without relying on ANSI cursor support. */
export function createUpdateProgressReporter(
  output: ProgressOutput = process.stdout,
  intervalMs = 100,
): UpdateProgressReporter | undefined {
  if (!output.isTTY) return undefined;

  const frames = ["|", "/", "-", "\\"];
  let frame = 0;
  let progress: DownloadProgress | undefined;
  let longestLine = 0;
  let finished = false;

  const render = () => {
    const label = progress
      ? progress.total
        ? `Downloading cortex ${(progress.received / 1024 / 1024).toFixed(1)} / ${(progress.total / 1024 / 1024).toFixed(1)} MB`
        : `Downloading cortex ${(progress.received / 1024 / 1024).toFixed(1)} MB`
      : "Checking for a newer Cortex CLI...";
    const line = `${frames[frame]} ${label}`;
    frame = (frame + 1) % frames.length;
    longestLine = Math.max(longestLine, line.length);
    output.write(`\r${line}${" ".repeat(longestLine - line.length)}`);
  };

  render();
  const timer = setInterval(render, intervalMs);

  return {
    onProgress: (next) => {
      progress = next;
      render();
    },
    finish: () => {
      if (finished) return;
      finished = true;
      clearInterval(timer);
      output.write(`\r${" ".repeat(longestLine)}\r`);
    },
  };
}
