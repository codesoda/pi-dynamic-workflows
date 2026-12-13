import assert from "node:assert/strict";
import test from "node:test";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { appendAgentLaunchContext, PI_AGENT_LAUNCH_CONTEXT_ENTRY_TYPE } from "../src/agent-launch-context.js";

test("agent launch metadata is stored in an extension-readable custom session entry", () => {
  const sessionManager = SessionManager.inMemory();
  const metadata = { fast: true, openai_mode: "ultrafast", nested: { enabled: false } };

  appendAgentLaunchContext(sessionManager, "reviewer", metadata);

  const entry = sessionManager
    .getEntries()
    .find((candidate) => candidate.type === "custom" && candidate.customType === PI_AGENT_LAUNCH_CONTEXT_ENTRY_TYPE);
  assert.ok(entry);
  assert.deepEqual(entry.data, { version: 1, agentType: "reviewer", metadata });
});

test("a continuing thread can reset a previous Fast preference", () => {
  const sessionManager = SessionManager.inMemory();
  appendAgentLaunchContext(sessionManager, "reviewer", { fast: true });
  appendAgentLaunchContext(sessionManager, "reviewer", undefined, true);
  appendAgentLaunchContext(sessionManager, "reviewer", undefined, true);

  const entries = sessionManager
    .getBranch()
    .filter((entry) => entry.type === "custom" && entry.customType === PI_AGENT_LAUNCH_CONTEXT_ENTRY_TYPE);
  assert.equal(entries.length, 2, "repeated metadata-free turns do not append duplicate reset entries");
  assert.deepEqual(entries[1]?.data, { version: 1, agentType: "reviewer", metadata: {} });
});

test("missing or empty launch metadata does not add a session entry", () => {
  const sessionManager = SessionManager.inMemory();
  const before = sessionManager.getEntries().length;

  appendAgentLaunchContext(sessionManager, "reviewer", undefined);
  appendAgentLaunchContext(sessionManager, "reviewer", {});

  assert.equal(sessionManager.getEntries().length, before);
});
