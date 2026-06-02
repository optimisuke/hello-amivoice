# AmiVoice Emotion Input

Chrome Extension (Manifest V3) for inserting AmiVoice transcription with an emotion label into ChatGPT or Claude.

## Features

- Records microphone audio with `getUserMedia` and `MediaRecorder`
- Streams 16 kHz mono PCM audio to AmiVoice WebSocket for realtime transcription
- Records the same microphone input as 16 kHz mono PCM WAV
- Sends the completed recording to AmiVoice async HTTP v1 with `sentimentAnalysis=True`
- Inserts the final transcript with one representative emotion label
- Selects a representative emotion label
- Inserts formatted text into ChatGPT or Claude without submitting

## Setup

```sh
npm install
npm run build
```

Then load `dist/` in Chrome:

1. Open `chrome://extensions`
2. Enable Developer mode
3. Click Load unpacked
4. Select this project's `dist/` directory

## Usage

1. Open `https://chatgpt.com` or `https://claude.ai`
2. Focus the prompt input
3. Open the extension popup
4. Enter your AmiVoice API key
5. Click Open Recorder
6. Click Start Recording in the dedicated recorder tab
7. Allow microphone access when Chrome asks
8. Speak
9. Watch realtime transcription update in the recorder preview
10. Click Stop Recording
11. Review the inserted text before sending

Example inserted text:

```text
😰 不安・困惑

このエラーの原因が分からず困っています
```

## Notes

Realtime transcription uses AmiVoice WebSocket with 16 kHz mono PCM chunks. Sentiment analysis uses AmiVoice async HTTP v1 because AmiVoice documents sentiment analysis as available on the async interface and not on async v2 yet. Browser microphone input is encoded as 16 kHz mono PCM WAV before async upload because this matches the format used by the verified local sample. The request uses:

```text
grammarFileNames=-a-general sentimentAnalysis=True loggingOptOut=True
```

The emotion label is a local heuristic based on the sentiment parameters returned by AmiVoice. If `sentiment_analysis.segments` is empty, the extension falls back to `😀 楽しい`.

## Development

```sh
npm run dev
npm run lint
npm run build
```
