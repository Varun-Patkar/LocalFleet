import type { ProviderDriver } from "@localfleet/shared";
import { createOpenAiCompatibleDriver, type LmStudioConfig } from "./lmstudio.ts";

export const openaiRemoteDriver: ProviderDriver<LmStudioConfig> = createOpenAiCompatibleDriver({
  driverKind: "openai-remote",
  displayName: "Remote OpenAI-compatible",
  defaultUrl: "",
});
