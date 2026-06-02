import type { EmotionLabel } from "./emotion";

export function formatEmotionInput(
  emotion: EmotionLabel,
  transcript: string
): string {
  return `${emotion.emoji} ${emotion.label}\n\n${transcript}`.trim();
}
