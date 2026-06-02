export type WavRecording = {
  blob: Blob;
  durationMs: number;
  peak: number;
  rms: number;
};

export type PcmChunkHandler = (chunk: ArrayBuffer) => void;

export class WavRecorder {
  private audioContext: AudioContext | null = null;
  private processor: ScriptProcessorNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private stream: MediaStream | null = null;
  private chunks: Float32Array[] = [];
  private startedAt = 0;
  private readonly onPcmChunk?: PcmChunkHandler;

  constructor(onPcmChunk?: PcmChunkHandler) {
    this.onPcmChunk = onPcmChunk;
  }

  async start(): Promise<void> {
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    this.audioContext = new AudioContext();
    this.source = this.audioContext.createMediaStreamSource(this.stream);
    this.chunks = [];
    this.startedAt = Date.now();

    if (await this.tryStartAudioWorklet()) {
      return;
    }

    this.startScriptProcessorFallback();
  }

  private async tryStartAudioWorklet(): Promise<boolean> {
    if (!this.audioContext?.audioWorklet || !this.source) {
      return false;
    }

    let moduleObjectUrl: string | null = null;

    try {
      try {
        await this.audioContext.audioWorklet.addModule(
          chrome.runtime.getURL("pcm-recorder-worklet.js")
        );
      } catch {
        moduleObjectUrl = await createWorkletObjectUrl();
        await this.audioContext.audioWorklet.addModule(moduleObjectUrl);
      }

      this.workletNode = new AudioWorkletNode(
        this.audioContext,
        "pcm-recorder-processor",
        {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          outputChannelCount: [1]
        }
      );
      this.workletNode.port.onmessage = (event: MessageEvent<Float32Array>) => {
        const input = event.data;
        this.chunks.push(new Float32Array(input));
        this.onPcmChunk?.(
          encodePcm16(
            normalizeSamples(
              resampleTo16k(input, this.audioContext?.sampleRate ?? 48000)
            )
          )
        );
      };

      this.source.connect(this.workletNode);
      this.workletNode.connect(this.audioContext.destination);
      return true;
    } catch (error) {
      console.warn("AudioWorklet unavailable; using legacy recorder fallback.", error);
      this.workletNode?.disconnect();
      this.workletNode = null;
      return false;
    } finally {
      if (moduleObjectUrl) {
        URL.revokeObjectURL(moduleObjectUrl);
      }
    }
  }

  private startScriptProcessorFallback(): void {
    if (!this.audioContext || !this.source) {
      throw new Error("Audio context was not initialized.");
    }

    this.processor = this.audioContext.createScriptProcessor(4096, 1, 1);
    this.processor.onaudioprocess = (event) => {
      const input = event.inputBuffer.getChannelData(0);
      this.chunks.push(new Float32Array(input));
      this.onPcmChunk?.(
        encodePcm16(
          normalizeSamples(resampleTo16k(input, this.audioContext?.sampleRate ?? 48000))
        )
      );
    };

    this.source.connect(this.processor);
    this.processor.connect(this.audioContext.destination);
  }

  async stop(): Promise<WavRecording> {
    const durationMs = Date.now() - this.startedAt;
    const sourceSampleRate = this.audioContext?.sampleRate ?? 48000;

    this.processor?.disconnect();
    this.workletNode?.disconnect();
    this.source?.disconnect();
    this.stream?.getTracks().forEach((track) => track.stop());
    await this.audioContext?.close();

    const samples = mergeChunks(this.chunks);
    const resampled = resampleTo16k(samples, sourceSampleRate);
    const levels = measureLevels(resampled);
    const normalized = normalizeSamples(resampled, levels.peak);
    const blob = encodeWav(normalized, 16000);

    this.audioContext = null;
    this.processor = null;
    this.workletNode = null;
    this.source = null;
    this.stream = null;
    this.chunks = [];

    return { blob, durationMs, peak: levels.peak, rms: levels.rms };
  }
}

function mergeChunks(chunks: Float32Array[]): Float32Array {
  const length = chunks.reduce((total, chunk) => total + chunk.length, 0);
  const merged = new Float32Array(length);
  let offset = 0;

  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }

  return merged;
}

function resampleTo16k(samples: Float32Array, sourceSampleRate: number): Float32Array {
  const targetSampleRate = 16000;
  if (sourceSampleRate === targetSampleRate) {
    return samples;
  }

  const ratio = sourceSampleRate / targetSampleRate;
  const targetLength = Math.floor(samples.length / ratio);
  const resampled = new Float32Array(targetLength);

  for (let i = 0; i < targetLength; i += 1) {
    const sourceIndex = i * ratio;
    const before = Math.floor(sourceIndex);
    const after = Math.min(before + 1, samples.length - 1);
    const weight = sourceIndex - before;
    resampled[i] = samples[before] * (1 - weight) + samples[after] * weight;
  }

  return resampled;
}

function measureLevels(samples: Float32Array): { peak: number; rms: number } {
  let peak = 0;
  let squareTotal = 0;

  for (const sample of samples) {
    const absolute = Math.abs(sample);
    peak = Math.max(peak, absolute);
    squareTotal += sample * sample;
  }

  return {
    peak,
    rms: samples.length > 0 ? Math.sqrt(squareTotal / samples.length) : 0
  };
}

function normalizeSamples(samples: Float32Array, peak = measureLevels(samples).peak): Float32Array {
  if (peak <= 0) {
    return samples;
  }

  const targetPeak = 0.9;
  const gain = Math.min(targetPeak / peak, 20);
  const normalized = new Float32Array(samples.length);

  for (let i = 0; i < samples.length; i += 1) {
    normalized[i] = samples[i] * gain;
  }

  return normalized;
}

function encodePcm16(samples: Float32Array): ArrayBuffer {
  const buffer = new ArrayBuffer(samples.length * 2);
  const view = new DataView(buffer);
  let offset = 0;

  for (const sample of samples) {
    const clamped = Math.max(-1, Math.min(1, sample));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }

  return buffer;
}

function encodeWav(samples: Float32Array, sampleRate: number): Blob {
  const bytesPerSample = 2;
  const dataSize = samples.length * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  writeString(view, 0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeString(view, 8, "WAVE");
  writeString(view, 12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * bytesPerSample, true);
  view.setUint16(32, bytesPerSample, true);
  view.setUint16(34, 8 * bytesPerSample, true);
  writeString(view, 36, "data");
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (const sample of samples) {
    const clamped = Math.max(-1, Math.min(1, sample));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += bytesPerSample;
  }

  return new Blob([view], { type: "audio/wav" });
}

function writeString(view: DataView, offset: number, value: string): void {
  for (let i = 0; i < value.length; i += 1) {
    view.setUint8(offset + i, value.charCodeAt(i));
  }
}

async function createWorkletObjectUrl(): Promise<string> {
  const response = await fetch(chrome.runtime.getURL("pcm-recorder-worklet.js"));
  if (!response.ok) {
    throw new Error("Failed to load recorder worklet.");
  }

  const source = await response.text();
  const blob = new Blob([source], { type: "text/javascript" });
  return URL.createObjectURL(blob);
}
