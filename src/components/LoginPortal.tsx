import React, { useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Shield,
  UserCheck,
  Lock,
  Sun,
  Moon,
  AlertCircle,
  Zap,
  Layers,
  Mail,
} from 'lucide-react';
import { AuthSession, Meter } from '../types';
import {
  createFirebaseAuthSession,
  signInAdminWithEmailPassword,
} from '../services/firestoreService';
import { AnimatedGridBackdrop } from './AnimatedGridBackdrop';
import { EASE_OUT_EXPO } from './MotionPrimitives';
import { EnerStryxMark, EnerStryxWordmark } from './EnerStryxLogo';
import { InteractiveHoverButton } from './InteractiveHoverButton';
import { PWAInstallButton } from './PWAInstallButton';

interface LoginPortalProps {
  meters: Meter[];
  currentDataset: 'default' | 'us_cities' | 'sgcc';
  onSwitchDataset: (dataset: 'default' | 'us_cities' | 'sgcc') => Promise<void>;
  onAuthenticated: (session: AuthSession) => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  isLoadingData: boolean;
  sessionNotice?: string | null;
  onClearSessionNotice?: () => void;
}

export const LoginPortal: React.FC<LoginPortalProps> = ({
  meters,
  currentDataset,
  onSwitchDataset,
  onAuthenticated,
  theme,
  onToggleTheme,
  isLoadingData,
  sessionNotice = null,
  onClearSessionNotice,
}) => {
  const [loginMode, setLoginMode] = useState<'user' | 'admin'>('user');
  const isAdminMode = loginMode === 'admin';

  // Admin Login State (Email & Password only)
  const [adminEmail, setAdminEmail] = useState<string>('');
  const [adminPassword, setAdminPassword] = useState<string>('');

  // Consumer Login State (Meter ID & PIN)
  const [meterIdInput, setMeterIdInput] = useState<string>('');
  const [consumerPin, setConsumerPin] = useState<string>('1234');

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const switchRole = (mode: 'user' | 'admin') => {
    setLoginMode(mode);
    setErrorMsg(null);
  };

  const handleAdminSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    onClearSessionNotice?.();

    if (!adminEmail.trim() || !adminPassword) {
      setErrorMsg('Enter your administrator email and password.');
      return;
    }

    setIsSubmitting(true);
    try {
      const session = await signInAdminWithEmailPassword(adminEmail, adminPassword);
      onAuthenticated(session);
    } catch (err: unknown) {
      console.error('Administrator authentication error:', err);
      const firebaseError = err as { code?: string; message?: string };
      const code = firebaseError?.code || '';

      if (code === 'auth/unauthorized-domain') {
        setErrorMsg(
          'Domain not authorized: Add "alan-varghese-git.github.io" to Authorized Domains in Firebase Authentication.'
        );
      } else if (code === 'auth/operation-not-allowed') {
        setErrorMsg('Email/Password sign-in is disabled in Firebase Authentication.');
      } else if (
        code === 'auth/invalid-credential' ||
        code === 'auth/user-not-found' ||
        code === 'auth/wrong-password'
      ) {
        setErrorMsg('Invalid email or password.');
      } else if (code === 'auth/too-many-requests') {
        setErrorMsg('Too many failed attempts. Please try again later.');
      } else if (code === 'auth/network-request-failed') {
        setErrorMsg('Network error. Check your internet connection.');
      } else {
        setErrorMsg(firebaseError?.message || 'Authentication failed.');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleConsumerSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    onClearSessionNotice?.();

    const trimmedMeterId = meterIdInput.trim().toUpperCase();
    if (!trimmedMeterId) {
      setErrorMsg('Enter your Smart Meter ID.');
      return;
    }

    const matchedMeter = meters.find((m) => m.id.toUpperCase() === trimmedMeterId);
    if (!matchedMeter) {
      setErrorMsg(`Meter ID "${trimmedMeterId}" not found in the selected grid network.`);
      return;
    }

    if (!consumerPin.trim()) {
      setErrorMsg('Enter your access PIN (default: 1234).');
      return;
    }

    setIsSubmitting(true);
    try {
      const session = await createFirebaseAuthSession({
        role: 'user',
        subjectId: matchedMeter.id,
        displayName: matchedMeter.consumerName,
        subtitle: `${matchedMeter.consumerAddress} · ${matchedMeter.transformerId}`,
        authMethod: 'consumer_meter',
      });
      onAuthenticated(session);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="relative min-h-screen bg-mystic-atmosphere text-slate-900 dark:text-slate-100 flex flex-col font-['Plus_Jakarta_Sans','Manrope',sans-serif] antialiased transition-colors duration-150 overflow-x-clip">
      <AnimatedGridBackdrop variant="hero" />

      {/* Minimal Safe-Area Fixed Top Bar (solid opaque fixed header prevents iOS 26 progressive top blur) */}
      <header className="fixed top-0 left-0 right-0 z-40 pt-safe px-safe bg-white dark:bg-[#060517] border-b border-slate-200/80 dark:border-white/[0.08]">
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.3, ease: EASE_OUT_EXPO }}
          className="max-w-5xl mx-auto px-4 sm:px-6 h-15 flex items-center justify-between gap-4"
        >
          <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
            <EnerStryxMark size="sm" />
            <EnerStryxWordmark size="sm" className="md:text-sm md:tracking-[0.12em]" />
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton />
            <motion.button
              type="button"
              whileHover={{ scale: 1.03 }}
              whileTap={{ scale: 0.96 }}
              onClick={onToggleTheme}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 md:px-3 md:py-1.5 rounded-lg text-[11px] md:text-xs font-medium tracking-[0.01em] bg-white/90 dark:bg-slate-900/90 hover:bg-slate-50 dark:hover:bg-slate-800 border border-slate-200/80 dark:border-white/10 text-slate-700 dark:text-slate-200 transition-colors cursor-pointer shadow-xs"
            >
              {theme === 'dark' ? (
                <>
                  <Sun className="w-3 h-3 md:w-3.5 md:h-3.5 text-fire-400" />
                  <span>Light</span>
                </>
              ) : (
                <>
                  <Moon className="w-3 h-3 md:w-3.5 md:h-3.5 text-slate-600" />
                  <span>Dark</span>
                </>
              )}
            </motion.button>
          </div>
        </motion.div>
      </header>
      <div className="h-safe-header-login shrink-0" aria-hidden="true" />

      {/* Main Centered Curved Dual-Slider Login Stage */}
      <main className="relative z-10 flex-1 w-full px-4 sm:px-6 py-8 sm:py-10 flex items-center justify-center">
        {/* Soft ENER STRYX Atmospheric Glow Behind Slider Card */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[360px] sm:w-[640px] h-[360px] sm:h-[440px] rounded-full opacity-35 dark:opacity-28 blur-3xl"
          style={{
            background:
              'radial-gradient(circle at 40% 45%, rgba(208, 91, 55, 0.36), rgba(169, 124, 248, 0.22) 55%, transparent 78%)',
          }}
        />

        <motion.div
          initial={{ opacity: 0, y: 18, scale: 0.985 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: 0.45, ease: EASE_OUT_EXPO }}
          className={`ener-auth-shell ${
            isAdminMode ? 'is-admin' : ''
          } w-full max-w-[430px] md:max-w-[790px] bg-white/95 dark:bg-slate-900/92 backdrop-blur-2xl border border-slate-200/85 dark:border-white/[0.08] shadow-[0_24px_64px_-20px_rgba(6,5,23,0.22)] dark:shadow-[0_30px_76px_-18px_rgba(0,0,0,0.82)]`}
        >
          {/* Mobile Curved Header Banner (shown only < 768px) */}
          <div
            className="md:hidden relative px-6 pt-5 pb-6 text-center text-white overflow-hidden"
            style={{
              background:
                'linear-gradient(135deg, #171633 0%, #652a19 38%, #b84826 74%, #e37956 100%)',
              borderRadius: '0 0 42px 42px',
            }}
          >
            <div className="flex flex-col items-center gap-2 mb-3.5">
              <EnerStryxMark size="md" />
              <EnerStryxWordmark size="sm" animated={false} onDarkSurface />
            </div>

            <div className="inline-grid grid-cols-2 gap-1 p-1 rounded-full bg-black/25 border border-white/15 backdrop-blur-md">
              <button
                type="button"
                onClick={() => switchRole('user')}
                className={`px-3.5 py-1.5 rounded-full text-[11px] font-semibold tracking-[0.015em] flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                  !isAdminMode
                    ? 'bg-white text-slate-950 shadow-xs'
                    : 'text-white/80 hover:text-white'
                }`}
              >
                <UserCheck className="w-3 h-3" />
                <span>Consumer</span>
              </button>
              <button
                type="button"
                onClick={() => switchRole('admin')}
                className={`px-3.5 py-1.5 rounded-full text-[11px] font-semibold tracking-[0.015em] flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                  isAdminMode
                    ? 'bg-white text-slate-950 shadow-xs'
                    : 'text-white/80 hover:text-white'
                }`}
              >
                <Shield className="w-3 h-3" />
                <span>Admin</span>
              </button>
            </div>
          </div>

          {/* LEFT PANE (Desktop) / Active Tab (Mobile): CONSUMER LOGIN */}
          <div
            className={`ener-auth-form-pane ener-auth-consumer ${
              isAdminMode ? 'hidden md:flex' : 'flex'
            } flex-col justify-center px-6 sm:px-9 py-6 md:py-9`}
          >
            <form onSubmit={handleConsumerSubmit} className="w-full space-y-3.5 md:space-y-4">
              <div className="text-center md:text-left space-y-1 mb-2">
                <div className="inline-flex items-center gap-1.5 text-[9.5px] md:text-[11px] font-semibold uppercase tracking-[0.16em] text-fire-600 dark:text-fire-400">
                  <UserCheck className="w-3 h-3 md:w-3.5 md:h-3.5" />
                  <span>Consumer Access</span>
                </div>
                <h1 className="font-['Space_Grotesk','Plus_Jakarta_Sans',sans-serif] text-[19px] md:text-2xl font-semibold tracking-[-0.025em] text-slate-900 dark:text-white">
                  Consumer Sign In
                </h1>
              </div>

              <AnimatePresence>
                {sessionNotice && !errorMsg && !isAdminMode && (
                  <motion.div
                    key="consumer-session-notice"
                    initial={{ opacity: 0, y: -6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={{ duration: 0.18, ease: EASE_OUT_EXPO }}
                    role="status"
                    className="p-2.5 md:p-3 rounded-xl bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800/80 text-amber-900 dark:text-amber-200 flex items-center gap-2 text-[11px] md:text-xs"
                  >
                    <AlertCircle className="w-3.5 h-3.5 md:w-4 md:h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                    <span>{sessionNotice}</span>
                  </motion.div>
                )}
                {errorMsg && !isAdminMode && (
                  <motion.div
                    key="consumer-error"
                    initial={{ opacity: 0, y: -6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={{ duration: 0.18, ease: EASE_OUT_EXPO }}
                    className="p-2.5 md:p-3 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800/80 text-rose-800 dark:text-rose-200 flex items-center gap-2 text-[11px] md:text-xs"
                  >
                    <AlertCircle className="w-3.5 h-3.5 md:w-4 md:h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                    <span>{errorMsg}</span>
                  </motion.div>
                )}
              </AnimatePresence>

              <div>
                <label className="block text-[9.5px] md:text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-500 dark:text-slate-400 mb-1.5">
                  Grid Network
                </label>
                <div className="relative">
                  <Layers className="w-3.5 h-3.5 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <select
                    value={currentDataset}
                    onChange={(e) => {
                      onSwitchDataset(e.target.value as 'default' | 'us_cities' | 'sgcc');
                      setErrorMsg(null);
                    }}
                    disabled={isLoadingData}
                    className="w-full min-h-[38px] md:min-h-[42px] bg-slate-100/90 dark:bg-slate-950/75 border border-slate-200/90 dark:border-white/10 rounded-xl pl-9 pr-8 py-2 text-[12px] md:text-xs font-medium tracking-[-0.005em] text-slate-900 dark:text-white focus:outline-none focus:border-fire-500 focus:ring-2 focus:ring-fire-500/20 cursor-pointer disabled:opacity-60 transition-all"
                  >
                    <option value="sgcc">SGCC State Grid (28 Meters)</option>
                    <option value="us_cities">US Metro Grid (30 Meters)</option>
                    <option value="default">Greenwood Municipal (12 Meters)</option>
                  </select>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-[9.5px] md:text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-500 dark:text-slate-400">
                    Smart Meter ID
                  </label>
                  {meters.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setMeterIdInput(meters[0].id)}
                      className="text-[10px] md:text-[11px] text-fire-600 dark:text-fire-400 hover:underline font-mono font-medium tracking-[0.02em] cursor-pointer"
                    >
                      Use {meters[0].id}
                    </button>
                  )}
                </div>
                <div className="relative">
                  <Zap className="w-3.5 h-3.5 text-fire-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    required
                    value={meterIdInput}
                    onChange={(e) => {
                      setMeterIdInput(e.target.value);
                      if (errorMsg) setErrorMsg(null);
                    }}
                    placeholder={
                      currentDataset === 'sgcc'
                        ? 'SGCC-SHA-101'
                        : currentDataset === 'us_cities'
                        ? 'US-ATX-101'
                        : 'MTR-1001'
                    }
                    className="w-full min-h-[38px] md:min-h-[42px] bg-slate-100/90 dark:bg-slate-950/75 border border-slate-200/90 dark:border-white/10 rounded-xl pl-9 pr-3.5 py-2 text-[12px] md:text-xs font-mono font-semibold tracking-[0.04em] uppercase text-slate-900 dark:text-white placeholder:font-normal placeholder:text-slate-400 placeholder:normal-case focus:outline-none focus:border-fire-500 focus:ring-2 focus:ring-fire-500/20 transition-all"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[9.5px] md:text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-500 dark:text-slate-400 mb-1.5">
                  Access PIN
                </label>
                <div className="relative">
                  <Lock className="w-3.5 h-3.5 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="password"
                    required
                    value={consumerPin}
                    onChange={(e) => {
                      setConsumerPin(e.target.value);
                      if (errorMsg) setErrorMsg(null);
                    }}
                    placeholder="1234"
                    className="w-full min-h-[38px] md:min-h-[42px] bg-slate-100/90 dark:bg-slate-950/75 border border-slate-200/90 dark:border-white/10 rounded-xl pl-9 pr-3.5 py-2 text-[12px] md:text-xs font-mono tracking-[0.02em] text-slate-900 dark:text-white focus:outline-none focus:border-fire-500 focus:ring-2 focus:ring-fire-500/20 transition-all"
                  />
                </div>
              </div>

              <div className="flex justify-center pt-2">
                <InteractiveHoverButton
                  type="submit"
                  disabled={isSubmitting}
                  className="min-w-[148px] md:min-w-[172px] min-h-[39px] md:min-h-[44px]"
                >
                  {isSubmitting && !isAdminMode ? 'Signing In...' : 'Sign In'}
                </InteractiveHoverButton>
              </div>
            </form>
          </div>

          {/* RIGHT PANE (Desktop) / Active Tab (Mobile): ADMINISTRATOR LOGIN */}
          <div
            className={`ener-auth-form-pane ener-auth-admin ${
              isAdminMode ? 'flex' : 'hidden md:flex'
            } flex-col justify-center px-6 sm:px-9 py-6 md:py-9`}
          >
            <form onSubmit={handleAdminSignIn} className="w-full space-y-3.5 md:space-y-4">
              <div className="text-center md:text-left space-y-1 mb-2">
                <div className="inline-flex items-center gap-1.5 text-[9.5px] md:text-[11px] font-semibold uppercase tracking-[0.16em] text-fire-600 dark:text-fire-400">
                  <Shield className="w-3 h-3 md:w-3.5 md:h-3.5" />
                  <span>Operator Access</span>
                </div>
                <h1 className="font-['Space_Grotesk','Plus_Jakarta_Sans',sans-serif] text-[19px] md:text-2xl font-semibold tracking-[-0.025em] text-slate-900 dark:text-white">
                  Admin Sign In
                </h1>
              </div>

              <AnimatePresence>
                {sessionNotice && !errorMsg && isAdminMode && (
                  <motion.div
                    key="admin-session-notice"
                    initial={{ opacity: 0, y: -6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={{ duration: 0.18, ease: EASE_OUT_EXPO }}
                    role="status"
                    className="p-2.5 md:p-3 rounded-xl bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800/80 text-amber-900 dark:text-amber-200 flex items-center gap-2 text-[11px] md:text-xs"
                  >
                    <AlertCircle className="w-3.5 h-3.5 md:w-4 md:h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                    <span>{sessionNotice}</span>
                  </motion.div>
                )}
                {errorMsg && isAdminMode && (
                  <motion.div
                    key="admin-error"
                    initial={{ opacity: 0, y: -6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={{ duration: 0.18, ease: EASE_OUT_EXPO }}
                    className="p-2.5 md:p-3 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800/80 text-rose-800 dark:text-rose-200 flex items-center gap-2 text-[11px] md:text-xs"
                  >
                    <AlertCircle className="w-3.5 h-3.5 md:w-4 md:h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                    <span>{errorMsg}</span>
                  </motion.div>
                )}
              </AnimatePresence>

              <div>
                <label className="block text-[9.5px] md:text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-500 dark:text-slate-400 mb-1.5">
                  Email
                </label>
                <div className="relative">
                  <Mail className="w-3.5 h-3.5 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="email"
                    required
                    value={adminEmail}
                    onChange={(e) => setAdminEmail(e.target.value)}
                    placeholder="admin@example.com"
                    className="w-full min-h-[38px] md:min-h-[42px] bg-slate-100/90 dark:bg-slate-950/75 border border-slate-200/90 dark:border-white/10 rounded-xl pl-9 pr-3.5 py-2 text-[12px] md:text-xs font-mono tracking-[0.02em] text-slate-900 dark:text-white focus:outline-none focus:border-fire-500 focus:ring-2 focus:ring-fire-500/20 transition-all"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[9.5px] md:text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-500 dark:text-slate-400 mb-1.5">
                  Password
                </label>
                <div className="relative">
                  <Lock className="w-3.5 h-3.5 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="password"
                    required
                    value={adminPassword}
                    onChange={(e) => setAdminPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full min-h-[38px] md:min-h-[42px] bg-slate-100/90 dark:bg-slate-950/75 border border-slate-200/90 dark:border-white/10 rounded-xl pl-9 pr-3.5 py-2 text-[12px] md:text-xs font-mono tracking-[0.02em] text-slate-900 dark:text-white focus:outline-none focus:border-fire-500 focus:ring-2 focus:ring-fire-500/20 transition-all"
                  />
                </div>
              </div>

              <div className="flex justify-center pt-2">
                <InteractiveHoverButton
                  type="submit"
                  disabled={isSubmitting}
                  className="min-w-[148px] md:min-w-[172px] min-h-[39px] md:min-h-[44px]"
                >
                  {isSubmitting && isAdminMode ? 'Signing In...' : 'Sign In'}
                </InteractiveHoverButton>
              </div>
            </form>
          </div>

          {/* DESKTOP CURVED SLIDING TOGGLE OVERLAY (Consumer <-> Admin) */}
          <div className="hidden md:block ener-toggle-container">
            <div className="ener-toggle-track">
              {/* Subtle Radial Specular Highlight Inside Curved Overlay */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 opacity-30"
                style={{
                  background:
                    'radial-gradient(circle at 70% 25%, rgba(253, 204, 146, 0.55), transparent 55%)',
                }}
              />

              {/* Left Panel — Shown when Admin Login is active on the right */}
              <div className="ener-toggle-panel ener-toggle-left">
                <div className="flex flex-col items-center gap-2.5 mb-5">
                  <EnerStryxMark size="hero" />
                  <EnerStryxWordmark size="md" animated={false} onDarkSurface />
                </div>
                <h2 className="font-['Space_Grotesk','Plus_Jakarta_Sans',sans-serif] text-xl font-semibold tracking-[-0.02em] text-white">
                  Consumer Portal
                </h2>
                <p className="text-xs text-white/80 mt-2 mb-6 max-w-[230px] leading-relaxed">
                  Switch here to sign in with your Smart Meter ID and PIN.
                </p>
                <button
                  type="button"
                  onClick={() => switchRole('user')}
                  className="px-7 py-2.5 rounded-full border border-white/85 text-white text-xs font-semibold uppercase tracking-[0.12em] hover:bg-white hover:text-slate-950 transition-all duration-200 cursor-pointer inline-flex items-center gap-2"
                >
                  <UserCheck className="w-3.5 h-3.5" />
                  <span>Consumer Login</span>
                </button>
              </div>

              {/* Right Panel — Shown when Consumer Login is active on the left */}
              <div className="ener-toggle-panel ener-toggle-right">
                <div className="flex flex-col items-center gap-2.5 mb-5">
                  <EnerStryxMark size="hero" />
                  <EnerStryxWordmark size="md" animated={false} onDarkSurface />
                </div>
                <h2 className="font-['Space_Grotesk','Plus_Jakarta_Sans',sans-serif] text-xl font-semibold tracking-[-0.02em] text-white">
                  Admin Console
                </h2>
                <p className="text-xs text-white/80 mt-2 mb-6 max-w-[230px] leading-relaxed">
                  Switch here to sign in with your administrator credentials.
                </p>
                <button
                  type="button"
                  onClick={() => switchRole('admin')}
                  className="px-7 py-2.5 rounded-full border border-white/85 text-white text-xs font-semibold uppercase tracking-[0.12em] hover:bg-white hover:text-slate-950 transition-all duration-200 cursor-pointer inline-flex items-center gap-2"
                >
                  <Shield className="w-3.5 h-3.5" />
                  <span>Admin Login</span>
                </button>
              </div>
            </div>
          </div>
        </motion.div>
      </main>
    </div>
  );
};
