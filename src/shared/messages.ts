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

export type ContentMessage = InsertEmotionTextMessage | ReplaceEmotionTextMessage;
