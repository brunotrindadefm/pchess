export type SoundName =
  | 'move'
  | 'capture'
  | 'check'
  | 'correct'
  | 'wrong'
  | 'rushTick'
  | 'finish';

interface ToneStep {
  frequency: number;
  endFrequency?: number;
  durationSec: number;
  gain: number;
  type: OscillatorType;
  delaySec?: number;
}

const SOUND_RECIPES: Record<SoundName, readonly ToneStep[]> = {
  move: [
    { frequency: 240, endFrequency: 140, durationSec: 0.045, gain: 0.14, type: 'triangle' },
  ],
  capture: [
    { frequency: 190, endFrequency: 85, durationSec: 0.065, gain: 0.2, type: 'square' },
    { frequency: 420, endFrequency: 180, durationSec: 0.035, gain: 0.08, type: 'triangle', delaySec: 0.01 },
  ],
  check: [
    { frequency: 520, endFrequency: 660, durationSec: 0.055, gain: 0.13, type: 'sine' },
    { frequency: 740, endFrequency: 740, durationSec: 0.055, gain: 0.1, type: 'triangle', delaySec: 0.04 },
  ],
  correct: [
    { frequency: 523.25, durationSec: 0.06, gain: 0.12, type: 'sine' },
    { frequency: 659.25, durationSec: 0.08, gain: 0.14, type: 'sine', delaySec: 0.05 },
  ],
  wrong: [
    { frequency: 195, endFrequency: 145, durationSec: 0.08, gain: 0.16, type: 'sawtooth' },
  ],
  rushTick: [
    { frequency: 880, durationSec: 0.028, gain: 0.07, type: 'sine' },
  ],
  finish: [
    { frequency: 440, durationSec: 0.065, gain: 0.11, type: 'sine' },
    { frequency: 554.37, durationSec: 0.065, gain: 0.11, type: 'sine', delaySec: 0.055 },
    { frequency: 659.25, durationSec: 0.085, gain: 0.13, type: 'triangle', delaySec: 0.11 },
  ],
};

function getAudioContextConstructor(): (new () => AudioContext) | null {
  if (typeof window === 'undefined') {
    return null;
  }
  const win = window as unknown as {
    AudioContext?: new () => AudioContext;
    webkitAudioContext?: new () => AudioContext;
  };
  return win.AudioContext ?? win.webkitAudioContext ?? null;
}

class SoundManager {
  private ctx: AudioContext | null = null;
  private enabled = true;
  private unlockListenersBound = false;
  private unlocked = false;

  /**
   * Registers first-touch unlock listeners (iOS WebKit & Chrome Android requirement).
   * Safe no-op in SSR/jsdom environments without AudioContext.
   */
  init(): void {
    if (this.unlockListenersBound || typeof window === 'undefined') {
      return;
    }
    if (!getAudioContextConstructor()) {
      return;
    }
    this.unlockListenersBound = true;

    const handleFirstGesture = () => {
      this.unlock();
      window.removeEventListener('pointerdown', handleFirstGesture, true);
      window.removeEventListener('keydown', handleFirstGesture, true);
    };

    window.addEventListener('pointerdown', handleFirstGesture, {
      once: true,
      capture: true,
    });
    window.addEventListener('keydown', handleFirstGesture, {
      once: true,
      capture: true,
    });
  }

  /**
   * Resumes AudioContext and plays a 1-sample silent buffer for iOS WebKit unlock.
   */
  unlock(): void {
    const AudioCtx = getAudioContextConstructor();
    if (!AudioCtx) {
      return;
    }
    try {
      if (!this.ctx) {
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => {});
      }
      if (!this.unlocked) {
        const buffer = this.ctx.createBuffer(1, 1, this.ctx.sampleRate || 22050);
        const source = this.ctx.createBufferSource();
        source.buffer = buffer;
        source.connect(this.ctx.destination);
        source.start(0);
        this.unlocked = true;
      }
    } catch {
      // Gracefully ignore audio initialization failures in headless/restricted browsers.
    }
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
  }

  play(name: SoundName, enabledOverride?: boolean): void {
    const shouldPlay = enabledOverride ?? this.enabled;
    if (!shouldPlay) {
      return;
    }

    const AudioCtx = getAudioContextConstructor();
    if (!AudioCtx) {
      return;
    }

    try {
      if (!this.ctx) {
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => {});
      }

      const now = this.ctx.currentTime;
      const steps = SOUND_RECIPES[name];

      for (const step of steps) {
        const startTime = now + (step.delaySec ?? 0);
        const stopTime = startTime + step.durationSec;

        const oscillator = this.ctx.createOscillator();
        const gainNode = this.ctx.createGain();

        oscillator.type = step.type;
        oscillator.frequency.setValueAtTime(step.frequency, startTime);
        if (step.endFrequency !== undefined && step.endFrequency !== step.frequency) {
          oscillator.frequency.exponentialRampToValueAtTime(
            Math.max(20, step.endFrequency),
            stopTime,
          );
        }

        gainNode.gain.setValueAtTime(0.0001, startTime);
        gainNode.gain.linearRampToValueAtTime(step.gain, startTime + 0.006);
        gainNode.gain.exponentialRampToValueAtTime(0.0001, stopTime);

        oscillator.connect(gainNode);
        gainNode.connect(this.ctx.destination);

        oscillator.start(startTime);
        oscillator.stop(stopTime + 0.005);
      }
    } catch {
      // Never allow audio failures to interrupt gameplay.
    }
  }
}

export const soundManager = new SoundManager();

// Bind first-touch unlock safely when running in a browser with AudioContext.
soundManager.init();

export function unlockAudio(): void {
  soundManager.unlock();
}

export function playSound(name: SoundName, enabled?: boolean): void {
  soundManager.play(name, enabled);
}
