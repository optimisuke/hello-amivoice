export type RealtimeTranscriptHandlers = {
  onTranscript: (text: string, finalized: boolean) => void;
  onError: (error: Error) => void;
};

type RealtimeRecognitionResult = {
  text?: string;
  results?: Array<{ text?: string }>;
};

const REALTIME_URL = "wss://acp-api.amivoice.com/v1/nolog/";

export class AmiVoiceRealtimeSession {
  private socket: WebSocket | null = null;
  private ready = false;
  private closed = false;
  private readonly handlers: RealtimeTranscriptHandlers;

  constructor(handlers: RealtimeTranscriptHandlers) {
    this.handlers = handlers;
  }

  async connect(apiKey: string): Promise<void> {
    this.socket = new WebSocket(REALTIME_URL);
    this.socket.binaryType = "arraybuffer";

    await new Promise<void>((resolve, reject) => {
      if (!this.socket) {
        reject(new Error("WebSocket was not initialized."));
        return;
      }

      const handleOpen = (): void => {
        this.socket?.send(
          `s 16K -a-general authorization=${apiKey} resultUpdatedInterval=1000`
        );
      };

      const handleMessage = (event: MessageEvent<string>): void => {
        const message = event.data;
        const eventType = message[0];
        const content = message.slice(2).trim();

        if (eventType === "s") {
          if (content) {
            reject(new Error(content));
            return;
          }

          this.ready = true;
          resolve();
          return;
        }

        this.handleRecognitionEvent(eventType, content);
      };

      const handleError = (): void => {
        const error = new Error("AmiVoice realtime WebSocket failed.");
        this.handlers.onError(error);
        reject(error);
      };

      this.socket.addEventListener("open", handleOpen);
      this.socket.addEventListener("message", handleMessage);
      this.socket.addEventListener("error", handleError);
    });
  }

  async sendAudio(blob: Blob): Promise<void> {
    if (!this.socket || !this.ready || this.closed) {
      return;
    }

    const audio = new Uint8Array(await blob.arrayBuffer());
    const packet = new Uint8Array(audio.length + 1);
    packet[0] = "p".charCodeAt(0);
    packet.set(audio, 1);
    this.socket.send(packet);
  }

  finish(): void {
    if (!this.socket || this.closed) {
      return;
    }

    this.socket.send("e");
  }

  close(): void {
    this.closed = true;
    this.ready = false;
    this.socket?.close();
    this.socket = null;
  }

  private handleRecognitionEvent(eventType: string, content: string): void {
    if (eventType === "U" || eventType === "A" || eventType === "R") {
      const result = parseRecognitionResult(content);
      const transcript = result.text || result.results?.[0]?.text || "";

      if (transcript) {
        this.handlers.onTranscript(transcript, eventType !== "U");
      }
    }

    if (eventType === "e") {
      this.close();
    }
  }
}

function parseRecognitionResult(content: string): RealtimeRecognitionResult {
  if (!content) {
    return {};
  }

  try {
    return JSON.parse(content) as RealtimeRecognitionResult;
  } catch {
    return {};
  }
}
