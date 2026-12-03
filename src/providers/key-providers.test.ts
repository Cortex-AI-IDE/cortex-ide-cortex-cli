import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { pointHomeAt } from "../test/fake-home";

const CATALOG = {
  version: "v1",
  groups: [{ label: "DeepSeek", provider: "deepseek", models: [{ id: "deepseek-v4", name: "DeepSeek V4" }] }],
  providers: [
    { slug: "auto", name: "Auto", kind: "router", togglable: false, sort_order: 0 },
    { slug: "mimo", name: "MiMo", description: "V2.5 Pro", kind: "byok", sort_order: 10 },
    { slug: "deepseek", name: "DeepSeek", kind: "byok", sort_order: 20, key_prefix_hint: "sk-" },
  ],
};

const DYNAMIC = {
  version: "d1",
  providers: [
    {
      slug: "radoxai",
      name: "Radox AI",
      description: "One key, many models",
      base_url: "https://radox.example/v1",
      key_prefix_hint: "cc_",
      signup_url: "https://radox.example/register",
      models: [{ id: "gpt-x", name: "GPT X" }],
    },
  ],
};

const tempDirs: string[] = [];

function home(files: Record<string, unknown>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-keyprov-"));
  tempDirs.push(dir);
  for (const [name, data] of Object.entries(files)) {
    const file = path.join(dir, ".cortex", "cli", name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(data));
  }
  return dir;
}

let restoreHome: (() => void) | null = null;

/**
 * The provider catalogs are read from `os.homedir()` when the module loads.
 * Setting HOME alone is a POSIX assumption: on Windows os.homedir() reads
 * USERPROFILE, so the temp home was ignored and the real one was read.
 */
async function importWithHome(dir: string) {
  restoreHome?.();
  restoreHome = pointHomeAt(dir);
  vi.resetModules();
  vi.doMock("os", async () => {
    const actual = await vi.importActual<typeof import("os")>("os");
    return { ...actual, homedir: () => dir };
  });
  return import("./key-providers");
}

afterEach(() => {
  restoreHome?.();
  restoreHome = null;
  vi.unstubAllEnvs();
  vi.doUnmock("os");
  vi.resetModules();
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

describe("getKeyProviders", () => {
  it("lists the server's providers in order, then the server-published ones", async () => {
    const { getKeyProviders } = await importWithHome(
      home({ "model_config_cache.json": CATALOG, "dynamic_providers_cache.json": DYNAMIC }),
    );
    const rows = getKeyProviders();
    expect(rows.map((r) => r.key)).toEqual(["mimo", "deepseek", "dp:radoxai"]);
    expect(rows[1]).toMatchObject({ name: "DeepSeek", keyHint: "sk-", envName: "DEEPSEEK_API_KEY" });
    expect(rows[2]).toMatchObject({
      provider: "dynamic",
      slug: "radoxai",
      keyHint: "cc_",
      signupUrl: "https://radox.example/register",
    });
    expect(rows.some((r) => r.provider === "custom" || r.provider === "xai")).toBe(false);
  });

  it("falls back to the built-in order without custom or xAI when there is no catalog", async () => {
    const { getKeyProviders } = await importWithHome(home({}));
    const keys = getKeyProviders().map((r) => r.key);
    expect(keys[0]).toBe("openrouter");
    expect(keys).not.toContain("custom");
    expect(keys).not.toContain("xai");
  });
});

describe("keyProvidersFor", () => {
  it("selects the asked-for provider, by slug for a server provider", async () => {
    const { getKeyProviders, keyProvidersFor } = await importWithHome(
      home({ "model_config_cache.json": CATALOG, "dynamic_providers_cache.json": DYNAMIC }),
    );
    const rows = getKeyProviders();
    expect(keyProvidersFor(rows, "deepseek").index).toBe(1);
    expect(keyProvidersFor(rows, "dynamic", "radoxai").index).toBe(2);
    expect(keyProvidersFor(rows, "dynamic", "gone").index).toBe(0);
  });

  it("adds a provider the list does not offer as an extra first row", async () => {
    const { getKeyProviders, keyProvidersFor } = await importWithHome(home({ "model_config_cache.json": CATALOG }));
    const { rows, index } = keyProvidersFor(getKeyProviders(), "xai");
    expect(index).toBe(0);
    expect(rows[0]).toMatchObject({ key: "xai", envName: "XAI_API_KEY" });
    expect(rows).toHaveLength(3);
  });
});
