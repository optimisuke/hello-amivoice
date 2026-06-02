import { extractTranscript, recognizeWithSentiment } from "../services/amivoice";
import { selectEmotionLabel } from "../services/emotion";
import { formatEmotionInput } from "../services/formatter";
import { AmiVoiceRealtimeSession } from "../services/realtime-amivoice";
import type { ContentMessage } from "../shared/messages";
import { WavRecorder } from "../services/wav-recorder";

let panel: RecorderPanel | null = null;

chrome.runtime.onMessage.addListener((message: ContentMessage, _sender, sendResponse) => {
  if (message.type === "TOGGLE_RECORDER_OVERLAY") {
    toggleRecorderOverlay();
    sendResponse({ ok: true });
    return;
  }

  if (message.type !== "INSERT_EMOTION_TEXT" && message.type !== "REPLACE_EMOTION_TEXT") {
    return;
  }

  const input = findPromptInput();

  if (!input) {
    sendResponse({ ok: false, error: "Input field was not found." });
    return;
  }

  if (message.type === "REPLACE_EMOTION_TEXT") {
    replaceText(input, message.payload.text);
  } else {
    insertText(input, message.payload.text);
  }
  sendResponse({ ok: true });
});

function toggleRecorderOverlay(): void {
  if (panel) {
    panel.destroy();
    panel = null;
    return;
  }

  panel = new RecorderPanel();
}

class RecorderPanel {
  private readonly root = document.createElement("section");
  private readonly status = document.createElement("p");
  private readonly preview = document.createElement("output");
  private readonly error = document.createElement("p");
  private readonly startButton = document.createElement("button");
  private readonly stopButton = document.createElement("button");
  private recorder: WavRecorder | null = null;
  private realtimeSession: AmiVoiceRealtimeSession | null = null;
  private realtimeReady = false;
  private realtimeTranscript = "";
  private latestRealtimeText = "";
  private readonly finalizedTranscripts: string[] = [];

  constructor() {
    this.root.id = "amivoice-emotion-recorder";
    this.root.innerHTML = `<header><strong>AmiVoice Emotion Input</strong></header>`;

    this.startButton.type = "button";
    this.startButton.textContent = "Start";
    this.stopButton.type = "button";
    this.stopButton.textContent = "Stop";
    this.stopButton.disabled = true;

    this.status.className = "amivoice-status";
    this.status.textContent = "Ready";
    this.preview.className = "amivoice-preview";
    this.error.className = "amivoice-error";
    this.error.hidden = true;

    const actions = document.createElement("div");
    actions.className = "amivoice-actions";
    actions.append(this.startButton, this.stopButton);
    this.root.append(actions, this.status, this.preview, this.error);
    document.documentElement.append(this.root);

    injectStyles();

    this.startButton.addEventListener("click", () => {
      void this.startRecording().catch((error: unknown) => {
        this.setError(formatRecordingError(error));
      });
    });
    this.stopButton.addEventListener("click", () => {
      void this.stopRecording();
    });
  }

  destroy(): void {
    this.realtimeSession?.close();
    this.root.remove();
  }

  private async startRecording(): Promise<void> {
    this.clearError();

    const apiKey = await loadApiKey();
    if (!apiKey) {
      this.setError("AmiVoice API key is required. Enter it in the extension popup first.");
      return;
    }

    this.realtimeReady = false;
    this.realtimeTranscript = "";
    this.latestRealtimeText = "";
    this.finalizedTranscripts.length = 0;

    this.realtimeSession = new AmiVoiceRealtimeSession({
      onTranscript: (text, finalized) => {
        this.realtimeTranscript = text.trim();

        if (finalized && this.realtimeTranscript) {
          const lastTranscript = this.finalizedTranscripts.at(-1);
          if (lastTranscript === this.realtimeTranscript) {
            return;
          }

          this.finalizedTranscripts.push(this.realtimeTranscript);
          this.realtimeTranscript = "";
          this.updatePreview(this.finalizedTranscripts.join("\n\n"));
          return;
        }

        this.updatePreview(this.formatRealtimePreview());
      },
      onError: (error) => {
        this.setError(`Realtime transcription failed: ${error.message}`);
      }
    });
    void this.realtimeSession
      .connect(apiKey)
      .then(() => {
        this.realtimeReady = true;
      })
      .catch((error: unknown) => {
        this.setError(
          error instanceof Error
            ? `Realtime transcription failed: ${error.message}`
            : "Realtime transcription failed."
        );
      });

    this.recorder = new WavRecorder((chunk) => {
      if (this.realtimeReady) {
        this.realtimeSession?.sendPcmAudio(chunk);
      }
    });
    await this.recorder.start();

    this.preview.value = "Recording audio as 16 kHz mono PCM...";
    this.setStatus("recording");
  }

  private async stopRecording(): Promise<void> {
    if (!this.recorder) {
      return;
    }

    this.setStatus("transcribing");
    const activeRecorder = this.recorder;
    this.recorder = null;

    try {
      const apiKey = await loadApiKey();
      const recording = await activeRecorder.stop();
      this.realtimeSession?.finish();
      await delay(1200);

      if (recording.durationMs < 1200) {
        throw new Error("Recording is too short. Please speak for at least a few seconds.");
      }

      if (recording.peak < 0.01) {
        throw new Error(
          `Recorded audio is almost silent. peak=${recording.peak.toFixed(4)}, rms=${recording.rms.toFixed(4)}`
        );
      }

      const realtimeText = this.formatRealtimeTranscript();

      if (realtimeText) {
        const pendingText = `... 感情分析中\n\n${realtimeText}`;
        this.preview.value = pendingText;
        replaceOrInsertPromptText(pendingText, "INSERT_EMOTION_TEXT");
        this.setStatus("completed");
      } else {
        this.preview.value = `Transcribing and analyzing emotion...\n\nrecording=${Math.round(
          recording.durationMs / 1000
        )}s size=${recording.blob.size} bytes peak=${recording.peak.toFixed(
          4
        )} rms=${recording.rms.toFixed(4)}`;
      }

      const result = await recognizeWithSentiment(recording.blob, apiKey, (status, attempt) => {
        this.status.textContent = `Emotion analysis: ${status} (${attempt})`;
      });
      const transcript = extractTranscript(result) || realtimeText;

      if (!transcript) {
        throw new Error("Transcription result was empty.");
      }

      const emotion = selectEmotionLabel(result.sentiment_analysis?.segments);
      const insertText = formatEmotionInput(emotion, transcript);

      this.preview.value = insertText;
      replaceOrInsertPromptText(
        insertText,
        realtimeText ? "REPLACE_EMOTION_TEXT" : "INSERT_EMOTION_TEXT"
      );
      this.setStatus("completed");
    } catch (error) {
      this.setError(error instanceof Error ? error.message : "Unexpected error occurred.");
    } finally {
      this.realtimeSession?.close();
      this.realtimeSession = null;
      this.realtimeReady = false;
    }
  }

  private formatRealtimePreview(): string {
    return [...this.finalizedTranscripts, this.realtimeTranscript]
      .filter(Boolean)
      .join("\n\n");
  }

  private formatRealtimeTranscript(): string {
    const transcript = [...this.finalizedTranscripts, this.realtimeTranscript]
      .filter(Boolean)
      .join("\n\n")
      .trim();

    return transcript || this.latestRealtimeText.trim();
  }

  private updatePreview(text: string): void {
    this.latestRealtimeText = text.trim();
    this.preview.value = text;
  }

  private setStatus(status: "idle" | "recording" | "transcribing" | "completed" | "error"): void {
    const labels = {
      idle: "Ready",
      recording: "Recording...",
      transcribing: "Transcribing...",
      completed: "Completed",
      error: "Error"
    };

    this.status.textContent = labels[status];
    this.startButton.disabled = status === "recording" || status === "transcribing";
    this.stopButton.disabled = status !== "recording";
  }

  private setError(message: string): void {
    this.setStatus("error");
    this.error.hidden = false;
    this.error.textContent = message;
  }

  private clearError(): void {
    this.error.hidden = true;
    this.error.textContent = "";
  }
}

function replaceOrInsertPromptText(
  text: string,
  type: "INSERT_EMOTION_TEXT" | "REPLACE_EMOTION_TEXT"
): void {
  const input = findPromptInput();
  if (!input) {
    throw new Error("Input field was not found.");
  }

  if (type === "REPLACE_EMOTION_TEXT") {
    replaceText(input, text);
  } else {
    insertText(input, text);
  }
}

async function loadApiKey(): Promise<string> {
  const stored = await chrome.storage.local.get("amivoiceApiKey");
  return typeof stored.amivoiceApiKey === "string"
    ? stored.amivoiceApiKey.trim()
    : "";
}

function injectStyles(): void {
  if (document.getElementById("amivoice-emotion-recorder-style")) {
    return;
  }

  const style = document.createElement("style");
  style.id = "amivoice-emotion-recorder-style";
  style.textContent = `
    #amivoice-emotion-recorder {
      position: fixed;
      right: 20px;
      bottom: 20px;
      z-index: 2147483647;
      width: min(360px, calc(100vw - 32px));
      padding: 12px;
      border: 1px solid rgba(15, 23, 42, 0.16);
      border-radius: 8px;
      color: #111827;
      background: #ffffff;
      box-shadow: 0 18px 40px rgba(15, 23, 42, 0.24);
      font: 13px/1.45 system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }
    #amivoice-emotion-recorder header {
      margin-bottom: 10px;
    }
    #amivoice-emotion-recorder .amivoice-actions {
      display: flex;
      gap: 8px;
    }
    #amivoice-emotion-recorder button {
      min-height: 34px;
      padding: 0 12px;
      border: 0;
      border-radius: 6px;
      color: #ffffff;
      font: inherit;
      font-weight: 700;
      background: #2563eb;
      cursor: pointer;
    }
    #amivoice-emotion-recorder button:disabled {
      color: #64748b;
      background: #e2e8f0;
      cursor: not-allowed;
    }
    #amivoice-emotion-recorder .amivoice-status {
      margin: 10px 0 0;
      font-weight: 700;
    }
    #amivoice-emotion-recorder .amivoice-preview {
      display: block;
      min-height: 96px;
      max-height: 180px;
      margin-top: 8px;
      padding: 8px;
      overflow: auto;
      border: 1px solid #cbd5e1;
      border-radius: 6px;
      white-space: pre-wrap;
      background: #f8fafc;
    }
    #amivoice-emotion-recorder .amivoice-error {
      margin: 8px 0 0;
      color: #b91c1c;
    }
  `;
  document.documentElement.append(style);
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

function delay(ms: number): Promise<void> {
  return new Promise((resolveDelay) => {
    window.setTimeout(resolveDelay, ms);
  });
}

function findPromptInput(): HTMLElement | null {
  const active = document.activeElement;

  if (isEditableElement(active)) {
    return active;
  }

  const selectors = [
    '#prompt-textarea',
    '[contenteditable="true"][data-placeholder]',
    '[contenteditable="true"]',
    'textarea',
    '[role="textbox"]'
  ];

  for (const selector of selectors) {
    const candidates = Array.from(document.querySelectorAll<HTMLElement>(selector));
    const visible = candidates.find((candidate) => isVisible(candidate));

    if (visible) {
      return visible;
    }
  }

  return null;
}

function isEditableElement(element: Element | null): element is HTMLElement {
  if (!(element instanceof HTMLElement) || !isVisible(element)) {
    return false;
  }

  return (
    element.isContentEditable ||
    element instanceof HTMLTextAreaElement ||
    element instanceof HTMLInputElement ||
    element.getAttribute("role") === "textbox"
  );
}

function isVisible(element: HTMLElement): boolean {
  const rect = element.getBoundingClientRect();
  const style = window.getComputedStyle(element);

  return rect.width > 0 && rect.height > 0 && style.visibility !== "hidden";
}

function insertText(element: HTMLElement, text: string): void {
  element.focus();

  if (element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement) {
    const start = element.selectionStart ?? element.value.length;
    const end = element.selectionEnd ?? element.value.length;
    element.value = `${element.value.slice(0, start)}${text}${element.value.slice(end)}`;
    const cursor = start + text.length;
    element.setSelectionRange(cursor, cursor);
    element.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
    return;
  }

  const selection = window.getSelection();
  if (selection && selection.rangeCount > 0 && element.contains(selection.anchorNode)) {
    selection.deleteFromDocument();
    selection.getRangeAt(0).insertNode(document.createTextNode(text));
    selection.collapseToEnd();
  } else {
    element.textContent = text;
    moveCursorToEnd(element);
  }

  element.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
}

function replaceText(element: HTMLElement, text: string): void {
  element.focus();

  if (element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement) {
    element.value = text;
    element.setSelectionRange(text.length, text.length);
    element.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertReplacementText", data: text }));
    return;
  }

  element.textContent = text;
  moveCursorToEnd(element);
  element.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertReplacementText", data: text }));
}

function moveCursorToEnd(element: HTMLElement): void {
  const range = document.createRange();
  range.selectNodeContents(element);
  range.collapse(false);

  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}
