import type { SoundPreset } from '../../shared/types';

export interface SoundPlayResult {
  played: boolean;
  blocked?: boolean;
  error?: string;
}

type AudioContextConstructor = typeof AudioContext;

export const MIN_SOUND_VOLUME_PCT = 0;
export const DEFAULT_SOUND_VOLUME_PCT = 100;
export const MAX_SOUND_VOLUME_PCT = 300;

const MIN_GAIN = 0.0001;

/**
 * Clamps a volume percentage to [0, 300], falling back to 100% for non-finite inputs.
 */
export function normalizeVolumePct(
  volumePct: number = DEFAULT_SOUND_VOLUME_PCT,
): number {
  if (typeof volumePct !== 'number' || !Number.isFinite(volumePct)) {
    return DEFAULT_SOUND_VOLUME_PCT;
  }
  return Math.min(MAX_SOUND_VOLUME_PCT, Math.max(MIN_SOUND_VOLUME_PCT, volumePct));
}

interface PresetToneSpec {
  type: OscillatorType;
  startFreq: number;
  endFreq?: number;
  offsetSec: number;
  durationSec: number;
  peakGain: number;
  attackSec: number;
}

const PRESET_TONES: Record<SoundPreset, readonly PresetToneSpec[]> = {
  'chime-subtle': [
    // Warm two-note major-third sine + triangle chime (C5 -> E5).
    {
      type: 'sine',
      startFreq: 523.25,
      offsetSec: 0,
      durationSec: 0.28,
      peakGain: 0.12,
      attackSec: 0.016,
    },
    {
      type: 'triangle',
      startFreq: 523.25,
      offsetSec: 0,
      durationSec: 0.22,
      peakGain: 0.035,
      attackSec: 0.016,
    },
    {
      type: 'sine',
      startFreq: 659.25,
      offsetSec: 0.11,
      durationSec: 0.34,
      peakGain: 0.14,
      attackSec: 0.018,
    },
    {
      type: 'triangle',
      startFreq: 659.25,
      offsetSec: 0.11,
      durationSec: 0.26,
      peakGain: 0.035,
      attackSec: 0.018,
    },
  ],
  'bell-soft': [
    // Gentle harmonic bell decay (G5 fundamental + octave overtone).
    {
      type: 'sine',
      startFreq: 783.99,
      offsetSec: 0,
      durationSec: 0.6,
      peakGain: 0.14,
      attackSec: 0.01,
    },
    {
      type: 'sine',
      startFreq: 1567.98,
      offsetSec: 0,
      durationSec: 0.36,
      peakGain: 0.045,
      attackSec: 0.008,
    },
  ],
  'pop-playful': [
    // Crisp ascending bubble pop followed by a subtle sparkle pop.
    {
      type: 'sine',
      startFreq: 380,
      endFreq: 760,
      offsetSec: 0,
      durationSec: 0.12,
      peakGain: 0.15,
      attackSec: 0.01,
    },
    {
      type: 'sine',
      startFreq: 960,
      endFreq: 1080,
      offsetSec: 0.1,
      durationSec: 0.11,
      peakGain: 0.09,
      attackSec: 0.008,
    },
  ],
  'ping-crisp': [
    // Short high-clarity notification ping (A5).
    {
      type: 'sine',
      startFreq: 880,
      offsetSec: 0,
      durationSec: 0.25,
      peakGain: 0.15,
      attackSec: 0.008,
    },
    {
      type: 'sine',
      startFreq: 1760,
      offsetSec: 0,
      durationSec: 0.12,
      peakGain: 0.03,
      attackSec: 0.006,
    },
  ],
};

function setAudioParam(
  param: AudioParam | undefined,
  value: number,
  time: number,
): void {
  if (!param) {
    return;
  }
  if (typeof param.setValueAtTime === 'function') {
    param.setValueAtTime(value, time);
  } else {
    param.value = value;
  }
}

function createBoostLimiter(
  ctx: AudioContext,
  now: number,
): DynamicsCompressorNode | null {
  if (typeof ctx.createDynamicsCompressor !== 'function') {
    return null;
  }

  const limiter = ctx.createDynamicsCompressor();
  setAudioParam(limiter.threshold, -6, now);
  setAudioParam(limiter.knee, 12, now);
  setAudioParam(limiter.ratio, 8, now);
  setAudioParam(limiter.attack, 0.003, now);
  setAudioParam(limiter.release, 0.12, now);
  limiter.connect(ctx.destination);
  return limiter;
}

function getAudioContextConstructor(): AudioContextConstructor | null {
  if (typeof window === 'undefined') {
    return null;
  }

  const win = window as Window & {
    AudioContext?: AudioContextConstructor;
    webkitAudioContext?: AudioContextConstructor;
  };
  return (
    win.AudioContext ??
    (typeof AudioContext !== 'undefined' ? AudioContext : undefined) ??
    win.webkitAudioContext ??
    null
  );
}

function scheduleTone(
  ctx: AudioContext,
  options: {
    type: OscillatorType;
    startFreq: number;
    endFreq?: number;
    startTime: number;
    durationSec: number;
    peakGain: number;
    attackSec?: number;
    destination?: AudioNode;
    gainScale?: number;
    onEnded?: () => void;
  },
): void {
  const {
    type,
    startFreq,
    endFreq,
    startTime,
    durationSec,
    peakGain,
    attackSec = 0.012,
    destination,
    gainScale = 1,
    onEnded,
  } = options;

  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = type;
  osc.frequency.setValueAtTime(startFreq, startTime);
  if (endFreq !== undefined && endFreq !== startFreq) {
    osc.frequency.exponentialRampToValueAtTime(
      endFreq,
      startTime + durationSec,
    );
  }

  const safeAttackEnd = startTime + Math.min(attackSec, durationSec * 0.4);
  const stopTime = startTime + durationSec;
  const scaledPeakGain = Math.max(MIN_GAIN, peakGain * gainScale);

  gain.gain.setValueAtTime(MIN_GAIN, startTime);
  gain.gain.exponentialRampToValueAtTime(scaledPeakGain, safeAttackEnd);
  gain.gain.exponentialRampToValueAtTime(MIN_GAIN, stopTime);

  osc.connect(gain);
  gain.connect(destination ?? ctx.destination);

  osc.onended = () => {
    try {
      osc.disconnect();
      gain.disconnect();
    } catch {
      // Ignore cleanup errors on already-disconnected nodes.
    } finally {
      onEnded?.();
    }
  };

  osc.start(startTime);
  osc.stop(stopTime + 0.02);
}

/**
 * Zero-dependency Web Audio API procedural synthesizer for notification chimes.
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;

  private ensureContext(): AudioContext | null {
    try {
      if (this.ctx && this.ctx.state !== 'closed') {
        return this.ctx;
      }
      const Ctor = getAudioContextConstructor();
      if (!Ctor) {
        return null;
      }
      this.ctx = new Ctor();
      return this.ctx;
    } catch {
      return null;
    }
  }

  /**
   * Attempts to create and resume the underlying AudioContext from a user gesture.
   */
  async unlock(): Promise<boolean> {
    try {
      const ctx = this.ensureContext();
      if (!ctx) {
        return false;
      }
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      return ctx.state === 'running';
    } catch {
      return false;
    }
  }

  /**
   * Synthesizes and plays one of the four built-in notification sound presets.
   */
  async play(
    preset: SoundPreset,
    volumePct: number = DEFAULT_SOUND_VOLUME_PCT,
  ): Promise<SoundPlayResult> {
    let limiter: DynamicsCompressorNode | null = null;
    try {
      const clampedVolumePct = normalizeVolumePct(volumePct);
      if (clampedVolumePct <= 0) {
        return { played: true };
      }

      const ctx = this.ensureContext();
      if (!ctx) {
        return { played: false, error: 'Web Audio API unavailable' };
      }

      if (ctx.state === 'suspended') {
        try {
          await ctx.resume();
        } catch {
          return { played: false, blocked: true };
        }
      }

      if (ctx.state !== 'running') {
        return { played: false, blocked: true };
      }

      const now = ctx.currentTime;
      const gainScale = clampedVolumePct / 100;
      limiter =
        clampedVolumePct > DEFAULT_SOUND_VOLUME_PCT
          ? createBoostLimiter(ctx, now)
          : null;
      const outputNode: AudioNode = limiter ?? ctx.destination;

      const tones = PRESET_TONES[preset];
      let remainingTones = tones.length;
      const handleToneEnded = () => {
        remainingTones -= 1;
        if (remainingTones <= 0 && limiter) {
          try {
            limiter.disconnect();
          } catch {
            // Ignore cleanup errors on already-disconnected nodes.
          }
        }
      };

      for (const tone of tones) {
        scheduleTone(ctx, {
          type: tone.type,
          startFreq: tone.startFreq,
          endFreq: tone.endFreq,
          startTime: now + tone.offsetSec,
          durationSec: tone.durationSec,
          peakGain: tone.peakGain,
          attackSec: tone.attackSec,
          destination: outputNode,
          gainScale,
          onEnded: handleToneEnded,
        });
      }

      return { played: true };
    } catch (error) {
      if (limiter) {
        try {
          limiter.disconnect();
        } catch {
          // Ignore cleanup errors on already-disconnected nodes.
        }
      }
      return {
        played: false,
        error:
          error instanceof Error ? error.message : 'Web Audio playback failed',
      };
    }
  }

  /**
   * Cleanly closes the underlying AudioContext if open.
   */
  dispose(): void {
    if (this.ctx && this.ctx.state !== 'closed') {
      void this.ctx.close().catch(() => undefined);
    }
    this.ctx = null;
  }
}

export const soundEngine = new SoundEngine();

export function playSoundPreset(
  preset: SoundPreset,
  volumePct: number = DEFAULT_SOUND_VOLUME_PCT,
): Promise<SoundPlayResult> {
  return soundEngine.play(preset, volumePct);
}
