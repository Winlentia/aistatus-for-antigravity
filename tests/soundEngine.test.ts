import { afterEach, describe, expect, it, vi } from 'vitest';
import { SOUND_PRESETS, type SoundPreset } from '../src/shared/types';
import {
  DEFAULT_SOUND_VOLUME_PCT,
  MAX_SOUND_VOLUME_PCT,
  MIN_SOUND_VOLUME_PCT,
  SoundEngine,
  normalizeVolumePct,
  playSoundPreset,
  soundEngine,
} from '../src/webview/utils/soundEngine';

interface MockAudioParam {
  value: number;
  setValueAtTime: ReturnType<typeof vi.fn>;
  exponentialRampToValueAtTime: ReturnType<typeof vi.fn>;
}

interface MockLimiterParam {
  value: number;
  setValueAtTime?: ReturnType<typeof vi.fn>;
}

interface MockDynamicsCompressorNode {
  threshold: MockLimiterParam;
  knee: MockLimiterParam;
  ratio: MockLimiterParam;
  attack: MockLimiterParam;
  release: MockLimiterParam;
  connect: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
}

interface MockOscillatorNode {
  type: OscillatorType;
  frequency: MockAudioParam;
  onended: (() => void) | null;
  connect: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
  start: ReturnType<typeof vi.fn>;
  stop: ReturnType<typeof vi.fn>;
}

interface MockGainNode {
  gain: MockAudioParam;
  connect: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
}

interface MockAudioContextInstance {
  state: AudioContextState;
  currentTime: number;
  destination: { readonly kind: 'mock-destination' };
  oscillators: MockOscillatorNode[];
  gains: MockGainNode[];
  compressors: MockDynamicsCompressorNode[];
  createOscillator: ReturnType<typeof vi.fn>;
  createGain: ReturnType<typeof vi.fn>;
  createDynamicsCompressor?: ReturnType<typeof vi.fn>;
  resume: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
}

interface MockAudioContextOptions {
  initialState?: AudioContextState;
  currentTime?: number;
  resumeBehavior?: 'resolve-running' | 'stay-suspended' | 'reject';
  closeBehavior?: 'resolve-closed' | 'reject';
  throwOnCreateOscillator?: unknown;
  supportsDynamicsCompressor?: boolean;
  compressorParamsWithoutSetValueAtTime?: boolean;
}

function createMockAudioParam(initialValue = 0): MockAudioParam {
  const param: MockAudioParam = {
    value: initialValue,
    setValueAtTime: vi.fn((val: number) => {
      param.value = val;
    }),
    exponentialRampToValueAtTime: vi.fn((val: number) => {
      param.value = val;
    }),
  };
  return param;
}

function createMockLimiterParam(
  withoutSetValueAtTime = false,
): MockLimiterParam {
  const param: MockLimiterParam = { value: 0 };
  if (!withoutSetValueAtTime) {
    param.setValueAtTime = vi.fn((val: number) => {
      param.value = val;
    });
  }
  return param;
}

function createMockAudioContextFactory(options: MockAudioContextOptions = {}) {
  const instances: MockAudioContextInstance[] = [];

  const AudioContextMock = vi.fn(function MockAudioContextCtor() {
    const oscillators: MockOscillatorNode[] = [];
    const gains: MockGainNode[] = [];
    const compressors: MockDynamicsCompressorNode[] = [];

    const instance: MockAudioContextInstance = {
      state: options.initialState ?? 'running',
      currentTime: options.currentTime ?? 1,
      destination: { kind: 'mock-destination' },
      oscillators,
      gains,
      compressors,
      createOscillator: vi.fn(() => {
        if (options.throwOnCreateOscillator !== undefined) {
          throw options.throwOnCreateOscillator;
        }
        const osc: MockOscillatorNode = {
          type: 'sine',
          frequency: createMockAudioParam(440),
          onended: null,
          connect: vi.fn(),
          disconnect: vi.fn(),
          start: vi.fn(),
          stop: vi.fn(),
        };
        oscillators.push(osc);
        return osc;
      }),
      createGain: vi.fn(() => {
        const gain: MockGainNode = {
          gain: createMockAudioParam(0),
          connect: vi.fn(),
          disconnect: vi.fn(),
        };
        gains.push(gain);
        return gain;
      }),
      resume: vi.fn(async () => {
        const mode = options.resumeBehavior ?? 'resolve-running';
        if (mode === 'reject') {
          throw new Error('Autoplay policy blocked resume');
        }
        if (mode === 'resolve-running') {
          instance.state = 'running';
        }
      }),
      close: vi.fn(async () => {
        if (options.closeBehavior === 'reject') {
          throw new Error('Close failed');
        }
        instance.state = 'closed';
      }),
    };

    if (options.supportsDynamicsCompressor !== false) {
      instance.createDynamicsCompressor = vi.fn(() => {
        const withoutSetter = Boolean(
          options.compressorParamsWithoutSetValueAtTime,
        );
        const compressor: MockDynamicsCompressorNode = {
          threshold: createMockLimiterParam(withoutSetter),
          knee: createMockLimiterParam(withoutSetter),
          ratio: createMockLimiterParam(withoutSetter),
          attack: createMockLimiterParam(withoutSetter),
          release: createMockLimiterParam(withoutSetter),
          connect: vi.fn(),
          disconnect: vi.fn(),
        };
        compressors.push(compressor);
        return compressor;
      });
    }

    instances.push(instance);
    return instance;
  });

  return { AudioContextMock, instances };
}

function stubBrowserAudioWindow(
  windowProps: Record<string, unknown>,
  globalAudioContext?: unknown,
): void {
  vi.stubGlobal('window', windowProps);
  vi.stubGlobal('AudioContext', globalAudioContext);
}

afterEach(() => {
  soundEngine.dispose();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('SoundEngine', () => {
  describe('unavailable Web Audio API', () => {
    it('returns error without throwing and unlock() returns false when window is undefined', async () => {
      vi.stubGlobal('window', undefined);
      vi.stubGlobal('AudioContext', undefined);

      const engine = new SoundEngine();
      const result = await engine.play('chime-subtle');
      const unlocked = await engine.unlock();

      expect(result).toEqual({
        played: false,
        error: 'Web Audio API unavailable',
      });
      expect(unlocked).toBe(false);
    });

    it('returns error and unlock() returns false when neither AudioContext nor webkitAudioContext exists on window', async () => {
      stubBrowserAudioWindow({}, undefined);

      const engine = new SoundEngine();
      const result = await engine.play('bell-soft');
      const unlocked = await engine.unlock();

      expect(result).toEqual({
        played: false,
        error: 'Web Audio API unavailable',
      });
      expect(unlocked).toBe(false);
    });

    it('handles AudioContext constructor throwing without throwing from play() or unlock()', async () => {
      const ThrowingCtor = vi.fn(() => {
        throw new Error('AudioContext limit exceeded');
      });
      stubBrowserAudioWindow({ AudioContext: ThrowingCtor }, ThrowingCtor);

      const engine = new SoundEngine();
      const result = await engine.play('ping-crisp');
      const unlocked = await engine.unlock();

      expect(result).toEqual({
        played: false,
        error: 'Web Audio API unavailable',
      });
      expect(unlocked).toBe(false);
    });
  });

  describe('preset synthesis', () => {
    const expectedToneCounts: Record<SoundPreset, number> = {
      'chime-subtle': 4,
      'bell-soft': 2,
      'pop-playful': 2,
      'ping-crisp': 2,
    };

    it.each(SOUND_PRESETS)(
      'synthesizes %s cleanly, connects nodes to destination, and schedules envelopes',
      async (preset) => {
        const { AudioContextMock, instances } = createMockAudioContextFactory({
          initialState: 'running',
          currentTime: 1,
        });
        stubBrowserAudioWindow({ AudioContext: AudioContextMock }, AudioContextMock);

        const engine = new SoundEngine();
        const result = await engine.play(preset);

        expect(result).toEqual({ played: true });
        expect(instances).toHaveLength(1);

        const ctx = instances[0];
        const expectedCount = expectedToneCounts[preset];
        expect(ctx.createOscillator).toHaveBeenCalledTimes(expectedCount);
        expect(ctx.createGain).toHaveBeenCalledTimes(expectedCount);
        expect(ctx.oscillators).toHaveLength(expectedCount);
        expect(ctx.gains).toHaveLength(expectedCount);

        for (let i = 0; i < expectedCount; i += 1) {
          const osc = ctx.oscillators[i];
          const gain = ctx.gains[i];

          expect(osc.connect).toHaveBeenCalledWith(gain);
          expect(gain.connect).toHaveBeenCalledWith(ctx.destination);
          expect(osc.frequency.setValueAtTime).toHaveBeenCalledTimes(1);
          expect(gain.gain.setValueAtTime).toHaveBeenCalledTimes(1);
          expect(gain.gain.exponentialRampToValueAtTime).toHaveBeenCalledTimes(2);
          expect(osc.start).toHaveBeenCalledTimes(1);
          expect(osc.stop).toHaveBeenCalledTimes(1);

          const startArg = osc.start.mock.calls[0][0] as number;
          const stopArg = osc.stop.mock.calls[0][0] as number;
          expect(startArg).toBeGreaterThanOrEqual(1);
          expect(stopArg).toBeGreaterThan(startArg);

          expect(typeof osc.onended).toBe('function');
          osc.onended?.();
          expect(osc.disconnect).toHaveBeenCalledTimes(1);
          expect(gain.disconnect).toHaveBeenCalledTimes(1);
        }

        if (preset === 'pop-playful') {
          for (const osc of ctx.oscillators) {
            expect(osc.frequency.exponentialRampToValueAtTime).toHaveBeenCalledTimes(1);
          }
        } else {
          for (const osc of ctx.oscillators) {
            expect(osc.frequency.exponentialRampToValueAtTime).not.toHaveBeenCalled();
          }
        }
      },
    );

    it('swallows node disconnect errors inside osc.onended cleanup', async () => {
      const { AudioContextMock, instances } = createMockAudioContextFactory();
      stubBrowserAudioWindow({ AudioContext: AudioContextMock }, AudioContextMock);

      const engine = new SoundEngine();
      await engine.play('ping-crisp');

      const osc = instances[0].oscillators[0];
      osc.disconnect.mockImplementation(() => {
        throw new Error('Already disconnected');
      });

      expect(() => osc.onended?.()).not.toThrow();
    });
  });

  describe('lazy creation & reuse', () => {
    it('creates AudioContext lazily on first play and reuses it across subsequent calls', async () => {
      const { AudioContextMock, instances } = createMockAudioContextFactory();
      stubBrowserAudioWindow({ AudioContext: AudioContextMock }, AudioContextMock);

      const engine = new SoundEngine();
      expect(AudioContextMock).not.toHaveBeenCalled();

      const first = await engine.play('chime-subtle');
      const second = await engine.play('ping-crisp');

      expect(first).toEqual({ played: true });
      expect(second).toEqual({ played: true });
      expect(AudioContextMock).toHaveBeenCalledTimes(1);
      expect(instances).toHaveLength(1);
    });

    it('creates a new AudioContext if the cached context transitioned to closed', async () => {
      const { AudioContextMock, instances } = createMockAudioContextFactory();
      stubBrowserAudioWindow({ AudioContext: AudioContextMock }, AudioContextMock);

      const engine = new SoundEngine();
      await engine.play('bell-soft');
      instances[0].state = 'closed';

      const second = await engine.play('bell-soft');
      expect(second).toEqual({ played: true });
      expect(AudioContextMock).toHaveBeenCalledTimes(2);
      expect(instances).toHaveLength(2);
    });
  });

  describe('suspended AudioContext resume', () => {
    it('calls resume() when suspended and plays if state transitions to running', async () => {
      const { AudioContextMock, instances } = createMockAudioContextFactory({
        initialState: 'suspended',
        resumeBehavior: 'resolve-running',
      });
      stubBrowserAudioWindow({ AudioContext: AudioContextMock }, AudioContextMock);

      const engine = new SoundEngine();
      const result = await engine.play('pop-playful');

      expect(instances[0].resume).toHaveBeenCalledTimes(1);
      expect(result).toEqual({ played: true });
      expect(instances[0].createOscillator).toHaveBeenCalled();
    });

    it('returns blocked: true when resume() leaves state suspended', async () => {
      const { AudioContextMock, instances } = createMockAudioContextFactory({
        initialState: 'suspended',
        resumeBehavior: 'stay-suspended',
      });
      stubBrowserAudioWindow({ AudioContext: AudioContextMock }, AudioContextMock);

      const engine = new SoundEngine();
      const result = await engine.play('chime-subtle');

      expect(instances[0].resume).toHaveBeenCalledTimes(1);
      expect(result).toEqual({ played: false, blocked: true });
      expect(instances[0].createOscillator).not.toHaveBeenCalled();
    });

    it('returns blocked: true when resume() rejects', async () => {
      const { AudioContextMock, instances } = createMockAudioContextFactory({
        initialState: 'suspended',
        resumeBehavior: 'reject',
      });
      stubBrowserAudioWindow({ AudioContext: AudioContextMock }, AudioContextMock);

      const engine = new SoundEngine();
      const result = await engine.play('chime-subtle');

      expect(instances[0].resume).toHaveBeenCalledTimes(1);
      expect(result).toEqual({ played: false, blocked: true });
      expect(instances[0].createOscillator).not.toHaveBeenCalled();
    });
  });

  describe('webkitAudioContext fallback', () => {
    it('uses window.webkitAudioContext when AudioContext is undefined', async () => {
      const { AudioContextMock, instances } = createMockAudioContextFactory();
      stubBrowserAudioWindow(
        { webkitAudioContext: AudioContextMock },
        undefined,
      );

      const engine = new SoundEngine();
      const result = await engine.play('bell-soft');

      expect(result).toEqual({ played: true });
      expect(AudioContextMock).toHaveBeenCalledTimes(1);
      expect(instances).toHaveLength(1);
    });
  });

  describe('unlock() behavior', () => {
    it('returns true immediately when AudioContext is already running', async () => {
      const { AudioContextMock, instances } = createMockAudioContextFactory({
        initialState: 'running',
      });
      stubBrowserAudioWindow({ AudioContext: AudioContextMock }, AudioContextMock);

      const engine = new SoundEngine();
      const unlocked = await engine.unlock();

      expect(unlocked).toBe(true);
      expect(instances[0].resume).not.toHaveBeenCalled();
    });

    it('resumes suspended AudioContext and returns true when it transitions to running', async () => {
      const { AudioContextMock, instances } = createMockAudioContextFactory({
        initialState: 'suspended',
        resumeBehavior: 'resolve-running',
      });
      stubBrowserAudioWindow({ AudioContext: AudioContextMock }, AudioContextMock);

      const engine = new SoundEngine();
      const unlocked = await engine.unlock();

      expect(unlocked).toBe(true);
      expect(instances[0].resume).toHaveBeenCalledTimes(1);
    });

    it('returns false when resume() stays suspended or rejects', async () => {
      const suspended = createMockAudioContextFactory({
        initialState: 'suspended',
        resumeBehavior: 'stay-suspended',
      });
      stubBrowserAudioWindow(
        { AudioContext: suspended.AudioContextMock },
        suspended.AudioContextMock,
      );

      const blockedEngine = new SoundEngine();
      expect(await blockedEngine.unlock()).toBe(false);

      const rejecting = createMockAudioContextFactory({
        initialState: 'suspended',
        resumeBehavior: 'reject',
      });
      stubBrowserAudioWindow(
        { AudioContext: rejecting.AudioContextMock },
        rejecting.AudioContextMock,
      );

      const failingEngine = new SoundEngine();
      expect(await failingEngine.unlock()).toBe(false);
    });
  });

  describe('dispose() behavior', () => {
    it('closes cached AudioContext and forces creation of a fresh context on next play()', async () => {
      const { AudioContextMock, instances } = createMockAudioContextFactory();
      stubBrowserAudioWindow({ AudioContext: AudioContextMock }, AudioContextMock);

      const engine = new SoundEngine();
      await engine.play('chime-subtle');
      expect(instances).toHaveLength(1);

      engine.dispose();
      expect(instances[0].close).toHaveBeenCalledTimes(1);

      await engine.play('ping-crisp');
      expect(AudioContextMock).toHaveBeenCalledTimes(2);
      expect(instances).toHaveLength(2);
    });

    it('is a no-op when no context exists or when context is already closed', async () => {
      const { AudioContextMock, instances } = createMockAudioContextFactory();
      stubBrowserAudioWindow({ AudioContext: AudioContextMock }, AudioContextMock);

      const engine = new SoundEngine();
      expect(() => engine.dispose()).not.toThrow();

      await engine.play('bell-soft');
      instances[0].state = 'closed';
      expect(() => engine.dispose()).not.toThrow();
      expect(instances[0].close).not.toHaveBeenCalled();
    });

    it('swallows async rejection from ctx.close()', async () => {
      const { AudioContextMock, instances } = createMockAudioContextFactory({
        closeBehavior: 'reject',
      });
      stubBrowserAudioWindow({ AudioContext: AudioContextMock }, AudioContextMock);

      const engine = new SoundEngine();
      await engine.play('pop-playful');

      expect(() => engine.dispose()).not.toThrow();
      expect(instances[0].close).toHaveBeenCalledTimes(1);
    });
  });

  describe('runtime error safety', () => {
    it('catches Error thrown by createOscillator() and returns error message', async () => {
      const { AudioContextMock } = createMockAudioContextFactory({
        throwOnCreateOscillator: new Error('Oscillator node creation failed'),
      });
      stubBrowserAudioWindow({ AudioContext: AudioContextMock }, AudioContextMock);

      const engine = new SoundEngine();
      const result = await engine.play('chime-subtle');

      expect(result).toEqual({
        played: false,
        error: 'Oscillator node creation failed',
      });
    });

    it('catches non-Error thrown by createOscillator() and returns fallback error message', async () => {
      const { AudioContextMock } = createMockAudioContextFactory({
        throwOnCreateOscillator: 'unexpected failure',
      });
      stubBrowserAudioWindow({ AudioContext: AudioContextMock }, AudioContextMock);

      const engine = new SoundEngine();
      const result = await engine.play('ping-crisp');

      expect(result).toEqual({
        played: false,
        error: 'Web Audio playback failed',
      });
    });
  });

  describe('singleton and playSoundPreset helper', () => {
    it('delegates playSoundPreset() to the shared soundEngine singleton', async () => {
      const { AudioContextMock, instances } = createMockAudioContextFactory();
      stubBrowserAudioWindow({ AudioContext: AudioContextMock }, AudioContextMock);

      const result = await playSoundPreset('chime-subtle');

      expect(result).toEqual({ played: true });
      expect(instances).toHaveLength(1);
      expect(instances[0].createOscillator).toHaveBeenCalledTimes(4);
    });

    it('forwards volumePct from playSoundPreset() to the shared soundEngine singleton', async () => {
      const { AudioContextMock, instances } = createMockAudioContextFactory();
      stubBrowserAudioWindow({ AudioContext: AudioContextMock }, AudioContextMock);

      const result = await playSoundPreset('ping-crisp', 200);

      expect(result).toEqual({ played: true });
      expect(instances).toHaveLength(1);
      expect(instances[0].compressors).toHaveLength(1);
      expect(instances[0].gains[0].gain.exponentialRampToValueAtTime).toHaveBeenNthCalledWith(
        1,
        expect.closeTo(0.3, 6),
        expect.any(Number),
      );
    });
  });

  describe('volume scaling and 300% boost limiter', () => {
    it('exports expected volume bounds and normalizes valid, out-of-range, and non-finite values', () => {
      expect(MIN_SOUND_VOLUME_PCT).toBe(0);
      expect(DEFAULT_SOUND_VOLUME_PCT).toBe(100);
      expect(MAX_SOUND_VOLUME_PCT).toBe(300);

      expect(normalizeVolumePct()).toBe(100);
      expect(normalizeVolumePct(0)).toBe(0);
      expect(normalizeVolumePct(100)).toBe(100);
      expect(normalizeVolumePct(250)).toBe(250);
      expect(normalizeVolumePct(300)).toBe(300);
      expect(normalizeVolumePct(-20)).toBe(0);
      expect(normalizeVolumePct(500)).toBe(300);
      expect(normalizeVolumePct(Number.NaN)).toBe(100);
      expect(normalizeVolumePct(Number.POSITIVE_INFINITY)).toBe(100);
      expect(normalizeVolumePct(Number.NEGATIVE_INFINITY)).toBe(100);
    });

    it('mutes cleanly at 0% without creating an AudioContext or audio nodes', async () => {
      const { AudioContextMock, instances } = createMockAudioContextFactory();
      stubBrowserAudioWindow({ AudioContext: AudioContextMock }, AudioContextMock);

      const engine = new SoundEngine();
      const result = await engine.play('chime-subtle', 0);

      expect(result).toEqual({ played: true });
      expect(AudioContextMock).not.toHaveBeenCalled();
      expect(instances).toHaveLength(0);
    });

    it('clamps negative volume (-20) to 0% mute without creating nodes', async () => {
      const { AudioContextMock, instances } = createMockAudioContextFactory();
      stubBrowserAudioWindow({ AudioContext: AudioContextMock }, AudioContextMock);

      const engine = new SoundEngine();
      const result = await engine.play('ping-crisp', -20);

      expect(result).toEqual({ played: true });
      expect(AudioContextMock).not.toHaveBeenCalled();
      expect(instances).toHaveLength(0);
    });

    it('scales peakGain linearly at 50% and connects directly to destination without a compressor', async () => {
      const { AudioContextMock, instances } = createMockAudioContextFactory();
      stubBrowserAudioWindow({ AudioContext: AudioContextMock }, AudioContextMock);

      const engine = new SoundEngine();
      const result = await engine.play('ping-crisp', 50);

      expect(result).toEqual({ played: true });
      const ctx = instances[0];
      expect(ctx.createDynamicsCompressor).not.toHaveBeenCalled();
      expect(ctx.compressors).toHaveLength(0);

      expect(ctx.gains[0].gain.exponentialRampToValueAtTime).toHaveBeenNthCalledWith(
        1,
        expect.closeTo(0.15 * 0.5, 6),
        expect.any(Number),
      );
      expect(ctx.gains[1].gain.exponentialRampToValueAtTime).toHaveBeenNthCalledWith(
        1,
        expect.closeTo(0.03 * 0.5, 6),
        expect.any(Number),
      );
      for (const gain of ctx.gains) {
        expect(gain.connect).toHaveBeenCalledWith(ctx.destination);
      }
    });

    it('keeps 100% unity gain and connects directly to destination without a compressor', async () => {
      const { AudioContextMock, instances } = createMockAudioContextFactory();
      stubBrowserAudioWindow({ AudioContext: AudioContextMock }, AudioContextMock);

      const engine = new SoundEngine();
      const result = await engine.play('ping-crisp', 100);

      expect(result).toEqual({ played: true });
      const ctx = instances[0];
      expect(ctx.createDynamicsCompressor).not.toHaveBeenCalled();
      expect(ctx.gains[0].gain.exponentialRampToValueAtTime).toHaveBeenNthCalledWith(
        1,
        expect.closeTo(0.15, 6),
        expect.any(Number),
      );
      expect(ctx.gains[1].gain.exponentialRampToValueAtTime).toHaveBeenNthCalledWith(
        1,
        expect.closeTo(0.03, 6),
        expect.any(Number),
      );
      for (const gain of ctx.gains) {
        expect(gain.connect).toHaveBeenCalledWith(ctx.destination);
      }
    });

    it.each([200, 300])(
      'scales peakGain linearly at %i%%, inserts a soft DynamicsCompressorNode limiter, and disconnects it after all tones end',
      async (volumePct) => {
        const { AudioContextMock, instances } = createMockAudioContextFactory({
          currentTime: 2.5,
        });
        stubBrowserAudioWindow({ AudioContext: AudioContextMock }, AudioContextMock);

        const engine = new SoundEngine();
        const result = await engine.play('chime-subtle', volumePct);

        expect(result).toEqual({ played: true });
        const ctx = instances[0];
        const expectedScale = volumePct / 100;

        expect(ctx.createDynamicsCompressor).toHaveBeenCalledTimes(1);
        expect(ctx.compressors).toHaveLength(1);
        const limiter = ctx.compressors[0];

        expect(limiter.threshold.setValueAtTime).toHaveBeenCalledWith(-6, 2.5);
        expect(limiter.knee.setValueAtTime).toHaveBeenCalledWith(12, 2.5);
        expect(limiter.ratio.setValueAtTime).toHaveBeenCalledWith(8, 2.5);
        expect(limiter.attack.setValueAtTime).toHaveBeenCalledWith(0.003, 2.5);
        expect(limiter.release.setValueAtTime).toHaveBeenCalledWith(0.12, 2.5);
        expect(limiter.connect).toHaveBeenCalledWith(ctx.destination);

        const expectedPeakGains = [
          0.12 * expectedScale,
          0.035 * expectedScale,
          0.14 * expectedScale,
          0.035 * expectedScale,
        ];
        expect(ctx.gains).toHaveLength(4);
        ctx.gains.forEach((gain, index) => {
          expect(gain.connect).toHaveBeenCalledWith(limiter);
          expect(gain.gain.exponentialRampToValueAtTime).toHaveBeenNthCalledWith(
            1,
            expect.closeTo(expectedPeakGains[index], 6),
            expect.any(Number),
          );
        });

        // Limiter stays connected until every scheduled tone finishes.
        ctx.oscillators[0].onended?.();
        ctx.oscillators[1].onended?.();
        ctx.oscillators[2].onended?.();
        expect(limiter.disconnect).not.toHaveBeenCalled();

        ctx.oscillators[3].onended?.();
        expect(limiter.disconnect).toHaveBeenCalledTimes(1);
      },
    );

    it('falls back to direct AudioParam.value assignment when setValueAtTime is absent on limiter params', async () => {
      const { AudioContextMock, instances } = createMockAudioContextFactory({
        compressorParamsWithoutSetValueAtTime: true,
      });
      stubBrowserAudioWindow({ AudioContext: AudioContextMock }, AudioContextMock);

      const engine = new SoundEngine();
      const result = await engine.play('bell-soft', 250);

      expect(result).toEqual({ played: true });
      const limiter = instances[0].compressors[0];
      expect(limiter.threshold.value).toBe(-6);
      expect(limiter.knee.value).toBe(12);
      expect(limiter.ratio.value).toBe(8);
      expect(limiter.attack.value).toBe(0.003);
      expect(limiter.release.value).toBe(0.12);
    });

    it('gracefully falls back to ctx.destination when createDynamicsCompressor is unavailable above 100%', async () => {
      const { AudioContextMock, instances } = createMockAudioContextFactory({
        supportsDynamicsCompressor: false,
      });
      stubBrowserAudioWindow({ AudioContext: AudioContextMock }, AudioContextMock);

      const engine = new SoundEngine();
      const result = await engine.play('ping-crisp', 300);

      expect(result).toEqual({ played: true });
      const ctx = instances[0];
      expect(ctx.compressors).toHaveLength(0);
      expect(ctx.gains[0].gain.exponentialRampToValueAtTime).toHaveBeenNthCalledWith(
        1,
        expect.closeTo(0.15 * 3, 6),
        expect.any(Number),
      );
      for (const gain of ctx.gains) {
        expect(gain.connect).toHaveBeenCalledWith(ctx.destination);
      }

      expect(() => {
        for (const osc of ctx.oscillators) {
          osc.onended?.();
        }
      }).not.toThrow();
    });

    it('clamps values above 300 (500 -> 300%) and falls back non-finite values (NaN, Infinity) to 100%', async () => {
      const { AudioContextMock, instances } = createMockAudioContextFactory();
      stubBrowserAudioWindow({ AudioContext: AudioContextMock }, AudioContextMock);

      const engine = new SoundEngine();

      await engine.play('ping-crisp', 500);
      const ctx = instances[0];
      expect(ctx.createDynamicsCompressor).toHaveBeenCalledTimes(1);
      expect(ctx.gains[0].gain.exponentialRampToValueAtTime).toHaveBeenNthCalledWith(
        1,
        expect.closeTo(0.15 * 3, 6),
        expect.any(Number),
      );

      await engine.play('ping-crisp', Number.NaN);
      expect(ctx.createDynamicsCompressor).toHaveBeenCalledTimes(1);
      expect(ctx.gains[2].gain.exponentialRampToValueAtTime).toHaveBeenNthCalledWith(
        1,
        expect.closeTo(0.15, 6),
        expect.any(Number),
      );
      expect(ctx.gains[2].connect).toHaveBeenCalledWith(ctx.destination);

      await engine.play('ping-crisp', Number.POSITIVE_INFINITY);
      expect(ctx.createDynamicsCompressor).toHaveBeenCalledTimes(1);
      expect(ctx.gains[4].gain.exponentialRampToValueAtTime).toHaveBeenNthCalledWith(
        1,
        expect.closeTo(0.15, 6),
        expect.any(Number),
      );
      expect(ctx.gains[4].connect).toHaveBeenCalledWith(ctx.destination);
    });

    it.each(SOUND_PRESETS)(
      'at 300%% boost for %s creates 1 limiter, routes all gains through it, scales peakGain 3x vs 100%%, and disconnects only on final tone end',
      async (preset) => {
        const baselineFactory = createMockAudioContextFactory({
          currentTime: 1,
        });
        stubBrowserAudioWindow(
          { AudioContext: baselineFactory.AudioContextMock },
          baselineFactory.AudioContextMock,
        );

        const baselineEngine = new SoundEngine();
        const baselineResult = await baselineEngine.play(preset, 100);
        expect(baselineResult).toEqual({ played: true });

        const baselineCtx = baselineFactory.instances[0];
        const baselinePeakGains = baselineCtx.gains.map(
          (gain) =>
            gain.gain.exponentialRampToValueAtTime.mock.calls[0][0] as number,
        );

        const boostedFactory = createMockAudioContextFactory({
          currentTime: 2,
        });
        stubBrowserAudioWindow(
          { AudioContext: boostedFactory.AudioContextMock },
          boostedFactory.AudioContextMock,
        );

        const boostedEngine = new SoundEngine();
        const boostedResult = await boostedEngine.play(preset, 300);

        expect(boostedResult).toEqual({ played: true });
        const ctx = boostedFactory.instances[0];

        expect(ctx.createDynamicsCompressor).toHaveBeenCalledTimes(1);
        expect(ctx.compressors).toHaveLength(1);
        const limiter = ctx.compressors[0];
        expect(limiter.connect).toHaveBeenCalledWith(ctx.destination);

        expect(ctx.gains).toHaveLength(baselinePeakGains.length);
        ctx.gains.forEach((gain, index) => {
          expect(gain.connect).toHaveBeenCalledWith(limiter);
          expect(gain.connect).not.toHaveBeenCalledWith(ctx.destination);
          expect(gain.gain.exponentialRampToValueAtTime).toHaveBeenNthCalledWith(
            1,
            expect.closeTo(baselinePeakGains[index] * 3, 6),
            expect.any(Number),
          );
        });

        expect(ctx.oscillators).toHaveLength(baselinePeakGains.length);
        for (let i = 0; i < ctx.oscillators.length - 1; i += 1) {
          ctx.oscillators[i].onended?.();
          expect(limiter.disconnect).not.toHaveBeenCalled();
        }

        ctx.oscillators[ctx.oscillators.length - 1].onended?.();
        expect(limiter.disconnect).toHaveBeenCalledTimes(1);
      },
    );

    it('returns { played: true } at 0% mute without blocked or error when window is undefined', async () => {
      vi.stubGlobal('window', undefined);
      vi.stubGlobal('AudioContext', undefined);

      const engine = new SoundEngine();
      const result = await engine.play('chime-subtle', 0);

      expect(result).toEqual({ played: true });
      expect(result.blocked).toBeUndefined();
      expect(result.error).toBeUndefined();
    });

    it('returns { played: true } at 0% mute without blocked or error when AudioContext is suspended and resume() rejects', async () => {
      const { AudioContextMock, instances } = createMockAudioContextFactory({
        initialState: 'suspended',
        resumeBehavior: 'reject',
      });
      stubBrowserAudioWindow({ AudioContext: AudioContextMock }, AudioContextMock);

      const engine = new SoundEngine();
      const freshResult = await engine.play('chime-subtle', 0);

      expect(freshResult).toEqual({ played: true });
      expect(freshResult.blocked).toBeUndefined();
      expect(freshResult.error).toBeUndefined();
      expect(AudioContextMock).not.toHaveBeenCalled();
      expect(instances).toHaveLength(0);

      // Even if a suspended AudioContext was previously initialized, 0% mute does not call resume().
      expect(await engine.unlock()).toBe(false);
      expect(instances).toHaveLength(1);
      expect(instances[0].resume).toHaveBeenCalledTimes(1);

      const cachedResult = await engine.play('chime-subtle', 0);
      expect(cachedResult).toEqual({ played: true });
      expect(cachedResult.blocked).toBeUndefined();
      expect(cachedResult.error).toBeUndefined();
      expect(instances[0].resume).toHaveBeenCalledTimes(1);
    });
  });
});
