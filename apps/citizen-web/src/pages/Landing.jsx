import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, motion, useInView, animate } from 'motion/react';
import { useRef } from 'react';
import {
  Activity, ArrowRight, BarChart3, BellRing, Bot, Brain, Building2, CheckCircle2, Globe2, HeartPulse, History,
  Languages, Lock, ShieldCheck, Sparkles, Stethoscope, Timer, UserRound, Zap,
} from 'lucide-react';
import { Button, Logo, ThemeToggle } from '@curacare/ui';

const PROVIDER_URL = import.meta.env.VITE_PROVIDER_URL || 'http://localhost:5181';
const HOSPITAL_URL = import.meta.env.VITE_HOSPITAL_URL || 'http://localhost:5183';
const ADMIN_URL = import.meta.env.VITE_ADMIN_URL || 'http://localhost:5182';

// Links to the other portals open in a new tab, so this page stays open.
// noopener: the new tab can't reach back into this one (window.opener).
const NEW_TAB = { target: '_blank', rel: 'noopener noreferrer' };
const NewTabNote = () => <span className="sr-only"> (opens in a new tab)</span>;

// The four portals, for the "one platform" section. The patient portal is this site.
const PORTALS = [
  { title: 'Patients', icon: UserRound, text: 'Check in from your phone, see your history, ask about your records.', to: '/login', action: 'Start a check-in' },
  { title: 'Doctors', icon: Stethoscope, text: 'A review queue with AI-prepared summaries and live emergency alerts.', href: PROVIDER_URL, action: 'Open the provider portal' },
  { title: 'Hospitals', icon: Building2, text: "Run one hospital's outpatient day: emergencies, doctors, departments.", href: HOSPITAL_URL, action: 'Open the hospital panel' },
  { title: 'Administrators', icon: BarChart3, text: 'Regional analytics, facilities, doctor approvals and admin access.', href: ADMIN_URL, action: 'Open the admin portal' },
];

const ROTATING = ['listens to you', 'speaks your language', 'remembers your history', 'acts in an emergency'];

const FEATURES = [
  { icon: Languages, title: 'Check in, in your language', text: 'Answer a short adaptive questionnaire in English, Hindi, Bengali, Malayalam or Tamil. No forms, no waiting at the desk.' },
  { icon: BellRing, title: 'Emergencies never wait', text: 'Red-flag symptoms stop the questionnaire and alert doctors instantly. Unanswered alerts escalate to another doctor automatically.' },
  { icon: History, title: 'Your lifelong health record', text: 'Every visit, diagnosis and prescription in one chronological timeline that follows you across hospitals.' },
  { icon: Bot, title: 'Ask your records', text: 'A health assistant that answers questions using only your own records, with the visits it used shown alongside.' },
  { icon: Stethoscope, title: 'Built for doctors', text: 'Structured AI summaries, a live queue, patient search and one-click prescriptions, so consultations start informed.' },
  { icon: ShieldCheck, title: 'Private by design', text: 'Row-level security in the database means your data is visible only to you and your care team. No passwords stored.' },
];

const STEPS = [
  { icon: Sparkles, title: 'Sign in with a code', text: 'Enter your email and a one-time code. That is it.' },
  { icon: Brain, title: 'Tell us how you feel', text: 'CuraCare asks the right follow-up questions and prepares a clinical summary.' },
  { icon: HeartPulse, title: 'See the right doctor', text: 'Your summary reaches the least-busy doctor in the right department, ready for you.' },
];

const reveal = {
  hidden: { opacity: 0, y: 24 },
  show: (i = 0) => ({ opacity: 1, y: 0, transition: { duration: 0.55, delay: i * 0.08, ease: [0.22, 1, 0.36, 1] } }),
};

function RotatingTagline() {
  const [i, setI] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setI((n) => (n + 1) % ROTATING.length), 2800);
    return () => clearInterval(t);
  }, []);
  // One phrase at a time (mode="wait"); no CSS filter on gradient text, which
  // can make background-clip:text render invisibly in Chromium.
  return (
    <span className="block min-h-[2.3em] pb-1">
      <AnimatePresence mode="wait" initial={false}>
        <motion.span
          key={ROTATING[i]}
          initial={{ y: '0.45em', opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: '-0.45em', opacity: 0 }}
          transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
          className="text-gradient animate-gradient inline-block"
        >
          {ROTATING[i]}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}

// Animated preview of a check-in conversation for the hero.
const DEMO = [
  { from: 'ai', text: 'What brings you in today?' },
  { from: 'me', text: 'Burning pain in my upper stomach for 3 days' },
  { from: 'ai', text: 'Does it get worse after meals?', options: ['Yes', 'No', 'Not sure'] },
  { from: 'me', text: 'Yes' },
];

function HeroPreview() {
  const [shown, setShown] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setShown((n) => (n >= DEMO.length + 2 ? 0 : n + 1)), 1300);
    return () => clearInterval(t);
  }, []);
  const done = shown > DEMO.length;

  return (
    <motion.div
      initial={{ opacity: 0, y: 30, rotate: 2 }}
      animate={{ opacity: 1, y: 0, rotate: 0 }}
      transition={{ duration: 0.8, delay: 0.3, ease: [0.22, 1, 0.36, 1] }}
      className="relative mx-auto w-full max-w-md"
    >
      <div className="glass relative rounded-3xl border border-line p-5 shadow-2xl shadow-brand/10">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex min-w-0 items-center gap-2 text-sm font-medium text-fg">
            <span className="relative flex size-2.5">
              <span className="absolute inline-flex size-full animate-ping rounded-full bg-ok opacity-75" />
              <span className="relative inline-flex size-2.5 rounded-full bg-ok" />
            </span>
            <span className="truncate">Check-in · CuraCare City Hospital</span>
          </div>
          <span className="hidden shrink-0 rounded-full bg-surface-2 px-2 py-0.5 text-xs whitespace-nowrap text-muted sm:inline">EN · हिंदी · தமிழ்</span>
        </div>
        <div className="flex min-h-72 flex-col gap-2.5 pb-4">
          <AnimatePresence>
            {DEMO.slice(0, shown).map((m, i) => (
              <motion.div
                key={i}
                initial={{ opacity: 0, y: 10, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0 }}
                className={m.from === 'me' ? 'self-end' : 'self-start'}
              >
                <div className={`rounded-2xl px-3.5 py-2 text-sm ${m.from === 'me' ? 'bg-brand text-on-brand' : 'bg-surface-2 text-fg'}`}>
                  {m.text}
                </div>
                {m.options && (
                  <div className="mt-1.5 flex gap-1.5">
                    {m.options.map((o) => (
                      <span key={o} className="rounded-full border border-line px-2.5 py-0.5 text-xs text-muted">{o}</span>
                    ))}
                  </div>
                )}
              </motion.div>
            ))}
          </AnimatePresence>
          <AnimatePresence>
            {done && (
              <motion.div
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                className="mt-auto rounded-2xl border border-brand/30 bg-brand-soft p-3 text-sm"
              >
                <p className="flex items-center gap-1.5 font-medium text-brand"><CheckCircle2 className="size-4" /> Summary sent to Gastroenterology</p>
                <p className="mt-1 text-muted">3-day epigastric burning, worse after meals. No red flags.</p>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
      <motion.div
        animate={{ y: [0, -10, 0] }}
        transition={{ duration: 5, repeat: Infinity, ease: 'easeInOut' }}
        className="glass absolute -bottom-9 -left-8 hidden items-center gap-3 rounded-2xl border border-danger/40 px-4 py-3 shadow-xl sm:flex"
      >
        <span className="grid size-9 place-items-center rounded-xl bg-danger-soft text-danger animate-pulse-ring"><BellRing className="size-4" /></span>
        <div className="text-sm">
          <p className="font-medium text-fg">Emergency alert</p>
          <p className="text-xs text-muted">Doctor notified in &lt; 1s</p>
        </div>
      </motion.div>
      <motion.div
        animate={{ y: [0, 10, 0] }}
        transition={{ duration: 6, repeat: Infinity, ease: 'easeInOut' }}
        className="glass absolute -top-6 -right-4 hidden items-center gap-2 rounded-2xl border border-line px-3 py-2 text-sm shadow-xl sm:flex"
      >
        <Zap className="size-4 text-warn" /> <span className="text-fg">AI summary in ~3s</span>
      </motion.div>
    </motion.div>
  );
}

function Counter({ to, suffix = '', prefix = '' }) {
  const ref = useRef(null);
  const inView = useInView(ref, { once: true });
  const [value, setValue] = useState(0);
  useEffect(() => {
    if (!inView) return undefined;
    const controls = animate(0, to, { duration: 1.4, ease: 'easeOut', onUpdate: (v) => setValue(Math.round(v)) });
    return () => controls.stop();
  }, [inView, to]);
  return <span ref={ref}>{prefix}{value}{suffix}</span>;
}

export default function Landing({ signedIn }) {
  const cta = signedIn ? '/app' : '/login';
  return (
    <div className="relative overflow-hidden">
      {/* background */}
      <div className="pointer-events-none absolute inset-0 -z-10">
        <div className="absolute -top-48 left-1/2 size-[46rem] -translate-x-1/2 rounded-full bg-brand/15 blur-3xl animate-float" />
        <div className="absolute top-80 -right-40 size-[30rem] rounded-full bg-accent/15 blur-3xl animate-float [animation-delay:-3s]" />
        <div className="absolute inset-0 bg-[linear-gradient(to_right,var(--cc-line)_1px,transparent_1px),linear-gradient(to_bottom,var(--cc-line)_1px,transparent_1px)] bg-[size:56px_56px] opacity-25 [mask-image:radial-gradient(ellipse_at_top,black_30%,transparent_70%)]" />
      </div>

      <header className="glass sticky top-0 z-30 border-b border-line/60">
        <div className="mx-auto flex h-16 max-w-7xl items-center gap-6 px-4 sm:px-6">
          <Logo />
          <nav className="hidden gap-6 text-sm text-muted md:flex">
            <a href="#features" className="hover:text-fg">Features</a>
            <a href="#how" className="hover:text-fg">How it works</a>
            <a href={PROVIDER_URL} {...NEW_TAB} className="hover:text-fg">For doctors<NewTabNote /></a>
            <a href={HOSPITAL_URL} {...NEW_TAB} className="hover:text-fg">For hospitals<NewTabNote /></a>
            <a href={ADMIN_URL} {...NEW_TAB} className="hover:text-fg">For administrators<NewTabNote /></a>
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <ThemeToggle />
            <Link to={cta}><Button size="sm">{signedIn ? 'Open my portal' : 'Sign in'}</Button></Link>
          </div>
        </div>
      </header>

      {/* hero */}
      <section className="mx-auto grid max-w-7xl items-center gap-14 px-4 pt-16 pb-24 sm:px-6 lg:grid-cols-2 lg:pt-24">
        <div>
          <motion.span
            variants={reveal} initial="hidden" animate="show"
            className="inline-flex items-center gap-2 rounded-full border border-line bg-surface/60 px-3 py-1 text-xs font-medium text-muted"
          >
            <Activity className="size-3.5 text-brand" /> AI-assisted outpatient care
          </motion.span>
          <motion.h1
            variants={reveal} initial="hidden" animate="show" custom={1}
            className="mt-5 font-display text-4xl leading-[1.1] font-extrabold tracking-tight text-fg sm:text-6xl"
          >
            Healthcare that
            <RotatingTagline />
          </motion.h1>
          <motion.p variants={reveal} initial="hidden" animate="show" custom={2} className="mt-6 max-w-xl text-lg text-muted">
            CuraCare turns the hospital waiting room into a conversation. Check in from your phone, in your language,
            and walk into a consultation where your doctor already knows your story.
          </motion.p>
          <motion.div variants={reveal} initial="hidden" animate="show" custom={3} className="mt-8 flex flex-col gap-3 sm:flex-row">
            <Link to={cta}>
              <Button size="lg" className="group w-full sm:w-auto">
                Start your check-in <ArrowRight className="size-4 transition-transform group-hover:translate-x-1" />
              </Button>
            </Link>
            <a href={PROVIDER_URL} {...NEW_TAB}>
              <Button size="lg" variant="secondary" icon={Stethoscope} className="w-full sm:w-auto">I'm a doctor<NewTabNote /></Button>
            </a>
          </motion.div>
          <motion.div variants={reveal} initial="hidden" animate="show" custom={4} className="mt-8 flex flex-wrap gap-x-6 gap-y-2 text-sm text-muted">
            <span className="flex items-center gap-1.5"><Lock className="size-4 text-brand" /> No passwords stored</span>
            <span className="flex items-center gap-1.5"><Globe2 className="size-4 text-brand" /> 5 Indian languages</span>
            <span className="flex items-center gap-1.5"><Timer className="size-4 text-brand" /> Check in under 3 minutes</span>
          </motion.div>
        </div>
        <HeroPreview />
      </section>

      {/* language marquee */}
      <section className="border-y border-line/60 bg-surface/40 py-5">
        <div className="relative flex overflow-hidden [mask-image:linear-gradient(to_right,transparent,black_15%,black_85%,transparent)]">
          <motion.div
            className="flex shrink-0 gap-12 pr-12 font-display text-2xl font-bold text-muted/60"
            animate={{ x: ['0%', '-50%'] }}
            transition={{ duration: 22, repeat: Infinity, ease: 'linear' }}
          >
            {[...Array(2)].flatMap((_, k) =>
              ['English', 'हिंदी', 'বাংলা', 'മലയാളം', 'தமிழ்', 'Check in', 'Get seen', 'Stay informed'].map((w) => (
                <span key={`${k}-${w}`} className="whitespace-nowrap">{w}</span>
              )),
            )}
          </motion.div>
        </div>
      </section>

      {/* features */}
      <section id="features" className="mx-auto max-w-7xl px-4 py-24 sm:px-6">
        <motion.div variants={reveal} initial="hidden" whileInView="show" viewport={{ once: true, margin: '-80px' }} className="max-w-2xl">
          <p className="text-sm font-semibold tracking-wide text-brand uppercase">Why CuraCare</p>
          <h2 className="mt-2 font-display text-3xl font-bold text-fg sm:text-4xl">Less paperwork. Faster care. A record that is truly yours.</h2>
        </motion.div>
        <div className="mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map((f, i) => (
            <motion.div
              key={f.title}
              variants={reveal}
              initial="hidden"
              whileInView="show"
              viewport={{ once: true, margin: '-60px' }}
              custom={i % 3}
              whileHover={{ y: -6 }}
              className="group rounded-3xl border border-line bg-surface/70 p-6 transition-colors hover:border-brand/50"
            >
              <span className="grid size-12 place-items-center rounded-2xl bg-gradient-to-br from-brand/20 to-accent/20 text-brand transition-transform group-hover:scale-110">
                <f.icon className="size-6" />
              </span>
              <h3 className="mt-5 text-lg font-semibold text-fg">{f.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-muted">{f.text}</p>
            </motion.div>
          ))}
        </div>
      </section>

      {/* how it works */}
      <section id="how" className="border-y border-line/60 bg-surface/40 py-24">
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <motion.h2 variants={reveal} initial="hidden" whileInView="show" viewport={{ once: true }} className="text-center font-display text-3xl font-bold text-fg sm:text-4xl">
            From the gate to the doctor in three steps
          </motion.h2>
          <div className="relative mt-14 grid gap-10 md:grid-cols-3">
            <motion.div
              initial={{ scaleX: 0 }}
              whileInView={{ scaleX: 1 }}
              viewport={{ once: true }}
              transition={{ duration: 1.2, ease: 'easeInOut' }}
              className="absolute top-7 right-[16%] left-[16%] hidden h-px origin-left bg-gradient-to-r from-brand via-accent to-brand md:block"
            />
            {STEPS.map((s, i) => (
              <motion.div key={s.title} variants={reveal} initial="hidden" whileInView="show" viewport={{ once: true }} custom={i + 1} className="relative text-center">
                <span className="relative mx-auto grid size-14 place-items-center rounded-2xl border border-line bg-bg text-brand shadow-lg shadow-brand/10">
                  <s.icon className="size-6" />
                  <span className="absolute -top-2 -right-2 grid size-6 place-items-center rounded-full bg-brand text-xs font-bold text-on-brand">{i + 1}</span>
                </span>
                <h3 className="mt-5 text-lg font-semibold text-fg">{s.title}</h3>
                <p className="mx-auto mt-2 max-w-xs text-sm text-muted">{s.text}</p>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* numbers */}
      <section className="mx-auto grid max-w-7xl gap-6 px-4 py-20 sm:grid-cols-2 sm:px-6 lg:grid-cols-4">
        {[
          { v: 5, s: '', label: 'Languages supported' },
          { v: 3, s: 's', prefix: '~', label: 'For an AI clinical summary' },
          { v: 10, s: ' min', label: 'Until an emergency escalates' },
          { v: 100, s: '%', label: 'Of your records, in one place' },
        ].map((n, i) => (
          <motion.div key={n.label} variants={reveal} initial="hidden" whileInView="show" viewport={{ once: true }} custom={i} className="rounded-3xl border border-line bg-surface/60 p-6 text-center">
            <p className="font-display text-4xl font-extrabold text-gradient"><Counter to={n.v} suffix={n.s} prefix={n.prefix} /></p>
            <p className="mt-2 text-sm text-muted">{n.label}</p>
          </motion.div>
        ))}
      </section>

      {/* portals */}
      <section id="portals" className="mx-auto max-w-7xl px-4 pb-24 sm:px-6">
        <motion.div variants={reveal} initial="hidden" whileInView="show" viewport={{ once: true, margin: '-80px' }} className="max-w-2xl">
          <p className="text-sm font-semibold tracking-wide text-brand uppercase">One platform, four portals</p>
          <h2 className="mt-2 font-display text-3xl font-bold text-fg sm:text-4xl">Everyone in the visit has their own view.</h2>
        </motion.div>
        <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {PORTALS.map((portal, i) => {
            const body = (
              <>
                <span className="grid size-12 place-items-center rounded-2xl bg-gradient-to-br from-brand/20 to-accent/20 text-brand">
                  <portal.icon className="size-6" />
                </span>
                <h3 className="mt-5 text-lg font-semibold text-fg">{portal.title}</h3>
                <p className="mt-2 flex-1 text-sm leading-relaxed text-muted">{portal.text}</p>
                <span className="mt-5 inline-flex items-center gap-1.5 text-sm font-medium text-brand">
                  {portal.action} <ArrowRight className="size-4 transition-transform group-hover:translate-x-1" />
                </span>
              </>
            );
            const className = 'group flex h-full flex-col rounded-3xl border border-line bg-surface/70 p-6 transition-colors hover:border-brand/50';
            return (
              <motion.div key={portal.title} variants={reveal} initial="hidden" whileInView="show" viewport={{ once: true, margin: '-60px' }} custom={i} whileHover={{ y: -6 }}>
                {portal.to
                  ? <Link to={cta} className={className}>{body}</Link>
                  : <a href={portal.href} {...NEW_TAB} className={className}>{body}<NewTabNote /></a>}
              </motion.div>
            );
          })}
        </div>
      </section>

      {/* CTA */}
      <section className="mx-auto max-w-7xl px-4 pb-24 sm:px-6">
        <motion.div
          variants={reveal} initial="hidden" whileInView="show" viewport={{ once: true }}
          className="relative overflow-hidden rounded-[2rem] border border-line bg-gradient-to-br from-brand/20 via-surface to-accent/20 p-10 text-center sm:p-16"
        >
          <h2 className="font-display text-3xl font-bold text-fg sm:text-4xl">Your next visit can start right now.</h2>
          <p className="mx-auto mt-3 max-w-xl text-muted">Sign in with your email, describe how you feel, and we'll take it from there.</p>
          <Link to={cta} className="mt-8 inline-block">
            <Button size="lg" className="group">
              Get started <ArrowRight className="size-4 transition-transform group-hover:translate-x-1" />
            </Button>
          </Link>
        </motion.div>
      </section>

      <footer className="border-t border-line/60 py-8">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 text-sm text-muted sm:px-6">
          <Logo />
          <p>CuraCare assists clinicians; it does not replace professional medical advice. In an emergency, call 112.</p>
        </div>
      </footer>
    </div>
  );
}
