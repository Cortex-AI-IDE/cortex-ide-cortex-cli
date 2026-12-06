import * as fs from "node:fs";
import * as path from "node:path";
import type { ToolResult } from "../types/index";
import type { SlackApi } from "./api";

/** Slack accepts very large files, but a chat upload should stay reasonable. */
const MAX_FILE_BYTES = 50 * 1024 * 1024;

/**
 * Deliver a local file to the Slack DM. Used by the agent's `slack_send_file`
 * tool during a turn that came from Slack (and by anything else that holds an
 * api client and a channel id).
 */
export async function sendFileToSlack(
  api: SlackApi,
  channel: string,
  filePath: string,
  caption = "",
): Promise<ToolResult> {
  try {
    const resolved = path.resolve(filePath);
    const stats = fs.statSync(resolved);
    if (!stats.isFile()) {
      return { success: false, output: "", error: `Not a file: ${filePath}` };
    }
    if (stats.size > MAX_FILE_BYTES) {
      return {
        success: false,
        output: "",
        error: `File is too large for Slack (${Math.round(stats.size / 1024 / 1024)} MB, limit 50 MB).`,
      };
    }

    const bytes = new Uint8Array(fs.readFileSync(resolved));
    const ok = await api.uploadFile(channel, bytes, path.basename(resolved), { comment: caption });
    if (!ok) {
      return { success: false, output: "", error: "Slack refused the file upload." };
    }
    return { success: true, output: `Sent ${path.basename(resolved)} to Slack.` };
  } catch (error) {
    return {
      success: false,
      output: "",
      error: error instanceof Error ? error.message : String(error),
    };
  }
}
