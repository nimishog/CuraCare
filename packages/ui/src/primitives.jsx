import { forwardRef, useState } from 'react';
import { ChevronRight, Eye, EyeOff, Loader2, Moon, Sun } from 'lucide-react';
import { cn } from './cn.js';
import { useTheme } from './theme.js';
import logo from '../assets/logo.png';

const buttonVariants = {
  primary: 'bg-brand text-on-brand hover:bg-brand-strong shadow-lg shadow-brand/20',
  secondary: 'bg-surface-2 text-fg hover:bg-line border border-line',
  ghost: 'text-muted hover:text-fg hover:bg-surface-2',
  danger: 'bg-danger text-white hover:opacity-90',
  outline: 'border border-line text-fg hover:border-brand hover:text-brand',
};
const buttonSizes = { sm: 'h-8 px-3 text-sm', md: 'h-10 px-4 text-sm', lg: 'h-12 px-6 text-base' };

export const Button = forwardRef(function Button(
  { variant = 'primary', size = 'md', loading = false, className, children, disabled, icon: Icon, ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      disabled={disabled || loading}
      className={cn(
        'inline-flex items-center justify-center gap-2 rounded-xl font-medium transition-all duration-200',
        'active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50 cursor-pointer',
        buttonVariants[variant],
        buttonSizes[size],
        className,
      )}
      {...props}
    >
      {loading ? <Loader2 className="size-4 animate-spin" /> : Icon && <Icon className="size-4" />}
      {children}
    </button>
  );
});

export function Card({ className, children, ...props }) {
  return (
    <div className={cn('rounded-2xl border border-line bg-surface p-5 shadow-sm', className)} {...props}>
      {children}
    </div>
  );
}

export function CardHeader({ title, subtitle, action, icon: Icon }) {
  return (
    <div className="mb-4 flex items-start justify-between gap-3">
      <div className="flex items-start gap-3">
        {Icon && (
          <span className="grid size-9 place-items-center rounded-xl bg-brand-soft text-brand">
            <Icon className="size-4.5" />
          </span>
        )}
        <div>
          <h3 className="font-semibold text-fg">{title}</h3>
          {subtitle && <p className="text-sm text-muted">{subtitle}</p>}
        </div>
      </div>
      {action}
    </div>
  );
}

const badgeTones = {
  neutral: 'bg-surface-2 text-muted',
  brand: 'bg-brand-soft text-brand',
  danger: 'bg-danger-soft text-danger',
  warn: 'bg-warn-soft text-warn',
  ok: 'bg-ok-soft text-ok',
};
export function Badge({ tone = 'neutral', className, children }) {
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium', badgeTones[tone], className)}>
      {children}
    </span>
  );
}

const STATUS_TONES = { PENDING: 'warn', COMPLETED: 'brand', ESCALATED: 'danger', VERIFIED: 'ok' };
const STATUS_LABELS = { PENDING: 'In progress', COMPLETED: 'Awaiting review', ESCALATED: 'Emergency', VERIFIED: 'Reviewed' };
export function StatusBadge({ status }) {
  return <Badge tone={STATUS_TONES[status] ?? 'neutral'}>{STATUS_LABELS[status] ?? status}</Badge>;
}

const fieldBase =
  'w-full rounded-xl border border-line bg-surface-2/60 px-3.5 text-fg placeholder:text-muted/70 transition-colors ' +
  'focus:border-brand focus:bg-surface focus:outline-none focus:ring-4 focus:ring-brand/15 disabled:opacity-60';

export function Field({ label, hint, error, children, className }) {
  return (
    <label className={cn('block space-y-1.5', className)}>
      {label && <span className="text-sm font-medium text-fg">{label}</span>}
      {children}
      {error ? <span className="text-xs text-danger">{error}</span> : hint && <span className="text-xs text-muted">{hint}</span>}
    </label>
  );
}

export const Input = forwardRef(function Input({ className, ...props }, ref) {
  return <input ref={ref} className={cn(fieldBase, 'h-11', className)} {...props} />;
});

/** Password field with a show/hide toggle. */
export const PasswordInput = forwardRef(function PasswordInput({ className, ...props }, ref) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="relative">
      <input ref={ref} type={visible ? 'text' : 'password'} className={cn(fieldBase, 'h-11 pr-11', className)} {...props} />
      <button
        type="button"
        onClick={() => setVisible((v) => !v)}
        aria-label={visible ? 'Hide password' : 'Show password'}
        className="absolute top-1/2 right-1.5 grid size-8 -translate-y-1/2 cursor-pointer place-items-center rounded-lg text-muted hover:text-fg"
      >
        {visible ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
      </button>
    </div>
  );
});

export const Select = forwardRef(function Select({ className, children, ...props }, ref) {
  return (
    <select ref={ref} className={cn(fieldBase, 'h-11 cursor-pointer', className)} {...props}>
      {children}
    </select>
  );
});

export const Textarea = forwardRef(function Textarea({ className, ...props }, ref) {
  return <textarea ref={ref} className={cn(fieldBase, 'py-2.5', className)} {...props} />;
});

export function Spinner({ className, label }) {
  return (
    <div className={cn('flex items-center justify-center gap-2 text-muted', className)}>
      <Loader2 className="size-5 animate-spin text-brand" />
      {label && <span className="text-sm">{label}</span>}
    </div>
  );
}

export function EmptyState({ icon: Icon, title, children, action }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-line px-6 py-12 text-center">
      {Icon && (
        <span className="grid size-12 place-items-center rounded-2xl bg-surface-2 text-muted">
          <Icon className="size-6" />
        </span>
      )}
      <p className="font-medium text-fg">{title}</p>
      {children && <p className="max-w-sm text-sm text-muted">{children}</p>}
      {action}
    </div>
  );
}

const alertTones = {
  info: 'border-brand/30 bg-brand-soft text-fg',
  danger: 'border-danger/40 bg-danger-soft text-danger',
  warn: 'border-warn/40 bg-warn-soft text-warn',
  ok: 'border-ok/40 bg-ok-soft text-ok',
};
export function Alert({ tone = 'info', icon: Icon, children, action, className }) {
  return (
    <div className={cn('flex items-center gap-3 rounded-xl border px-4 py-3 text-sm', alertTones[tone], className)} role="alert">
      {Icon && <Icon className="size-4.5 shrink-0" />}
      <div className="flex-1">{children}</div>
      {action}
    </div>
  );
}

export function ThemeToggle({ className }) {
  const { theme, toggle } = useTheme();
  const dark = theme === 'dark';
  return (
    <button
      onClick={toggle}
      aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'}
      title={dark ? 'Light mode' : 'Dark mode'}
      className={cn(
        'grid size-9 cursor-pointer place-items-center rounded-xl border border-line text-muted transition-colors hover:text-fg',
        className,
      )}
    >
      {dark ? <Sun className="size-4" /> : <Moon className="size-4" />}
    </button>
  );
}

export function Logo({ suffix, className }) {
  return (
    <span className={cn('flex items-center gap-2.5 font-display text-lg font-bold tracking-tight', className)}>
      <img src={logo} alt="" className="size-8 rounded-lg" />
      <span>
        Cura<span className="text-brand">Care</span>
        {suffix && <span className="ml-1.5 text-sm font-medium text-muted">{suffix}</span>}
      </span>
    </span>
  );
}

/**
 * Summary tile. With `onClick` it becomes a button that opens the related tab
 * (keyboard accessible, with a hover affordance).
 */
export function StatCard({ label, value, icon: Icon, tone = 'brand', hint, onClick, actionLabel }) {
  const tones = { brand: 'bg-brand-soft text-brand', danger: 'bg-danger-soft text-danger', warn: 'bg-warn-soft text-warn', ok: 'bg-ok-soft text-ok' };
  const content = (
    <>
      {Icon && (
        <span className={cn('hidden size-11 shrink-0 place-items-center rounded-xl sm:grid', tones[tone])}>
          <Icon className="size-5" />
        </span>
      )}
      <div className="min-w-0 flex-1">
        <p className="text-xs leading-tight text-muted sm:text-sm">{label}</p>
        <p className="font-display text-xl font-bold tabular-nums text-fg sm:text-2xl">{value}</p>
        {hint && <p className="text-xs text-muted">{hint}</p>}
      </div>
      {onClick && <ChevronRight className="size-4 shrink-0 text-muted transition-transform group-hover:translate-x-0.5 group-hover:text-brand" />}
    </>
  );
  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        aria-label={actionLabel ?? `${label}: ${value}. Open details`}
        className="group flex w-full cursor-pointer items-center gap-4 rounded-2xl border border-line bg-surface p-3.5 text-left shadow-sm transition-all hover:-translate-y-0.5 hover:border-brand/50 hover:shadow-md sm:p-5"
      >
        {content}
      </button>
    );
  }
  return (
    <Card className="flex items-center gap-4 p-3.5 sm:p-5">
      {content}
    </Card>
  );
}
