import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createFauxCore, fauxAssistantMessage } from "@earendil-works/pi-ai";
import { ModelRegistry, ModelRuntime } from "@earendil-works/pi-coding-agent";
import { WorkflowAgent } from "../src/agent.js";
import { runWorkflow } from "../src/workflow.js";
import { withFakeHomeAsync } from "./helpers/fake-home.js";

test("per-child Fast metadata reaches an opted-in extension before a real Pi child starts", {
  timeout: 15_000,
}, async () => {
  const home = mkdtempSync(join(tmpdir(), "dw-fast-home-"));
  const cwd = mkdtempSync(join(tmpdir(), "dw-fast-cwd-"));
  const probeKey = Symbol.for(`dw-fast-probe:${randomUUID()}`);
  const seen: Array<{ fast?: unknown; sessionId: string }> = [];
  (globalThis as Record<symbol, unknown>)[probeKey] = seen;
  const provider = "fauxtest-fast-metadata";
  const core = createFauxCore({
    provider,
    models: [{ id: "faux-model", name: "Faux Model", contextWindow: 128_000, maxTokens: 4_096 }],
  });
  try {
    const extensionDir = join(home, ".pi", "agent", "extensions");
    mkdirSync(extensionDir, { recursive: true });
    writeFileSync(
      join(extensionDir, "fast-metadata-probe.js"),
      `export default function (pi) {
      pi.on("session_start", (_event, ctx) => {
        const entry = [...ctx.sessionManager.getBranch()].reverse().find(
          e => e.type === "custom" && e.customType === "pi:agent-launch-context");
        globalThis[Symbol.for(${JSON.stringify(Symbol.keyFor(probeKey))})].push({
          fast: entry?.data?.metadata?.fast, sessionId: ctx.sessionManager.getSessionId(),
        });
      });
    }`,
    );
    await withFakeHomeAsync(home, async () => {
      const runtime = await ModelRuntime.create({ authPath: join(home, "auth.json"), modelsPath: null });
      runtime.registerProvider(provider, {
        name: provider,
        baseUrl: "http://127.0.0.1:9/faux",
        apiKey: "faux-dummy-key-not-used",
        api: core.api,
        streamSimple: core.streamSimple as never,
        models: core.models.map((model) => ({
          id: model.id,
          name: model.name ?? model.id,
          reasoning: false,
          input: ["text"] as ("text" | "image")[],
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
          contextWindow: model.contextWindow ?? 128_000,
          maxTokens: model.maxTokens ?? 4_096,
        })),
      });
      core.setResponses([0, 1, 2, 3, 4].map(() => fauxAssistantMessage("ok", { stopReason: "stop" })));
      const modelRegistry = new ModelRegistry(runtime);
      const result = await runWorkflow(
        `export const meta = { name: 'fast_probe', description: 'Fast metadata probe' }
const results = await parallel([
  () => agent('fast', { label: 'fast', model: '${provider}/faux-model', fast: true }),
  () => agent('normal', { label: 'normal', model: '${provider}/faux-model', fast: false }),
  () => agent('default', { label: 'default', model: '${provider}/faux-model' }),
])
return results`,
        {
          cwd,
          modelRegistry,
          persistLogs: false,
          concurrency: 3,
          providerMiddlewareExtensions: ["fast-metadata-probe"],
        },
      );
      assert.deepEqual(result.result, ["ok", "ok", "ok"]);
      assert.equal(seen.length, 3);
      assert.deepEqual(
        seen.map((row) => row.fast).sort((a, b) => String(a).localeCompare(String(b))),
        [false, true, undefined].sort((a, b) => String(a).localeCompare(String(b))),
      );
      assert.equal(new Set(seen.map((row) => row.sessionId)).size, 3);

      const threaded = new WorkflowAgent({ cwd, modelRegistry, providerMiddlewareExtensions: ["fast-metadata-probe"] });
      await threaded.run("fast turn", {
        model: `${provider}/faux-model`,
        thread: "reviewer",
        launchMetadata: { fast: true },
      });
      await threaded.run("default turn", { model: `${provider}/faux-model`, thread: "reviewer" });
      assert.equal(seen[3]?.fast, true);
      assert.equal(seen[4]?.fast, undefined, "a later thread turn must not inherit Fast from the prior turn");
      assert.equal(seen[3]?.sessionId, seen[4]?.sessionId);
    });
  } finally {
    delete (globalThis as Record<symbol, unknown>)[probeKey];
    rmSync(home, { recursive: true, force: true });
    rmSync(cwd, { recursive: true, force: true });
  }
});
