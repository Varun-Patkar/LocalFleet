// Heuristic vision detection: whether a model id names a multimodal model that
// accepts image input. There is no reliable capability field across the ghcp
// (Copilot CLI) catalog or the OpenAI-compatible /v1/models list, so the app
// matches known vision-capable model families by name. Gates the composer's
// image paste/upload — a false positive only surfaces an upload the model may
// reject; a false negative just hides the control.
const VISION_PATTERNS: readonly RegExp[] = [
  // OpenAI / GitHub Copilot
  /gpt-4o/i,
  /gpt-4\.1/i,
  /gpt-5/i,
  /\bo3\b/i,
  /\bo4\b/i,
  // Anthropic Claude (3+ are all multimodal)
  /claude-3/i,
  /claude-4/i,
  /\b(sonnet|opus|haiku)\b/i,
  // Google Gemini / Gemma 3
  /gemini/i,
  /gemma-?3/i,
  // Open vision models commonly run in LM Studio
  /vision/i,
  /-vl\b/i,
  /\bvl-/i,
  /qwen2?\.?5?-?vl/i,
  /llava/i,
  /pixtral/i,
  /llama-?3\.2/i,
  /minicpm-?v/i,
  /moondream/i,
  /internvl/i,
  /phi-3\.5-vision/i,
  /phi-4-multimodal/i,
];

/** True when `model` names a vision-capable (image-accepting) model. */
export function modelSupportsVision(model: string | undefined | null): boolean {
  if (!model) return false;
  return VISION_PATTERNS.some((pattern) => pattern.test(model));
}
