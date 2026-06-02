import type { ContentMessage } from "../shared/messages";

chrome.runtime.onMessage.addListener((message: ContentMessage, _sender, sendResponse) => {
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
