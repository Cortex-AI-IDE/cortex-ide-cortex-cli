import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { detectEndpoint, endpointCandidates, knownEndpoint } from "./endpoints";
import { resolveProviderBaseUrl } from "./registry";

let home = "";
const previous = process.env.CORTEX_HOME;

beforeAll(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-endpoints-"));
  process.env.CORTEX_HOME = home;
});

afterAll(() => {
  if (previous === undefined) delete process.env.CORTEX_HOME;
  else process.env.CORTEX_HOME = previous;
  fs.rmSync(home, { recursive: true, force: true });
});

/** A fake network where only `good` accepts the key. */
function serversAccepting(good: string) {
  const calls: string[] = [];
  const fetchImpl = (async (url: string | URL | Request) => {
    const target = String(url);
    calls.push(target);
    return new Response("{}", { status: target.startsWith(good) ? 400 : 401 });
  }) as typeof fetch;
  return { calls, fetchImpl };
}

describe("key-based server choice", () => {
  it("knows which servers each key type can belong to", () => {
    expect(endpointCandidates("qwen", "sk-sp-x")[0]).toContain("token-plan.ap-southeast-1");
    expect(endpointCandidates("qwen", "sk-x")).toHaveLength(4);
    expect(endpointCandidates("mimo", "tp-x")).toHaveLength(3);
    expect(endpointCandidates("mimo", "ttp-x")).toHaveLength(3);
    expect(endpointCandidates("mimo", "sk-x")).toEqual(["https://api.xiaomimimo.com/v1"]);
    expect(endpointCandidates("deepseek", "sk-x")).toEqual([]);
  });

  it("finds a China Alibaba key, remembers it, and routes to it", async () => {
    const beijing = "https://dashscope.aliyuncs.com/compatible-mode/v1";
    const { calls, fetchImpl } = serversAccepting(beijing);

    expect(await detectEndpoint("qwen", "sk-china-key-1", fetchImpl)).toBe(beijing);
    const sent = calls.length;
    expect(sent).toBeGreaterThan(0);
    expect(knownEndpoint("qwen", "sk-china-key-1")).toBe(beijing);
    expect(resolveProviderBaseUrl("qwen", "sk-china-key-1")).toBe(beijing);

    // Remembered: a second check sends nothing, and the key never reaches the file.
    await detectEndpoint("qwen", "sk-china-key-1", fetchImpl);
    expect(calls).toHaveLength(sent);
    const file = fs.readFileSync(path.join(home, "endpoints.json"), "utf-8");
    expect(file).toContain(beijing);
    expect(file).not.toContain("sk-china-key-1");
  });

  it("finds a European MiMo Token Plan key", async () => {
    const ams = "https://token-plan-ams.xiaomimimo.com/v1";
    const { fetchImpl } = serversAccepting(ams);
    expect(await detectEndpoint("mimo", "tp-europe-key-1", fetchImpl)).toBe(ams);
    expect(resolveProviderBaseUrl("mimo", "tp-europe-key-1")).toBe(ams);
  });

  it("finds an Alibaba Coding Plan key among sk-sp- servers", async () => {
    const coding = "https://coding-intl.dashscope.aliyuncs.com/v1";
    const { fetchImpl } = serversAccepting(coding);
    expect(await detectEndpoint("qwen", "sk-sp-coding-key-1", fetchImpl)).toBe(coding);
  });

  it("falls back to the likeliest server when no server accepts the key", async () => {
    const { fetchImpl } = serversAccepting("https://nowhere.invalid");
    expect(await detectEndpoint("qwen", "sk-sp-wrong-key", fetchImpl)).toBeUndefined();
    expect(resolveProviderBaseUrl("qwen", "sk-sp-wrong-key")).toContain("token-plan.ap-southeast-1");
  });

  it("answers as soon as the right server accepts, without waiting for a hung one", async () => {
    const singapore = "https://token-plan-sgp.xiaomimimo.com/v1";
    const fetchImpl = ((url: string | URL | Request, init?: RequestInit) => {
      const target = String(url);
      if (target.startsWith(singapore)) return Promise.resolve(new Response("{}", { status: 400 }));
      // Every other server hangs until the check cancels it.
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
      });
    }) as typeof fetch;
    const started = Date.now();
    expect(await detectEndpoint("mimo", "tp-hung-servers-key", fetchImpl)).toBe(singapore);
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  it("runs one check when two callers ask at once", async () => {
    const hk = "https://cn-hongkong.dashscope.aliyuncs.com/compatible-mode/v1";
    const { calls, fetchImpl } = serversAccepting(hk);
    const [a, b] = await Promise.all([
      detectEndpoint("qwen", "sk-hongkong-key-1", fetchImpl),
      detectEndpoint("qwen", "sk-hongkong-key-1", fetchImpl),
    ]);
    expect(a).toBe(hk);
    expect(b).toBe(hk);
    expect(calls.length).toBeLessThanOrEqual(4);
  });

  it("keeps a base URL the user chose", () => {
    expect(resolveProviderBaseUrl("qwen", "sk-china-key-1", "https://my-proxy.test/v1")).toBe(
      "https://my-proxy.test/v1",
    );
  });
});
