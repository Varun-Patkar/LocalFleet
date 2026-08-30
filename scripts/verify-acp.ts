// Isolation check for the ACP (#3889) workaround against the REAL Copilot CLI.
//
// Runs one turn through the actual ghcp driver and reports whether the turn was
// delivered over the ACP session (the workaround this app exists for) or fell
// back to the stateless `copilot -p` path. Exits 0 only when ACP was used.
//
//   pnpm verify:acp
//   LOCALFLEET_COPILOT_COMMAND=copilot LOCALFLEET_COPILOT_MODEL=gpt-5 pnpm verify:acp
//
// Requires the Copilot CLI installed and signed in (`copilot login`).
import { ghcpDriver } from "../server/src/drivers/ghcp.ts";
import type { RuntimeEvent } from "@localfleet/shared";

const command = process.env.LOCALFLEET_COPILOT_COMMAND || "copilot";
const model = process.env.LOCALFLEET_COPILOT_MODEL;
const threadId = "verify-acp";
const TIMEOUT_MS = 60_000;

function log(line = ""): void {
  process.stdout.write(`${line}\n`);
}

async function main(): Promise<number> {
  log(`Verifying the ACP workaround against \`${command}\`${model ? ` (model ${model})` : ""}…`);

  const instance = await ghcpDriver.create({
    instanceId: threadId,
    displayName: "verify-acp",
    environment: {},
    enabled: true,
    config: { command },
  });

  const events: RuntimeEvent[] = [];
  const completed = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`timed out after ${TIMEOUT_MS / 1000}s waiting for the turn to complete`)),
      TIMEOUT_MS,
    );
    const off = instance.adapter.onEvent((event) => {
      events.push(event);
      if (event.type === "turn.completed") {
        clearTimeout(timer);
        off();
        resolve();
      }
    });
  });

  try {
    await instance.adapter.sendTurn({
      threadId,
      text: "Reply with exactly one word: pong.",
      ...(model ? { model } : {}),
    });
    await completed;
  } finally {
    await instance.dispose().catch(() => {});
  }

  const transport = events.find(
    (e): e is RuntimeEvent & { type: "turn.transport"; transport: "acp" | "cli" } => e.type === "turn.transport",
  )?.transport;
  const sessionId = events.find(
    (e): e is RuntimeEvent & { type: "session.started"; sessionId: string | null } => e.type === "session.started",
  )?.sessionId;
  const reply = events.find(
    (e): e is RuntimeEvent & { type: "item.completed"; itemType: "assistant_text"; text: string } =>
      e.type === "item.completed" && e.itemType === "assistant_text",
  )?.text;
  const error = events.find(
    (e): e is RuntimeEvent & { type: "runtime.error"; message: string } => e.type === "runtime.error",
  )?.message;

  log();
  if (sessionId) log(`ACP session:     ${sessionId}`);
  if (reply) log(`Model reply:     ${reply.replace(/\s+/g, " ").trim().slice(0, 120)}`);
  if (error) log(`Runtime error:   ${error}`);
  log();

  if (transport === "acp") {
    log("PASS — the turn used the ACP session. The #3889 workaround is active (no `-p`).");
    return 0;
  }
  if (transport === "cli") {
    log("FAIL — the turn fell back to `copilot -p`. The ACP workaround is NOT active.");
    log("       Check the Copilot CLI supports `--acp` and is signed in (`copilot login`).");
    return 1;
  }
  log("FAIL — no transport was recorded; the turn never reached the model.");
  return 1;
}

main()
  .then((code) => process.exit(code))
  .catch((err) => {
    log(`ERROR — ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
