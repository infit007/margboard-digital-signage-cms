// TTS Landmark Announcements listener.
// Uses the shared Socket.IO client passed from Display.jsx (no private socket).

function pickVoice(preferLang = 'en-IN') {
  try {
    const voices = window.speechSynthesis.getVoices() || [];
    const want = (preferLang || '').toLowerCase();

    const HIGH_QUALITY = [
      'microsoft heera',
      'microsoft kalpana',
      'microsoft ravi',
      'microsoft neha',
      'microsoft prabhat',
      'google हिन्दी',
      'google hindi',
      'google english (india)',
      'google en-in',
      'google hi-in',
      'samsung hindi',
      'samsung en-in',
      'en-in-x-anc-network',
      'hi-in-x-anc-network',
    ];

    for (const key of HIGH_QUALITY) {
      const v = voices.find(
        (voice) =>
          (voice.lang || '').toLowerCase().startsWith(want.split('-')[0]) &&
          (voice.name || '').toLowerCase().includes(key)
      );
      if (v) return v;
    }

    const neural = voices.find((voice) => /neural|network|online|natural|enhanced/i.test(voice.name));
    if (neural) return neural;

    const indian = voices.find((voice) => voice.lang?.toLowerCase().includes('in'));
    if (indian) return indian;

    return voices[0] || null;
  } catch {
    return null;
  }
}

function buildTexts(name, stage) {
  const place = name;
  const textGhw =
    stage === 'REACHED'
      ? `हम ${place} मा पौंछिगे`
      : `हम ${place} पोचण वाळ छ`;
  const textHI =
    stage === 'REACHED'
      ? `Hum ${place} pahunch gaye hain`
      : `Hum ${place} ke paas pahunch rahe hain`;
  const textEN =
    stage === 'REACHED'
      ? `We have reached ${place}`
      : `We are approaching ${place}`;
  return [
    { text: textGhw, lang: 'hi-IN' },
    { text: textHI, lang: 'hi-IN' },
    { text: textEN, lang: 'en-IN' },
  ];
}

/**
 * Attaches TTS landmark announcement listener to the shared socket.
 * Strictly filters events by `busId === getBusNumber()`.
 * Returns a cleanup function that removes all listeners and timers.
 */
export function attachLandmarkAnnouncements(socket, getBusNumber) {
  if (!socket || typeof window === 'undefined' || !('speechSynthesis' in window)) {
    return () => {};
  }

  let unlocked = false;
  let speaking = false;
  let disposed = false;
  let pumpTimer = null;
  const queue = [];

  const unlock = () => {
    if (disposed || unlocked) return;
    try {
      const u = new SpeechSynthesisUtterance('');
      u.volume = 0.01;
      window.speechSynthesis.speak(u);
      window.speechSynthesis.resume();
      unlocked = true;
    } catch {}
    window.removeEventListener('click', unlock);
    window.removeEventListener('touchstart', unlock);
    window.removeEventListener('keydown', unlock);
  };

  const onVisibilityChange = () => {
    if (!document.hidden && !disposed) {
      try { window.speechSynthesis.resume(); } catch {}
    }
  };

  window.addEventListener('click', unlock, { once: true });
  window.addEventListener('touchstart', unlock, { once: true });
  window.addEventListener('keydown', unlock, { once: true });
  document.addEventListener('visibilitychange', onVisibilityChange);

  const schedulePump = (delayMs = 50) => {
    if (disposed) return;
    if (pumpTimer) clearTimeout(pumpTimer);
    pumpTimer = setTimeout(() => {
      pumpTimer = null;
      pump();
    }, delayMs);
  };

  const pump = () => {
    if (disposed || speaking || !queue.length) return;
    try {
      window.speechSynthesis.resume();
      const voices = window.speechSynthesis.getVoices() || [];
      if (!voices.length) {
        const once = () => {
          try { window.speechSynthesis.onvoiceschanged = null; } catch {}
          schedulePump(0);
        };
        try { window.speechSynthesis.onvoiceschanged = once; } catch { schedulePump(150); }
        return;
      }

      const item = queue.shift();
      const utter = new SpeechSynthesisUtterance(item.text);
      utter.lang = item.lang || 'en-IN';
      const ll = utter.lang.toLowerCase();
      if (ll.startsWith('hi')) {
        utter.rate = 0.92;
        utter.pitch = 1.15;
        utter.volume = 1.0;
      } else if (ll.startsWith('en-in')) {
        utter.rate = 0.96;
        utter.pitch = 1.05;
        utter.volume = 1.0;
      } else {
        utter.volume = 1.0;
      }

      const v = pickVoice(utter.lang);
      if (v) utter.voice = v;

      speaking = true;
      utter.onend = () => {
        speaking = false;
        schedulePump(50);
      };
      utter.onerror = () => {
        speaking = false;
        schedulePump(50);
      };
      window.speechSynthesis.speak(utter);
    } catch {
      speaking = false;
    }
  };

  const onLandmark = (payload) => {
    if (disposed || !payload || payload.type !== 'LANDMARK') return;
    const expectedBus = String(getBusNumber?.() || '').trim();
    const payloadBus = String(payload.busId || '').trim();
    if (!expectedBus || !payloadBus || payloadBus !== expectedBus) return;

    const name = String(payload.name || '').trim();
    if (!name) return;
    const stage = String(payload.stage || 'APPROACHING').toUpperCase();
    const texts = buildTexts(name, stage);
    for (const item of texts) queue.push(item);
    // Bound queue length so 24/7 operation can never accumulate unbounded utterances
    if (queue.length > 18) queue.splice(0, queue.length - 18);
    pump();
  };

  socket.on('announce:landmark', onLandmark);

  return () => {
    disposed = true;
    socket.off('announce:landmark', onLandmark);
    window.removeEventListener('click', unlock);
    window.removeEventListener('touchstart', unlock);
    window.removeEventListener('keydown', unlock);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    if (pumpTimer) {
      clearTimeout(pumpTimer);
      pumpTimer = null;
    }
    queue.length = 0;
    try { window.speechSynthesis.cancel(); } catch {}
  };
}
