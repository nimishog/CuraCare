import { useState } from 'react';
import { LogOut, Menu, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { cn } from './cn.js';
import { Logo, ThemeToggle } from './primitives.jsx';

/**
 * Portal chrome: top navbar with nav items, theme toggle and user menu.
 * nav: [{ id, label, icon, badge }] ; current: id ; onNavigate(id)
 */
export function AppShell({ portal, nav = [], current, onNavigate, user, onSignOut, children, banner }) {
  const [open, setOpen] = useState(false);
  const initials = (user?.fullName || user?.loginId || '?')
    .split(' ')
    .map((p) => p[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();

  const NavButton = ({ item, mobile }) => {
    const Icon = item.icon;
    const active = item.id === current;
    return (
      <button
        onClick={() => {
          onNavigate?.(item.id);
          setOpen(false);
        }}
        className={cn(
          'relative flex cursor-pointer items-center gap-2 rounded-xl px-3 py-2 text-sm font-medium transition-colors',
          active ? 'text-fg' : 'text-muted hover:text-fg',
          mobile && 'w-full',
        )}
      >
        {active && !mobile && (
          <motion.span layoutId="nav-pill" className="absolute inset-0 -z-10 rounded-xl bg-surface-2" transition={{ type: 'spring', duration: 0.4 }} />
        )}
        {Icon && <Icon className="size-4" />}
        {item.label}
        {item.badge ? (
          <span className="ml-1 rounded-full bg-danger px-1.5 text-[11px] font-semibold leading-5 text-white">{item.badge}</span>
        ) : null}
      </button>
    );
  };

  return (
    <div className="min-h-screen">
      <header className="glass sticky top-0 z-30 border-b border-line">
        <div className="mx-auto flex h-16 max-w-7xl items-center gap-4 px-4 sm:px-6">
          <Logo suffix={portal} />
          <nav className="ml-6 hidden items-center gap-1 md:flex">
            {nav.map((item) => (
              <NavButton key={item.id} item={item} />
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <ThemeToggle />
            {user && (
              <div className="hidden items-center gap-2.5 rounded-xl border border-line py-1 pr-1 pl-3 sm:flex">
                <div className="text-right leading-tight">
                  <p className="text-sm font-medium text-fg">{user.fullName || user.loginId}</p>
                  <p className="text-xs text-muted">{user.D_ID || user.P_ID || user.email || user.loginId}</p>
                </div>
                <span className="grid size-8 place-items-center rounded-lg bg-brand-soft text-xs font-bold text-brand">{initials}</span>
              </div>
            )}
            {onSignOut && (
              <button
                onClick={onSignOut}
                title="Sign out"
                className="grid size-9 cursor-pointer place-items-center rounded-xl border border-line text-muted transition-colors hover:text-danger"
              >
                <LogOut className="size-4" />
              </button>
            )}
            {nav.length > 0 && (
              <button className="grid size-9 cursor-pointer place-items-center rounded-xl border border-line text-muted md:hidden" onClick={() => setOpen(!open)} aria-label="Menu">
                {open ? <X className="size-4" /> : <Menu className="size-4" />}
              </button>
            )}
          </div>
        </div>
        <AnimatePresence>
          {open && (
            <motion.nav
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              className="overflow-hidden border-t border-line px-4 py-2 md:hidden"
            >
              {nav.map((item) => (
                <NavButton key={item.id} item={item} mobile />
              ))}
            </motion.nav>
          )}
        </AnimatePresence>
      </header>
      {banner}
      <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6">{children}</main>
    </div>
  );
}

/** Centered auth layout with animated background glow. */
export function AuthLayout({ portal, title, subtitle, children, footer, aside }) {
  return (
    <div className="relative grid min-h-screen place-items-center overflow-hidden px-4 py-12">
      <div className="pointer-events-none absolute -top-40 -left-32 size-[28rem] rounded-full bg-brand/20 blur-3xl animate-float" />
      <div className="pointer-events-none absolute -right-32 -bottom-40 size-[28rem] rounded-full bg-accent/20 blur-3xl animate-float [animation-delay:-4s]" />
      <div className="absolute top-4 right-4">
        <ThemeToggle />
      </div>
      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.45, ease: 'easeOut' }}
        className="relative w-full max-w-md"
      >
        <div className="mb-8 flex justify-center">
          <Logo suffix={portal} />
        </div>
        <div className="glass rounded-3xl border border-line p-7 shadow-2xl shadow-black/20">
          {title && <h1 className="font-display text-2xl font-bold text-fg">{title}</h1>}
          {subtitle && <p className="mt-1.5 text-sm text-muted">{subtitle}</p>}
          <div className={title ? 'mt-6' : ''}>{children}</div>
        </div>
        {footer && <div className="mt-6 text-center text-sm text-muted">{footer}</div>}
        {aside}
      </motion.div>
    </div>
  );
}

export function PageHeader({ title, subtitle, actions }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="font-display text-2xl font-bold text-fg sm:text-3xl">{title}</h1>
        {subtitle && <p className="mt-1 text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}
