export type AmiVoiceRecognitionJob = {
  sessionid?: string;
  text?: string;
  code?: string;
  message?: string;
};

export type AmiVoiceSentimentSegment = {
  starttime?: number;
  endtime?: number;
  [key: string]: unknown;
};

export type AmiVoiceRecognitionResult = {
  status?: "queued" | "started" | "processing" | "completed" | "error";
  text?: string;
  code?: string;
  message?: string;
  error_message?: string;
  results?: {
    segments?: Array<{
      text?: string;
      results?: Array<{ text?: string }>;
    }>;
  };
  segments?: Array<{
    text?: string;
    results?: Array<{ text?: string }>;
  }>;
  sentiment_analysis?: {
    segments?: AmiVoiceSentimentSegment[];
    code?: number;
    error_code?: string;
    error_message?: string;
  };
};

const ASYNC_V1_RECOGNITIONS_URL =
  "https://acp-api-async.amivoice.com/v1/recognitions";

const POLL_INTERVAL_MS = 10000;
const MAX_POLL_ATTEMPTS = 60;

export type AmiVoiceRecognitionStatus = NonNullable<AmiVoiceRecognitionResult["status"]>;

export async function recognizeWithSentiment(
  audio: Blob,
  apiKey: string,
  onStatus?: (status: AmiVoiceRecognitionStatus, attempt: number) => void
): Promise<AmiVoiceRecognitionResult> {
  const formData = new FormData();
  formData.set(
    "d",
    "grammarFileNames=-a-general sentimentAnalysis=True loggingOptOut=True"
  );
  formData.set("u", apiKey);
  formData.set("a", audio, "recording.wav");

  const createResponse = await fetch(ASYNC_V1_RECOGNITIONS_URL, {
    method: "POST",
    body: formData
  });
  const job = (await createResponse.json()) as AmiVoiceRecognitionJob;

  if (!createResponse.ok || !job.sessionid) {
    throw new Error(job.message || "Failed to create AmiVoice recognition job.");
  }

  for (let attempt = 0; attempt < MAX_POLL_ATTEMPTS; attempt += 1) {
    await delay(POLL_INTERVAL_MS);

    const resultResponse = await fetch(
      `${ASYNC_V1_RECOGNITIONS_URL}/${job.sessionid}`,
      {
        headers: {
          Authorization: `Bearer ${apiKey}`
        }
      }
    );
    const result = (await resultResponse.json()) as AmiVoiceRecognitionResult;

    if (!resultResponse.ok) {
      throw new Error(result.message || "Failed to fetch AmiVoice result.");
    }

    if (result.status) {
      onStatus?.(result.status, attempt + 1);
    }

    if (result.status === "completed") {
      return result;
    }

    if (result.status === "error") {
      throw new Error(result.error_message || "AmiVoice recognition failed.");
    }
  }

  throw new Error("AmiVoice recognition timed out.");
}

function delay(ms: number): Promise<void> {
  return new Promise((resolveDelay) => {
    window.setTimeout(resolveDelay, ms);
  });
}

export function extractTranscript(result: AmiVoiceRecognitionResult): string {
  if (result.text && result.text !== "...") {
    return result.text.trim();
  }

  const segmentText =
    result.results?.segments
      ?.map((segment) => segment.text || segment.results?.[0]?.text || "")
      .join("") ||
    result.segments
      ?.map((segment) => segment.text || segment.results?.[0]?.text || "")
      .join("") ||
    "";

  return segmentText.trim();
}
