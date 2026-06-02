import { extractTranscript, recognizeWithSentiment } from "../services/amivoice";
import { selectEmotionLabel } from "../services/emotion";
import { formatEmotionInput } from "../services/formatter";
import { AmiVoiceRealtimeSession } from "../services/realtime-amivoice";
import { WavRecorder } from "../services/wav-recorder";
import type { PopupStatus } from "../shared/messages";

import "./style.css";

const startButton = getElement<HTMLButtonElement>("startButton");
const stopButton = getElement<HTMLButtonElement>("stopButton");
const downloadButton = getElement<HTMLButtonElement>("downloadButton");
const statusText = getElement<HTMLParagraphElement>("statusText");
const targetText = getElement<HTMLParagraphElement>("targetText");
const transcriptPreview = getElement<HTMLOutputElement>("transcriptPreview");
const errorText = getElement<HTMLParagraphElement>("errorText");

const targetTabId = getTargetTabId();
let recorder: WavRecorder | null = null;
let realtimeSession: AmiVoiceRealtimeSession | null = null;
let realtimeReady = false;
let realtimeTranscript = "";
let latestRealtimeText = "";
let lastRecordingUrl: string | null = null;
const finalizedTranscripts: string[] = [];

targetText.textContent = targetTabId
  ? `Target tab ID: ${targetTabId}`
  : "Target tab was not provided. Insertion may fail.";

startButton.addEventListener("click", () => {
  void startRecording().catch((error: unknown) => {
    setError(formatRecordingError(error));
  });
});

stopButton.addEventListener("click", () => {
  void stopRecording();
});

downloadButton.addEventListener("click", () => {
  downloadLastRecording();
});

async function startRecording(): Promise<void> {
  clearError();

  const apiKey = await loadApiKey();
  if (!apiKey) {
    setError("AmiVoice API key is required. Enter it in the extension popup first.");
    return;
  }

  realtimeReady = false;
  realtimeTranscript = "";
  latestRealtimeText = "";
  finalizedTranscripts.length = 0;

  realtimeSession = new AmiVoiceRealtimeSession({
    onTranscript: (text, finalized) => {
      realtimeTranscript = text.trim();

      if (finalized && realtimeTranscript) {
        const lastTranscript = finalizedTranscripts.at(-1);
        if (lastTranscript === realtimeTranscript) {
          return;
        }

        finalizedTranscripts.push(realtimeTranscript);
        realtimeTranscript = "";
        updateTranscriptPreview(finalizedTranscripts.join("\n\n"));
        return;
      }

      updateTranscriptPreview(formatRealtimePreview());
    },
    onError: (error) => {
      setError(`Realtime transcription failed: ${error.message}`);
    }
  });
  void realtimeSession
    .connect(apiKey)
    .then(() => {
      realtimeReady = true;
    })
    .catch((error: unknown) => {
      setError(
        error instanceof Error
          ? `Realtime transcription failed: ${error.message}`
          : "Realtime transcription failed."
      );
    });

  recorder = new WavRecorder((chunk) => {
    if (realtimeReady) {
      realtimeSession?.sendPcmAudio(chunk);
    }
  });
  await recorder.start();

  revokeLastRecordingUrl();
  downloadButton.disabled = true;
  transcriptPreview.value = "Recording audio as 16 kHz mono PCM...";
  setStatus("recording");
}

async function stopRecording(): Promise<void> {
  if (!recorder) {
    return;
  }

  setStatus("transcribing");
  const activeRecorder = recorder;
  recorder = null;

  try {
    const apiKey = await loadApiKey();
    const recording = await activeRecorder.stop();
    realtimeSession?.finish();
    await delay(1200);
    setLastRecording(recording.blob);

    if (recording.durationMs < 1200) {
      throw new Error("Recording is too short. Please speak for at least a few seconds.");
    }

    if (recording.peak < 0.01) {
      throw new Error(
        `Recorded audio is almost silent. peak=${recording.peak.toFixed(4)}, rms=${recording.rms.toFixed(4)}`
      );
    }

    transcriptPreview.value = `Transcribing and analyzing emotion...\n\nrecording=${Math.round(
      recording.durationMs / 1000
    )}s size=${recording.blob.size} bytes peak=${recording.peak.toFixed(
      4
    )} rms=${recording.rms.toFixed(4)}`;
    const realtimeText = formatRealtimeTranscript();

    if (realtimeText) {
      const pendingText = `... 感情分析中\n\n${realtimeText}`;
      transcriptPreview.value = pendingText;
      await sendTextToTargetTab(pendingText, "INSERT_EMOTION_TEXT");
      setStatus("completed");
    }

    const result = await recognizeWithSentiment(recording.blob, apiKey, (status, attempt) => {
      statusText.textContent = `Emotion analysis: ${status} (${attempt})`;
    });
    const transcript = extractTranscript(result) || realtimeText;

    if (!transcript) {
      throw new Error("Transcription result was empty.");
    }

    const emotion = selectEmotionLabel(result.sentiment_analysis?.segments);
    const insertText = formatEmotionInput(emotion, transcript);

    transcriptPreview.value = insertText;
    await sendTextToTargetTab(
      insertText,
      realtimeText ? "REPLACE_EMOTION_TEXT" : "INSERT_EMOTION_TEXT"
    );
    setStatus("completed");
  } catch (error) {
    setError(error instanceof Error ? error.message : "Unexpected error occurred.");
  } finally {
    realtimeSession?.close();
    realtimeSession = null;
    realtimeReady = false;
  }
}

function formatRealtimePreview(): string {
  return [...finalizedTranscripts, realtimeTranscript]
    .filter(Boolean)
    .join("\n\n");
}

function formatRealtimeTranscript(): string {
  const transcript = [...finalizedTranscripts, realtimeTranscript]
    .filter(Boolean)
    .join("\n\n")
    .trim();

  return transcript || latestRealtimeText.trim();
}

function updateTranscriptPreview(text: string): void {
  latestRealtimeText = text.trim();
  transcriptPreview.value = text;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolveDelay) => {
    window.setTimeout(resolveDelay, ms);
  });
}

async function sendTextToTargetTab(
  text: string,
  type: "INSERT_EMOTION_TEXT" | "REPLACE_EMOTION_TEXT"
): Promise<void> {
  if (!targetTabId) {
    throw new Error("Target tab was not found. Open the recorder from ChatGPT or Claude.");
  }

  const response = await sendMessageWithContentScriptRetry(targetTabId, {
    type,
    payload: { text }
  });

  if (!response.ok) {
    throw new Error(response.error || "Failed to insert text into the target page.");
  }
}

async function sendMessageWithContentScriptRetry(
  tabId: number,
  message: {
    type: "INSERT_EMOTION_TEXT" | "REPLACE_EMOTION_TEXT";
    payload: { text: string };
  }
): Promise<{ ok?: boolean; error?: string }> {
  try {
    return (await chrome.tabs.sendMessage(tabId, message)) as {
      ok?: boolean;
      error?: string;
    };
  } catch (error) {
    if (!isMissingReceivingEndError(error)) {
      throw error;
    }

    await chrome.scripting.executeScript({
      target: { tabId },
      files: ["content.js"]
    });

    return (await chrome.tabs.sendMessage(tabId, message)) as {
      ok?: boolean;
      error?: string;
    };
  }
}

function isMissingReceivingEndError(error: unknown): boolean {
  return (
    error instanceof Error &&
    error.message.includes("Receiving end does not exist")
  );
}

async function loadApiKey(): Promise<string> {
  const stored = await chrome.storage.local.get("amivoiceApiKey");
  return typeof stored.amivoiceApiKey === "string"
    ? stored.amivoiceApiKey.trim()
    : "";
}

function getTargetTabId(): number | null {
  const value = new URLSearchParams(window.location.search).get("targetTabId");
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function setStatus(status: PopupStatus): void {
  const labels: Record<PopupStatus, string> = {
    idle: "Ready",
    recording: "Recording...",
    transcribing: "Transcribing...",
    completed: "Completed",
    error: "Error"
  };

  statusText.textContent = labels[status];
  startButton.disabled = status === "recording" || status === "transcribing";
  stopButton.disabled = status !== "recording";
}

function setLastRecording(blob: Blob): void {
  revokeLastRecordingUrl();
  lastRecordingUrl = URL.createObjectURL(blob);
  downloadButton.disabled = false;
}

function downloadLastRecording(): void {
  if (!lastRecordingUrl) {
    return;
  }

  const link = document.createElement("a");
  link.href = lastRecordingUrl;
  link.download = "amivoice-recording.wav";
  link.click();
}

function revokeLastRecordingUrl(): void {
  if (lastRecordingUrl) {
    URL.revokeObjectURL(lastRecordingUrl);
    lastRecordingUrl = null;
  }
}

function setError(message: string): void {
  setStatus("error");
  errorText.hidden = false;
  errorText.textContent = message;
}

function clearError(): void {
  errorText.hidden = true;
  errorText.textContent = "";
}

function formatRecordingError(error: unknown): string {
  if (!(error instanceof Error)) {
    return "Failed to start recording.";
  }

  if (error.name === "NotAllowedError" || error.message === "Permission dismissed") {
    return "Microphone permission was not granted. Allow microphone access in Chrome and macOS, then try again.";
  }

  if (error.name === "NotFoundError") {
    return "No microphone was found.";
  }

  return error.message;
}

function getElement<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);

  if (!element) {
    throw new Error(`Element #${id} was not found.`);
  }

  return element as T;
}
