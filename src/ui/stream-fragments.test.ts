import { describe, expect, it } from "vitest";
import { createStreamFragment } from "./stream-fragments";

describe("createStreamFragment", () => {
  it("emits only the suffix when text grows", () => {
    const f = createStreamFragment();
    expect(f.project("Hello")).toEqual({ type: "append", suffix: "Hello" });
    expect(f.project("Hello world")).toEqual({ type: "append", suffix: " world" });
    expect(f.value()).toBe("Hello world");
  });

  it("returns none for identical text", () => {
    const f = createStreamFragment("Hi");
    expect(f.project("Hi")).toEqual({ type: "none" });
  });

  it("keeps the longer text when replay covers an older prefix", () => {
    const f = createStreamFragment("Hello world");
    expect(f.project("Hello")).toEqual({ type: "none" });
    expect(f.value()).toBe("Hello world");
  });

  it("replaces when text is rewritten", () => {
    const f = createStreamFragment("old");
    expect(f.project("new")).toEqual({ type: "replace", text: "new" });
    expect(f.value()).toBe("new");
  });

  it("reset clears the projection", () => {
    const f = createStreamFragment("old");
    f.reset();
    expect(f.project("again")).toEqual({ type: "append", suffix: "again" });
  });
});
