import { useEffect, useRef, useState } from 'react';
import { Mic, Square } from 'lucide-react';
import { api } from '@curacare/sdk';
import { Button, cn } from '@curacare/ui';

const MAX_SECONDS = 90;
// Below this level (RMS of the waveform, 0 to 1) for the whole recording, the
// microphone heard nothing worth sending: silence never leaves the browser.
const SPEECH_LEVEL = 0.015;
// What each browser records: Chrome/Android WebM, Safari/iPhone MP4, Firefox Ogg.
const TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];

const supported = () => typeof window !== 'undefined'
  && Boolean(navigator.mediaDevices?.getUserMedia)
  && typeof window.MediaRecorder !== 'undefined';

const clock = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

/**
 * "Speak your answer": records up to 90 s, sends it to the API for a word-for-word
 * transcript in the check-in language, and hands the text to onText. Nothing is
 * submitted here: the patient reads the text in the answer box and sends it.
 */
export default function VoiceAnswer({ sessionId, disabled, onText }) {
  const [state, setState] = useState('idle'); // idle | recording | transcribing
  const [seconds, setSeconds] = useState(0);
  const [level, setLevel] = useState(0);
  const [note, setNote] = useState(null); // { tone: 'info' | 'error', text }
  const rec = useRef(null);

  // Stop everything if the question changes or the page closes mid-recording.
  useEffect(() => () => cleanup(), []);

  function cleanup() {
    const r = rec.current;
    if (!r) return;
    clearInterval(r.timer);
    cancelAnimationFrame(r.frame);
    r.stream?.getTracks().forEach((track) => track.stop());
    r.audio?.close().catch(() => {});
    rec.current = null;
  }

  async function start() {
    setNote(null);
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch (err) {
      setNote({
        tone: 'error',
        text: err?.name === 'NotAllowedError'
          ? 'Allow microphone access in your browser to speak your answer, or type it instead.'
          : "We couldn't use your microphone. You can type your answer instead.",
      });
      return;
    }

    const mimeType = TYPES.find((t) => MediaRecorder.isTypeSupported(t));
    const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    const chunks = [];
    recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);

    // Watch the input level: shown as a meter, and used to skip silent recordings.
    const audio = new AudioContext();
    const analyser = audio.createAnalyser();
    analyser.fftSize = 1024;
    audio.createMediaStreamSource(stream).connect(analyser);
    const samples = new Float32Array(analyser.fftSize);
    const r = { recorder, stream, audio, chunks, peak: 0, started: Date.now() };
    const measure = () => {
      analyser.getFloatTimeDomainData(samples);
      let sum = 0;
      for (const v of samples) sum += v * v;
      const rms = Math.sqrt(sum / samples.length);
      r.peak = Math.max(r.peak, rms);
      setLevel(Math.min(1, rms * 8));
      r.frame = requestAnimationFrame(measure);
    };
    r.frame = requestAnimationFrame(measure);
    r.timer = setInterval(() => {
      const s = Math.floor((Date.now() - r.started) / 1000);
      setSeconds(s);
      if (s >= MAX_SECONDS) stop();
    }, 250);

    recorder.onstop = () => finish(r, recorder.mimeType || mimeType || 'audio/webm');
    rec.current = r;
    recorder.start(250);
    setSeconds(0);
    setState('recording');
  }

  function stop() {
    const r = rec.current;
    if (r?.recorder.state === 'recording') r.recorder.stop();
  }

  async function finish(r, type) {
    const { chunks, peak } = r;
    cleanup();
    setLevel(0);
    if (peak < SPEECH_LEVEL) {
      setState('idle');
      setNote({ tone: 'error', text: "We didn't hear anything. Check your microphone and try again, or type your answer." });
      return;
    }
    setState('transcribing');
    try {
      const blob = new Blob(chunks, { type: type.split(';')[0] });
      const data = await api(`/api/citizen/sessions/${sessionId}/transcribe`, { method: 'POST', body: blob });
      if (!data.text) {
        setNote({ tone: 'error', text: "We couldn't make out any words. Try again somewhere quieter, or type your answer." });
      } else {
        onText(data.text);
        setNote({ tone: 'info', text: 'Check the text below and correct anything we got wrong, then press Next.' });
      }
    } catch (err) {
      setNote({ tone: 'error', text: err.message || "We couldn't turn that into text. Please type your answer." });
    } finally {
      setState('idle');
    }
  }

  if (!supported()) return null;

  return (
    <div className="space-y-2">
      {state === 'recording' ? (
        <div className="flex items-center gap-2 rounded-xl border border-danger/40 bg-danger-soft px-3 py-3 sm:gap-3 sm:px-4">
          <span className="size-2.5 shrink-0 animate-pulse rounded-full bg-danger" aria-hidden="true" />
          <span className="text-sm font-medium whitespace-nowrap text-fg tabular-nums" aria-live="polite">
            Listening… {clock(seconds)} / {clock(MAX_SECONDS)}
          </span>
          <span className="h-1.5 min-w-8 flex-1 overflow-hidden rounded-full bg-surface-2" aria-hidden="true">
            <span className="block h-full rounded-full bg-danger transition-[width] duration-100" style={{ width: `${Math.round(level * 100)}%` }} />
          </span>
          <Button size="sm" variant="danger" icon={Square} onClick={stop}>Stop</Button>
        </div>
      ) : (
        <Button
          type="button"
          variant="secondary"
          className="w-full"
          icon={Mic}
          loading={state === 'transcribing'}
          disabled={disabled}
          onClick={start}
        >
          {state === 'transcribing' ? 'Turning your speech into text…' : 'Speak your answer'}
        </Button>
      )}
      {note && (
        <p role={note.tone === 'error' ? 'alert' : 'status'} className={cn('text-sm', note.tone === 'error' ? 'text-danger' : 'text-muted')}>
          {note.text}
        </p>
      )}
      <p className="text-xs text-muted">
        Up to {MAX_SECONDS} seconds, in the language you chose. CuraCare doesn&apos;t keep the recording: it&apos;s sent to Google&apos;s Gemini to turn it into text.
      </p>
    </div>
  );
}
