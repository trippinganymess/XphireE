import { PassThrough } from "node:stream";
import { setImmediate as tick } from "node:timers/promises";
import { expect, it, vi } from "vitest";
import { GuardedCdpTransport } from "./cdp-interception.ts";

function pipeFixture() {
  const reader = new PassThrough();
  const writer = new PassThrough();
  const commands: { id: number; method: string; sessionId: string; params: object }[] = [];
  const received: object[] = [];
  const stop = vi.fn();
  writer.on("data", (frame: Buffer) => commands.push(JSON.parse(frame.toString("utf8").slice(0, -1))));
  const transport = new GuardedCdpTransport(writer, reader, vi.fn(), stop);
  transport.onmessage = (message) => received.push(message);
  async function receive(message: object) {
    reader.write(JSON.stringify(message) + "\0");
    await tick();
  }
  const attach = (sessionId: string, type: string) => ({
    method: "Target.attachedToTarget", params: { sessionId, targetInfo: { type }, waitingForDebugger: true }
  });
  const reply = () => receive({ id: commands.at(-1)!.id, result: {} });
  return { commands, received, stop, receive, attach, reply, transport };
}

it("preserves attachment/createTarget order while installing flattened interception recursively", async () => {
  const fixture = pipeFixture();
  const page = fixture.attach("page", "page");
  const frame = { ...fixture.attach("frame", "iframe"), sessionId: "page" };
  const worker = { ...fixture.attach("worker", "worker"), sessionId: "frame" };
  const created = { id: 7, result: { targetId: "a-page" } };
  await fixture.receive(page);
  await fixture.receive(frame);
  await fixture.receive(worker);
  await fixture.receive(created);
  for (const [index, session] of ["page", "frame", "worker"].entries()) {
    expect(fixture.received).toHaveLength(index);
    expect(fixture.commands.at(-1)).toMatchObject({
      method: "Target.setAutoAttach", sessionId: session, params: { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }
    });
    await fixture.reply();
    expect(fixture.commands.at(-1)).toMatchObject({
      method: "Fetch.enable", sessionId: session, params: { patterns: [{ urlPattern: "*", requestStage: "Request" }] }
    });
    expect(fixture.received).not.toContainEqual(created);
    await fixture.reply();
  }
  expect(fixture.received).toEqual([page, frame, worker, created]);
  expect(fixture.stop).not.toHaveBeenCalled();
  fixture.transport.close();
});

it("closes without releasing a queued target or resuming a child when interception setup fails", async () => {
  const fixture = pipeFixture();
  await fixture.receive(fixture.attach("page", "page"));
  await fixture.receive({ id: 8, result: { targetId: "a-page" } });
  await fixture.reply();
  await fixture.receive({ id: fixture.commands.at(-1)!.id, error: { code: -32601 } });
  expect(fixture.received).toEqual([]);
  expect(fixture.commands.map((command) => command.method)).toEqual(["Target.setAutoAttach", "Fetch.enable"]);
  expect(fixture.stop).toHaveBeenCalledOnce();
});
