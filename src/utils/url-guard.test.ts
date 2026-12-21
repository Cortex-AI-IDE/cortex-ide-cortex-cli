import { afterEach, describe, expect, it, vi } from "vitest";
import { assertPublicFetchUrl, isPrivateAddress } from "./url-guard";

vi.mock("node:dns/promises", () => ({
  lookup: vi.fn(),
}));

import { lookup } from "node:dns/promises";

afterEach(() => {
  vi.clearAllMocks();
});

describe("isPrivateAddress", () => {
  it("classifies public addresses as public", () => {
    for (const ip of ["8.8.8.8", "1.1.1.1", "93.184.216.34", "2606:2800:220:1:248:1893:25c8:1946"]) {
      expect(isPrivateAddress(ip)).toBe(false);
    }
  });

  it("classifies private and reserved IPv4 ranges", () => {
    for (const ip of [
      "0.0.0.0",
      "10.0.0.5",
      "100.64.1.1",
      "127.0.0.1",
      "169.254.169.254",
      "172.16.0.1",
      "172.31.255.255",
      "192.168.1.1",
      "192.0.2.1",
      "198.18.0.1",
      "198.51.100.7",
      "203.0.113.9",
      "224.0.0.1",
      "255.255.255.255",
    ]) {
      expect(isPrivateAddress(ip)).toBe(true);
    }
  });

  it("classifies private and reserved IPv6 ranges", () => {
    for (const ip of [
      "::",
      "::1",
      "fc00::1",
      "fd12:3456::1",
      "fe80::1",
      "fec0::1",
      "ff02::1",
      "::ffff:127.0.0.1",
      "2001:db8::1",
    ]) {
      expect(isPrivateAddress(ip)).toBe(true);
    }
  });
});

describe("assertPublicFetchUrl", () => {
  it("rejects non-http schemes", async () => {
    await expect(assertPublicFetchUrl("file:///etc/passwd")).rejects.toThrow(/http and https/);
  });

  it("rejects literal metadata and LAN addresses without DNS", async () => {
    await expect(assertPublicFetchUrl("http://169.254.169.254/latest/meta-data/")).rejects.toThrow(/private/);
    await expect(assertPublicFetchUrl("http://10.0.0.5/")).rejects.toThrow(/private/);
    expect(lookup).not.toHaveBeenCalled();
  });

  it("allows loopback: the agent already has host access and dev servers are local", async () => {
    await expect(assertPublicFetchUrl("http://127.0.0.1:3000/")).resolves.toBeInstanceOf(URL);
    await expect(assertPublicFetchUrl("http://localhost:5173/")).resolves.toBeInstanceOf(URL);
    await expect(assertPublicFetchUrl("http://[::1]:8080/")).resolves.toBeInstanceOf(URL);
  });

  it("rejects a hostname that resolves to a private address", async () => {
    vi.mocked(lookup).mockResolvedValue([{ address: "169.254.169.254", family: 4 }] as never);
    await expect(assertPublicFetchUrl("https://evil.example/")).rejects.toThrow(/private/);
  });

  it("rejects when any resolved record is private", async () => {
    vi.mocked(lookup).mockResolvedValue([
      { address: "93.184.216.34", family: 4 },
      { address: "192.168.1.1", family: 4 },
    ] as never);
    await expect(assertPublicFetchUrl("https://mixed.example/")).rejects.toThrow(/private/);
  });

  it("allows a hostname whose records are all public", async () => {
    vi.mocked(lookup).mockResolvedValue([{ address: "93.184.216.34", family: 4 }] as never);
    await expect(assertPublicFetchUrl("https://example.com/")).resolves.toBeInstanceOf(URL);
  });

  it("rejects .local and .internal hosts", async () => {
    await expect(assertPublicFetchUrl("http://printer.local/")).rejects.toThrow(/private/);
    await expect(assertPublicFetchUrl("http://db.internal/")).rejects.toThrow(/private/);
  });
});
