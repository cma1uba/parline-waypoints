export type GameSound =
  'slide' | 'wall' | 'edge' | 'goal' | 'complete' | 'teleport' | 'toggle';

let audioContext: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioContextConstructor =
    window.AudioContext ??
    (window as Window & { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!AudioContextConstructor) return null;
  audioContext ??= new AudioContextConstructor();
  return audioContext;
}

function tone(
  context: AudioContext,
  frequency: number,
  endFrequency: number,
  startAt: number,
  duration: number,
  volume: number,
  type: OscillatorType
): void {
  const oscillator = context.createOscillator();
  const gain = context.createGain();
  oscillator.type = type;
  oscillator.frequency.setValueAtTime(frequency, startAt);
  oscillator.frequency.exponentialRampToValueAtTime(
    Math.max(1, endFrequency),
    startAt + duration
  );
  gain.gain.setValueAtTime(0.0001, startAt);
  gain.gain.exponentialRampToValueAtTime(volume, startAt + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, startAt + duration);
  oscillator.connect(gain);
  gain.connect(context.destination);
  oscillator.start(startAt);
  oscillator.stop(startAt + duration + 0.02);
}

export function playGameSound(effect: GameSound, enabled: boolean): void {
  if (!enabled) return;
  try {
    const context = getAudioContext();
    if (!context) return;
    const play = () => {
      const now = context.currentTime;
      switch (effect) {
        case 'slide':
          tone(context, 260, 145, now, 0.14, 0.035, 'triangle');
          break;
        case 'wall':
          tone(context, 150, 72, now, 0.12, 0.08, 'triangle');
          break;
        case 'edge':
          tone(context, 240, 68, now, 0.28, 0.09, 'sawtooth');
          break;
        case 'goal':
          tone(context, 440, 660, now, 0.16, 0.07, 'sine');
          break;
        case 'complete':
          tone(context, 523.25, 523.25, now, 0.18, 0.065, 'sine');
          tone(context, 659.25, 659.25, now + 0.1, 0.2, 0.065, 'sine');
          tone(context, 783.99, 783.99, now + 0.2, 0.32, 0.07, 'sine');
          break;
        case 'teleport':
          tone(context, 720, 260, now, 0.22, 0.07, 'sine');
          tone(context, 420, 920, now + 0.08, 0.2, 0.045, 'triangle');
          break;
        case 'toggle':
          tone(context, 660, 880, now, 0.11, 0.045, 'sine');
          break;
      }
    };

    if (context.state === 'running') {
      play();
    } else {
      void context
        .resume()
        .then(play)
        .catch((error: unknown) => {
          console.warn('Could not resume game audio:', error);
        });
    }
  } catch (error) {
    console.warn('Could not play game audio:', error);
  }
}
