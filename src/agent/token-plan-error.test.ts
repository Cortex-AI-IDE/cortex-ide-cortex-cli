import { describe, expect, it } from "vitest";
import { tokenPlanUnsupportedMessage } from "./agent";

describe("Token Plan model errors", () => {
  it("names the plan when its host refuses a model", () => {
    const body = '{ "error": { "code": "400", "message": "Unsupported model mimo-v2.6-pro-ultraspeed" } }';
    expect(
      tokenPlanUnsupportedMessage(
        "https://token-plan-sgp.xiaomimimo.com/v1/chat/completions",
        400,
        body,
        "mimo-v2.6-pro-ultraspeed",
      ),
    ).toBe(
      "Your MiMo Token Plan does not include mimo-v2.6-pro-ultraspeed. Pick another MiMo model with /models, or use a pay-as-you-go MiMo key for it.",
    );
  });

  it("leaves other errors alone", () => {
    const body = '{"error":{"message":"Unsupported model x"}}';
    expect(tokenPlanUnsupportedMessage("https://api.xiaomimimo.com/v1/chat/completions", 400, body, "x")).toBeNull();
    expect(tokenPlanUnsupportedMessage("https://token-plan-sgp.xiaomimimo.com/v1", 401, body, "x")).toBeNull();
  });
});
