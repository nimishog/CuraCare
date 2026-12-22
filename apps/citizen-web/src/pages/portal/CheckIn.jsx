import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import { AlertTriangle, ArrowRight, Building2, CheckCircle2, Phone, Stethoscope } from 'lucide-react';
import { api, useRealtime, LANGUAGES } from '@curacare/sdk';
import { Alert, Button, Card, Field, PageHeader, Select, Textarea, cn } from '@curacare/ui';
import VoiceAnswer from './VoiceAnswer.jsx';

export default function CheckIn({ onFinished }) {
  const navigate = useNavigate();
  const [stage, setStage] = useState('setup');
  const [hospitals, setHospitals] = useState([]);
  const [hospitalId, setHospitalId] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [language, setLanguage] = useState(() => localStorage.getItem('cc-lang') || 'en');
  const [session, setSession] = useState(null);
  const [question, setQuestion] = useState(null);
  const [answer, setAnswer] = useState('');
  const [result, setResult] = useState(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api('/api/catalog/hospitals', { auth: false }).then((d) => setHospitals(d.hospitals)).catch((e) => setError(e.message));
  }, []);

  // Live updates for this session (e.g. a doctor responding to an emergency).
  useRealtime(
    (event) => {
      if (event === 'emergency_acknowledged') setAcknowledged(true);
    },
    { enabled: Boolean(session), sessionIds: session ? [session.id] : [] },
  );

  const departments = hospitals.find((h) => h.id === hospitalId)?.departments ?? [];

  const start = async () => {
    setBusy(true);
    setError('');
    try {
      localStorage.setItem('cc-lang', language);
      const data = await api('/api/citizen/sessions', {
        method: 'POST',
        body: { language, ...(hospitalId && { hospitalId }), ...(departmentId && { departmentId }) },
      });
      setSession(data.session);
      setQuestion(data.currentQuestion);
      setStage('question');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const submit = async (value) => {
    const text = (value ?? answer).trim();
    if (!text || busy) return;
    setBusy(true);
    setError('');
    try {
      const data = await api(`/api/citizen/sessions/${session.id}/answer`, {
        method: 'POST',
        body: { answer: text, questionNumber: question.questionNumber },
      });
      setAnswer('');
      if (data.emergency || data.isComplete) {
        setResult(data);
        setStage(data.emergency ? 'emergency' : 'done');
        onFinished?.();
      } else {
        setQuestion(data.nextQuestion);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader title="Check in" subtitle="Answer a few questions so your doctor is ready for you." />
      {error && <Alert tone="danger" className="mb-4">{error}</Alert>}

      <AnimatePresence mode="wait">
        {stage === 'setup' && (
          <motion.div key="setup" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -12 }}>
            <Card className="space-y-4">
              <Field label="Hospital">
                <Select value={hospitalId} onChange={(e) => { setHospitalId(e.target.value); setDepartmentId(''); }}>
                  <option value="">Select the hospital you're visiting</option>
                  {hospitals.map((h) => <option key={h.id} value={h.id}>{h.name}, {h.city}</option>)}
                </Select>
              </Field>
              <Field label="Department" hint="Not sure? Leave it and CuraCare will route you.">
                <Select value={departmentId} disabled={!hospitalId} onChange={(e) => setDepartmentId(e.target.value)}>
                  <option value="">Let CuraCare decide</option>
                  {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                </Select>
              </Field>
              <fieldset className="space-y-1.5">
                <legend className="text-sm font-medium text-fg">Language for questions</legend>
                <div className="flex flex-wrap gap-2">
                  {LANGUAGES.map((l) => (
                    <button key={l.code} type="button" onClick={() => setLanguage(l.code)} aria-pressed={language === l.code} lang={l.code}
                      className={cn('cursor-pointer rounded-xl border px-4 py-2 text-sm transition-colors',
                        language === l.code ? 'border-brand bg-brand-soft text-brand' : 'border-line text-muted hover:text-fg')}>
                      {l.native}
                    </button>
                  ))}
                </div>
              </fieldset>
              <Button size="lg" className="w-full" disabled={!hospitalId} loading={busy} onClick={start}>
                Begin <ArrowRight className="size-4" />
              </Button>
            </Card>
          </motion.div>
        )}

        {stage === 'question' && question && (
          <motion.div key={`q${question.questionNumber}`} initial={{ opacity: 0, x: 40 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -40 }} transition={{ duration: 0.3 }}>
            <Card className="space-y-5 p-6">
              <div className="flex items-center justify-between text-xs text-muted">
                <span className="font-semibold tracking-wide text-brand uppercase">Question {question.questionNumber}</span>
                {session.hospital && <span className="flex items-center gap-1"><Building2 className="size-3.5" /> {session.hospital.name}</span>}
              </div>
              <div className="h-1 overflow-hidden rounded-full bg-surface-2">
                <motion.div className="h-full bg-gradient-to-r from-brand to-accent" animate={{ width: `${Math.min(100, question.questionNumber * 12)}%` }} />
              </div>
              <h2 className="font-display text-2xl leading-snug font-bold text-fg">{question.question}</h2>

              {question.options?.length > 0 && (
                <div className="grid gap-2 sm:grid-cols-2">
                  {question.options.map((opt, i) => (
                    <motion.button
                      key={opt}
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ delay: i * 0.05 }}
                      disabled={busy}
                      onClick={() => submit(opt)}
                      className="cursor-pointer rounded-xl border border-line bg-surface-2/50 px-4 py-3 text-left text-fg transition-all hover:border-brand hover:bg-brand-soft disabled:opacity-50"
                    >
                      {opt}
                    </motion.button>
                  ))}
                </div>
              )}

              <VoiceAnswer
                key={question.questionNumber}
                sessionId={session.id}
                disabled={busy}
                onText={(text) => setAnswer((prev) => (prev.trim() ? `${prev.trim()} ${text}` : text))}
              />
              <Textarea
                aria-label="Your answer"
                rows={question.options?.length ? 2 : 4}
                placeholder={question.options?.length ? 'Or describe in your own words' : 'Type your answer'}
                value={answer}
                disabled={busy}
                onChange={(e) => setAnswer(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) submit(); }}
                autoFocus
              />
              <Button size="lg" className="w-full" loading={busy} disabled={!answer.trim()} onClick={() => submit()}>
                {busy ? 'Thinking…' : 'Next'}
              </Button>
            </Card>
          </motion.div>
        )}

        {stage === 'done' && (
          <motion.div key="done" initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }}>
            <Card className="flex flex-col items-center gap-4 p-10 text-center">
              <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ type: 'spring', delay: 0.1 }} className="grid size-16 place-items-center rounded-full bg-ok-soft text-ok">
                <CheckCircle2 className="size-8" />
              </motion.span>
              <h2 className="font-display text-2xl font-bold text-fg">You're checked in</h2>
              <p className="max-w-md text-muted">{result?.message}</p>
              {session?.doctor && <p className="flex items-center gap-1.5 text-sm text-fg"><Stethoscope className="size-4 text-brand" /> Dr. {session.doctor.fullName}</p>}
              <Button variant="secondary" onClick={() => navigate('/app')}>Back to overview</Button>
            </Card>
          </motion.div>
        )}

        {stage === 'emergency' && (
          <motion.div key="emergency" initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }}>
            <Card className="flex flex-col items-center gap-4 border-danger/50 bg-danger-soft p-10 text-center">
              <span className="grid size-16 place-items-center rounded-full bg-danger text-white animate-pulse-ring">
                <AlertTriangle className="size-8" />
              </span>
              <h2 className="font-display text-2xl font-bold text-danger">Please get help now</h2>
              <p className="max-w-md text-fg">{result?.message}</p>
              {acknowledged ? (
                <Alert tone="ok">A doctor has responded to your alert and is on the way.</Alert>
              ) : (
                <p className="text-sm text-muted">Doctors at the hospital have been alerted.</p>
              )}
              <a href="tel:112"><Button variant="danger" size="lg" icon={Phone}>Call 112</Button></a>
            </Card>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
