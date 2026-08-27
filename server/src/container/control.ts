// Shared who-is-driving state for each bot's desktop container. The computer
// panel toggles this (take-over / give-back) and the turn path reads it to
// decide whether to hand the bot its container "hands" for a given turn.
export type ControlDriver = "user" | "bot";

const control = new Map<string, ControlDriver>();

export function getControl(botId: string): ControlDriver {
  return control.get(botId) ?? "bot";
}

export function setControl(botId: string, driver: ControlDriver): void {
  control.set(botId, driver);
}
