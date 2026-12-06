import * as path from "node:path";

export interface SlackHeadlessBridgePathOptions {
  logFile?: string;
}

export interface SlackHeadlessBridgePaths {
  logFile: string;
}

/** Where `cortex slack-bridge` writes its lifecycle log. */
export function resolveSlackHeadlessBridgePaths(
  cwd: string,
  options: SlackHeadlessBridgePathOptions = {},
): SlackHeadlessBridgePaths {
  return { logFile: options.logFile ? path.resolve(cwd, options.logFile) : path.join(cwd, "slack-remote-bridge.log") };
}
