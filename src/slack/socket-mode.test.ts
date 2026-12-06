import { describe, expect, it } from "vitest";
import { type SlackMessageEvent, SlackSocketMode } from "./socket-mode";

function makeSocket() {
  const events: SlackMessageEvent[] = [];
  const socket = new SlackSocketMode({
    openUrl: async () => null,
    onEvent: (event) => events.push(event),
  });
  return { socket, events };
}

describe("Slack Socket Mode envelopes", () => {
  it("acknowledges before handling the event", () => {
    const order: string[] = [];
    const events: SlackMessageEvent[] = [];
    const socket = new SlackSocketMode({
      openUrl: async () => null,
      onEvent: (event) => {
        order.push("event");
        events.push(event);
      },
    });

    socket.handleEnvelope(
      {
        type: "events_api",
        envelope_id: "env-1",
        payload: { event: { type: "message", channel: "D1", user: "U1", text: "hi", ts: "1.2" } },
      },
      (data) => order.push(`ack:${data}`),
    );

    expect(events).toHaveLength(1);
    expect(order[0]).toBe('ack:{"envelope_id":"env-1"}');
    expect(order[1]).toBe("event");
  });

  it("marks the connection connected on hello and ignores unknown envelopes", () => {
    const states: string[] = [];
    const events: SlackMessageEvent[] = [];
    const socket = new SlackSocketMode({
      openUrl: async () => null,
      onEvent: (event) => events.push(event),
      onState: (state) => states.push(state),
    });

    socket.handleEnvelope({ type: "hello" }, () => {});
    expect(socket.getState()).toBe("connected");
    expect(states).toContain("connected");

    socket.handleEnvelope({ type: "interactive", envelope_id: "x" }, () => {});
    expect(events).toHaveLength(0);
  });

  it("acks every envelope that carries an id, including ones it ignores", () => {
    const { socket } = makeSocket();
    const acked: string[] = [];
    socket.handleEnvelope({ type: "interactive", envelope_id: "env-2" }, (data) => acked.push(data));
    expect(acked).toEqual(['{"envelope_id":"env-2"}']);
  });
});
