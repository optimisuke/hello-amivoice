import "./style.css";

const apiKeyInput = getElement<HTMLInputElement>("apiKeyInput");
const startButton = getElement<HTMLButtonElement>("startButton");
const stopButton = getElement<HTMLButtonElement>("stopButton");
const statusText = getElement<HTMLParagraphElement>("statusText");
const transcriptPreview = getElement<HTMLOutputElement>("transcriptPreview");
const errorText = getElement<HTMLParagraphElement>("errorText");

void loadApiKey();

stopButton.hidden = true;
transcriptPreview.value = "Recorder opens in a dedicated tab for microphone permission.";

startButton.addEventListener("click", () => {
  void openRecorder().catch((error: unknown) => {
    setError(error instanceof Error ? error.message : "Failed to open recorder.");
  });
});

apiKeyInput.addEventListener("change", () => {
  void chrome.storage.local.set({ amivoiceApiKey: apiKeyInput.value.trim() });
});

async function openRecorder(): Promise<void> {
  clearError();

  const apiKey = apiKeyInput.value.trim();
  if (!apiKey) {
    setError("AmiVoice API key is required.");
    return;
  }

  await chrome.storage.local.set({ amivoiceApiKey: apiKey });

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const targetTabId = tab.id ? String(tab.id) : "";
  const recorderUrl = chrome.runtime.getURL(
    `src/recorder/index.html?targetTabId=${encodeURIComponent(targetTabId)}`
  );

  await chrome.tabs.create({ url: recorderUrl });
  statusText.textContent = "Recorder opened";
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
