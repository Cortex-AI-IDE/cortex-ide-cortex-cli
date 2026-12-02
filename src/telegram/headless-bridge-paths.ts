import * as path from "node:path";

export interface TelegramHeadlessBridgePaths {
  logFile: string;
}

export interface TelegramHeadlessBridgePathOptions {
  logFile?: string;
}

export function resolveTelegramHeadlessBridgePaths(
  cwd: string,
  options: TelegramHeadlessBridgePathOptions = {},
): TelegramHeadlessBridgePaths {
  return {
    logFile: path.resolve(cwd, options.logFile ?? "telegram-remote-bridge.log"),
  };
}
