import "./style.css";

const apiKeyInput = getElement<HTMLInputElement>("apiKeyInput");
const startButton = getElement<HTMLButtonElement>("startButton");
const stopButton = getElement<HTMLButtonElement>("stopButton");
const statusText = getElement<HTMLParagraphElement>("statusText");
const transcriptPreview = getElement<HTMLOutputElement>("transcriptPreview");
const errorText = getElement<HTMLParagraphElement>("errorText");

void loadApiKey();

stopButton.hidden = true;
transcriptPreview.value = "Recorder appears on the current ChatGPT or Claude page.";

startButton.addEventListener("click", () => {
  void toggleRecorder().catch((error: unknown) => {
    setError(error instanceof Error ? error.message : "Failed to toggle recorder.");
  });
});

apiKeyInput.addEventListener("change", () => {
  void chrome.storage.local.set({ amivoiceApiKey: apiKeyInput.value.trim() });
});

async function toggleRecorder(): Promise<void> {
  clearError();

  const apiKey = apiKeyInput.value.trim();
  if (!apiKey) {
    setError("AmiVoice API key is required.");
    return;
  }

  await chrome.storage.local.set({ amivoiceApiKey: apiKey });

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab.id) {
    throw new Error("Active tab was not found.");
  }

  await sendMessageWithContentScriptRetry(tab.id, { type: "TOGGLE_RECORDER_OVERLAY" });
  statusText.textContent = "Recorder toggled";
  window.close();
}

async function sendMessageWithContentScriptRetry(
  tabId: number,
  message: { type: "TOGGLE_RECORDER_OVERLAY" }
): Promise<void> {
  try {
    await chrome.tabs.sendMessage(tabId, message);
    return;
  } catch (error) {
    if (!(error instanceof Error) || !error.message.includes("Receiving end does not exist")) {
      throw error;
    }

    await chrome.scripting.executeScript({
      target: { tabId },
      files: ["content.js"]
    });
    await chrome.tabs.sendMessage(tabId, message);
  }
}

async function loadApiKey(): Promise<void> {
  const stored = await chrome.storage.local.get("amivoiceApiKey");
  if (typeof stored.amivoiceApiKey === "string") {
    apiKeyInput.value = stored.amivoiceApiKey;
  }
}

function setError(message: string): void {
  statusText.textContent = "Error";
  errorText.hidden = false;
  errorText.textContent = message;
}

function clearError(): void {
  errorText.hidden = true;
  errorText.textContent = "";
}

function getElement<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);

  if (!element) {
    throw new Error(`Element #${id} was not found.`);
  }

  return element as T;
}
