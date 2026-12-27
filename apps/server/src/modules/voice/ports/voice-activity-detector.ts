export type VoiceActivityEvent =
  | { readonly type: "speech-start"; readonly pcm: Uint8Array }
  | { readonly type: "audio"; readonly pcm: Uint8Array }
  | { readonly type: "speech-end" };

export interface VoiceActivityDetector {
  push(pcm: Uint8Array): Promise<readonly VoiceActivityEvent[]>;
  pushSilence(durationMs: number): Promise<readonly VoiceActivityEvent[]>;
  finish(): readonly VoiceActivityEvent[];
  reset(): void;
  close?(): Promise<void>;
}
