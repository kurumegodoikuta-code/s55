import {SoundSettings, VoiceGender} from '../types/survey';

let sharedAudioCtx: AudioContext | null = null;
let pendingSpeechTimer: number | null = null;

function getAudioCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx =
    window.AudioContext ||
    (window as unknown as {webkitAudioContext?: typeof AudioContext}).webkitAudioContext;
  if (!Ctx) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new Ctx();
  }
  if (sharedAudioCtx.state === 'suspended') {
    sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

if (typeof window !== 'undefined') {
  const unlockAudioAndSpeech = () => {
    try {
      const ctx = getAudioCtx();
      if (ctx && ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
      if ('speechSynthesis' in window) {
        window.speechSynthesis.getVoices();
        window.speechSynthesis.resume?.();
      }
    } catch {
      // ignore
    }
  };
  window.addEventListener('pointerdown', unlockAudioAndSpeech, {passive: true, once: true});
  window.addEventListener('touchstart', unlockAudioAndSpeech, {passive: true, once: true});
  window.addEventListener('keydown', unlockAudioAndSpeech, {passive: true, once: true});
}

function playTone(freq: number, durationSec: number, gainPeak = 0.08, delaySec = 0) {
  try {
    const ctx = getAudioCtx();
    if (!ctx) return;
    const now = ctx.currentTime + delaySec;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(gainPeak, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.001, now + durationSec);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + durationSec + 0.01);
  } catch {
    // ignore audio restrictions
  }
}

export function playUiBeep(sound?: SoundSettings) {
  if (sound && sound.uiTap === 'none') return;
  playTone(1320, 0.055, 0.045);
}

export function playMeasuringBeep(sound?: SoundSettings) {
  if (sound && sound.measuringTone === 'none') return;
  playTone(1760, 0.045, 0.055);
}

export function playSuccessBeep(sound?: SoundSettings) {
  if (sound && sound.measureSuccess === 'none') return;
  playTone(987.77, 0.09, 0.075, 0);
  playTone(1318.51, 0.14, 0.08, 0.1);
}

export function playErrorBeep(sound?: SoundSettings) {
  if (sound && sound.errorAlert === 'none') return;
  playTone(340, 0.14, 0.09, 0);
  playTone(280, 0.18, 0.09, 0.16);
}

export function playOriginBeep(sound?: SoundSettings) {
  if (sound && sound.originComplete === 'none') return;
  playTone(880, 0.08, 0.07, 0);
  playTone(1108.73, 0.08, 0.07, 0.09);
  playTone(1318.51, 0.16, 0.08, 0.18);
}

if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
  try {
    window.speechSynthesis.getVoices();
    window.speechSynthesis.addEventListener?.('voiceschanged', () => {
      window.speechSynthesis.getVoices();
    });
  } catch {
    // ignore
  }
}

export function speakJa(text: string, gender: VoiceGender = 'female') {
  if (typeof window === 'undefined' || !text.trim()) return;

  // Prefer Android native TextToSpeech when running inside Android APK WebView
  const androidBridge = (
    window as unknown as {
      AndroidS5Bridge?: {speakJa?: (text: string, gender: string) => void};
    }
  ).AndroidS5Bridge;
  if (androidBridge?.speakJa) {
    try {
      androidBridge.speakJa(text, gender);
      return;
    } catch {
      // fall through to Web Speech API
    }
  }

  if (!('speechSynthesis' in window)) return;
  try {
    const synth = window.speechSynthesis;
    const runSpeak = () => {
      const utt = new SpeechSynthesisUtterance(text);
      utt.lang = 'ja-JP';
      const voices = synth.getVoices();
      const jaVoices = voices.filter((v) => v.lang.toLowerCase().startsWith('ja'));
      if (jaVoices.length > 0) {
        if (gender === 'male') {
          const male =
            jaVoices.find((v) => /otoya|ichiro|keita|male|man/i.test(v.name)) ||
            jaVoices[jaVoices.length - 1];
          utt.voice = male;
        } else {
          const female =
            jaVoices.find((v) => /kyoko|nanami|haruka|sayaka|female|woman/i.test(v.name)) ||
            jaVoices[0];
          utt.voice = female;
        }
      }
      utt.pitch = gender === 'male' ? 0.85 : 1.08;
      utt.rate = 1.05;
      synth.resume?.();
      synth.speak(utt);
    };

    if (pendingSpeechTimer !== null) {
      window.clearTimeout(pendingSpeechTimer);
      pendingSpeechTimer = null;
    }

    if (synth.speaking || synth.pending) {
      synth.cancel();
      pendingSpeechTimer = window.setTimeout(() => {
        pendingSpeechTimer = null;
        runSpeak();
      }, 40);
    } else {
      runSpeak();
    }
  } catch {
    // ignore speech errors
  }
}

export function triggerObserveFeedback(sound: SoundSettings, pointName: string) {
  if (sound.measureSuccess === 'beep') {
    playSuccessBeep(sound);
  }
  if (sound.observeRecordGuide === 'voice') {
    speakJa(`${pointName}、記録しました`, sound.voiceGender);
  } else if (sound.observeRecordGuide === 'beep') {
    playTone(1567.98, 0.12, 0.06, 0.22);
  }
}

export function triggerStakeGuideFeedback(sound: SoundSettings, phrase: string) {
  if (sound.stakeDistanceGuide === 'beep') {
    playTone(1174.66, 0.1, 0.065);
  } else if (sound.stakeDistanceGuide === 'voice') {
    speakJa(phrase, sound.voiceGender);
  }
}

export function triggerOriginTieFeedback(sound: SoundSettings, phrase: string) {
  if (sound.originComplete === 'beep') {
    playOriginBeep(sound);
  }
  if (sound.originTieGuide === 'voice') {
    speakJa(phrase, sound.voiceGender);
  } else if (sound.originTieGuide === 'beep') {
    playTone(1480, 0.12, 0.07, 0.25);
  }
}

export function triggerConnectionFeedback(
  sound: SoundSettings,
  kind: 'connected' | 'verified' | 'disconnected' | 'error' | 'info',
  phrase: string
) {
  const mode = sound.connectionGuide ?? 'voice';
  if (kind === 'connected') {
    playSuccessBeep(sound);
  } else if (kind === 'verified') {
    playOriginBeep(sound);
  } else if (kind === 'disconnected' || kind === 'error') {
    playErrorBeep(sound);
  } else if (mode === 'beep') {
    playTone(1244.51, 0.09, 0.06);
  }

  if (mode === 'voice') {
    speakJa(phrase, sound.voiceGender);
  } else if (mode === 'beep' && (kind === 'connected' || kind === 'verified')) {
    playTone(1567.98, 0.11, 0.06, 0.22);
  }
}
