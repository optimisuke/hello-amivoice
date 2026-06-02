import type { AmiVoiceSentimentSegment } from "./amivoice";

export type EmotionLabel = {
  emoji: string;
  label: "楽しい" | "不安・困惑" | "不満" | "怒り" | "期待";
};

const DEFAULT_EMOTION: EmotionLabel = {
  emoji: "😀",
  label: "楽しい"
};

type EmotionScore = EmotionLabel & {
  score: number;
};

const PARAMETER_ALIASES = {
  joy: ["joy", "喜び"],
  confusion: ["confusion", "困惑"],
  uncertainty: ["uncertainty", "不確実"],
  agitation: ["agitation", "動揺"],
  dissatisfaction: ["dissatisfaction", "不満"],
  aggression: ["aggression", "anger", "攻撃性憤り"],
  expectation: ["expectation", "期待"],
  excitement: ["excitement", "興奮"],
  passion: ["passion", "情熱"],
  stress: ["stress", "ストレス"]
} as const;

export function selectEmotionLabel(
  segments: AmiVoiceSentimentSegment[] | undefined
): EmotionLabel {
  if (!segments?.length) {
    return DEFAULT_EMOTION;
  }

  const averages = averageSentimentValues(segments);
  const scores: EmotionScore[] = [
    {
      emoji: "😡",
      label: "怒り",
      score:
        valueOf(averages, PARAMETER_ALIASES.aggression) * 1.4 +
        valueOf(averages, PARAMETER_ALIASES.dissatisfaction) +
        valueOf(averages, PARAMETER_ALIASES.stress) * 0.2
    },
    {
      emoji: "😰",
      label: "不安・困惑",
      score:
        valueOf(averages, PARAMETER_ALIASES.confusion) * 1.2 +
        valueOf(averages, PARAMETER_ALIASES.uncertainty) +
        valueOf(averages, PARAMETER_ALIASES.agitation) +
        valueOf(averages, PARAMETER_ALIASES.stress) * 0.2
    },
    {
      emoji: "😞",
      label: "不満",
      score:
        valueOf(averages, PARAMETER_ALIASES.dissatisfaction) * 1.3 +
        valueOf(averages, PARAMETER_ALIASES.stress) * 0.25
    },
    {
      emoji: "🤩",
      label: "期待",
      score:
        valueOf(averages, PARAMETER_ALIASES.expectation) +
        valueOf(averages, PARAMETER_ALIASES.passion) +
        valueOf(averages, PARAMETER_ALIASES.excitement) * 0.5
    },
    {
      emoji: "😀",
      label: "楽しい",
      score:
        valueOf(averages, PARAMETER_ALIASES.joy) * 1.4 +
        valueOf(averages, PARAMETER_ALIASES.excitement) * 0.5
    }
  ];

  return scores.reduce((best, current) =>
    current.score > best.score ? current : best
  );
}

function averageSentimentValues(
  segments: AmiVoiceSentimentSegment[]
): Record<string, number> {
  const totals: Record<string, number> = {};
  const counts: Record<string, number> = {};

  for (const segment of segments) {
    for (const [key, rawValue] of Object.entries(segment)) {
      if (key === "starttime" || key === "endtime") {
        continue;
      }

      const value = typeof rawValue === "number" ? rawValue : Number(rawValue);
      if (!Number.isFinite(value)) {
        continue;
      }

      totals[key] = (totals[key] ?? 0) + value;
      counts[key] = (counts[key] ?? 0) + 1;
    }
  }

  return Object.fromEntries(
    Object.entries(totals).map(([key, total]) => [key, total / counts[key]])
  );
}

function valueOf(
  values: Record<string, number>,
  aliases: readonly string[]
): number {
  for (const alias of aliases) {
    const value = values[alias];
    if (typeof value === "number") {
      return value;
    }
  }

  return 0;
}
