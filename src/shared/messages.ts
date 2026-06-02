export type PopupStatus =
  | "idle"
  | "recording"
  | "transcribing"
  | "completed"
  | "error";

export type InsertEmotionTextMessage = {
  type: "INSERT_EMOTION_TEXT";
  payload: {
    text: string;
  };
};

export type ReplaceEmotionTextMessage = {
  type: "REPLACE_EMOTION_TEXT";
  payload: {
    text: string;
  };
};

export type ToggleOverlayMessage = {
  type: "TOGGLE_RECORDER_OVERLAY";
};

export type ContentMessage =
  | InsertEmotionTextMessage
  | ReplaceEmotionTextMessage
  | ToggleOverlayMessage;
