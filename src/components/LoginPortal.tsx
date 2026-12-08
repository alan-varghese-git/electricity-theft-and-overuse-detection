import React, { useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Shield,
  UserCheck,
  Lock,
  ArrowRight,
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
import { DiaTextReveal } from './DiaTextReveal';
import { BorderBeam } from './BorderBeam';

interface LoginPortalProps {
  meters: Meter[];
  currentDataset: 'default' | 'us_cities' | 'sgcc';
  onSwitchDataset: (dataset: 'default' | 'us_cities' | 'sgcc') => Promise<void>;
  onAuthenticated: (session: AuthSession) => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  isLoadingData: boolean;
}

export const LoginPortal: React.FC<LoginPortalProps> = ({
  meters,
  currentDataset,
  onSwitchDataset,
  onAuthenticated,
  theme,
  onToggleTheme,
  isLoadingData,
}) => {
  const [loginMode, setLoginMode] = useState<'user' | 'admin'>('user');

  // Admin Login State (Email & Password only)
  const [adminEmail, setAdminEmail] = useState<string>('');
  const [adminPassword, setAdminPassword] = useState<string>('');

  // Consumer Login State (Meter ID & PIN)
  const [meterIdInput, setMeterIdInput] = useState<string>('');
  const [consumerPin, setConsumerPin] = useState<string>('1234');

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleAdminSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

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
    <div className="relative min-h-screen bg-mystic-atmosphere text-slate-900 dark:text-slate-100 flex flex-col font-sans transition-colors duration-150 overflow-x-clip">
      <AnimatedGridBackdrop variant="hero" />

      {/* Minimal Top Bar */}
      <header className="sticky top-0 z-30 pt-safe px-safe bg-white/90 dark:bg-slate-950/80 backdrop-blur-xl border-b border-slate-200/70 dark:border-white/[0.06]">
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.3, ease: EASE_OUT_EXPO }}
          className="max-w-5xl mx-auto px-4 sm:px-6 h-15 flex items-center justify-between gap-4"
        >
          <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
            <motion.svg
              whileHover={{ scale: 1.06 }}
              transition={{ duration: 0.18, ease: EASE_OUT_EXPO }}
              width="32"
              height="32"
              viewBox="0 0 36 36"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
              className="shrink-0 drop-shadow-xs"
              aria-hidden="true"
            >
              <rect width="36" height="36" rx="8" fill="#060517" />
              <path
                d="M18 4.5L29.5 10.8V25.2L18 31.5L6.5 25.2V10.8L18 4.5Z"
                stroke="#292849"
                strokeWidth="1.2"
                fill="#171633"
              />
              <path
                d="M9.5 22.5C12 20.2 14.5 24.8 17 22.5C19.5 20.2 22 24.8 26.5 22.5"
                stroke="#E37956"
                strokeWidth="1.8"
                strokeLinecap="round"
                opacity="0.75"
              />
              <path
                d="M19.8 8.5L12.5 18.2H17.6L16.2 26.5L23.5 16.8H18.4L19.8 8.5Z"
                fill="#D05B37"
                className="animate-bolt-surge"
              />
            </motion.svg>
            <DiaTextReveal
              className="text-base font-bold tracking-tight"
              text="VoltWatch"
              colors={['#A97CF8', '#F38CB8', '#FDCC92']}
              duration={1.5}
            />
          </div>

          <motion.button
            type="button"
            whileHover={{ scale: 1.03 }}
            whileTap={{ scale: 0.96 }}
            onClick={onToggleTheme}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white/90 dark:bg-slate-900/90 hover:bg-slate-50 dark:hover:bg-slate-800 border border-slate-200/80 dark:border-white/10 text-slate-700 dark:text-slate-200 transition-colors cursor-pointer shadow-xs"
          >
            {theme === 'dark' ? (
              <>
                <Sun className="w-3.5 h-3.5 text-fire-400" />
                <span>Light</span>
              </>
            ) : (
              <>
                <Moon className="w-3.5 h-3.5 text-slate-600" />
                <span>Dark</span>
              </>
            )}
          </motion.button>
        </motion.div>
      </header>

      {/* Premium Centered Login Stage */}
      <main className="relative z-10 flex-1 w-full px-4 sm:px-6 py-10 flex items-center justify-center">
        {/* Ambient Luxury Aura Behind Card */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[340px] sm:w-[460px] h-[340px] sm:h-[460px] rounded-full opacity-40 dark:opacity-30 blur-3xl"
          style={{
            background:
              'radial-gradient(circle at 35% 30%, rgba(169, 124, 248, 0.35), rgba(208, 91, 55, 0.25) 55%, transparent 75%)',
          }}
        />

        <motion.div
          initial={{ opacity: 0, y: 18, scale: 0.985 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: 0.45, ease: EASE_OUT_EXPO }}
          className="relative overflow-hidden bg-white/95 dark:bg-slate-900/90 backdrop-blur-2xl border border-slate-200/85 dark:border-white/[0.08] rounded-2xl p-6 sm:p-8 max-w-[410px] w-full shadow-[0_24px_60px_-20px_rgba(6,5,23,0.18)] dark:shadow-[0_28px_70px_-18px_rgba(0,0,0,0.75)] space-y-6"
        >
          {/* Subtle Top Specular Hairline */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-6 top-0 h-px bg-gradient-to-r from-transparent via-white/70 dark:via-white/25 to-transparent"
          />

          {/* Centered Brand Mark & DiaTextReveal Title */}
          <div className="flex flex-col items-center text-center space-y-2.5 pt-1">
            <div className="relative p-2.5 rounded-2xl bg-slate-950 dark:bg-slate-950/95 border border-slate-800/80 shadow-[0_8px_24px_-6px_rgba(208,91,55,0.45)]">
              <svg
                width="30"
                height="30"
                viewBox="0 0 36 36"
                fill="none"
                xmlns="http://www.w3.org/2000/svg"
                aria-hidden="true"
              >
                <path
                  d="M18 3.5L30.5 10.4V25.6L18 32.5L5.5 25.6V10.4L18 3.5Z"
                  stroke="#3b3968"
                  strokeWidth="1.2"
                  fill="#171633"
                />
                <path
                  d="M9.5 22.5C12 20.2 14.5 24.8 17 22.5C19.5 20.2 22 24.8 26.5 22.5"
                  stroke="#E37956"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  opacity="0.8"
                />
                <path
                  d="M19.8 8.2L12.5 18.2H17.6L16.2 26.8L23.5 16.8H18.4L19.8 8.2Z"
                  fill="#D05B37"
                  className="animate-bolt-surge"
                />
              </svg>
            </div>
            <h1 className="text-2xl sm:text-[26px] font-bold tracking-tight">
              <DiaTextReveal
                text="VoltWatch"
                colors={['#A97CF8', '#F38CB8', '#FDCC92']}
                duration={1.5}
                delay={0.08}
              />
            </h1>
          </div>

          {/* Premium Segmented Role Switcher */}
          <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100/90 dark:bg-slate-950/80 border border-slate-200/70 dark:border-white/[0.06]">
            {([
              { id: 'user', label: 'Consumer', icon: UserCheck },
              { id: 'admin', label: 'Administrator', icon: Shield },
            ] as const).map((tab) => {
              const Icon = tab.icon;
              const isActive = loginMode === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setLoginMode(tab.id);
                    setErrorMsg(null);
                  }}
                  className={`relative min-h-[40px] px-3 py-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                    isActive
                      ? 'text-slate-900 dark:text-white'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {isActive && (
                    <motion.span
                      layoutId="loginRoleTab"
                      transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                      className="absolute inset-0 bg-white dark:bg-slate-800/95 border border-slate-200/80 dark:border-white/10 rounded-lg shadow-xs"
                    />
                  )}
                  <Icon
                    className={`w-3.5 h-3.5 relative z-10 transition-colors ${
                      isActive ? 'text-fire-500 dark:text-fire-400' : ''
                    }`}
                  />
                  <span className="relative z-10">{tab.label}</span>
                </button>
              );
            })}
          </div>

          <AnimatePresence>
            {errorMsg && (
              <motion.div
                key="login-error"
                initial={{ opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.18, ease: EASE_OUT_EXPO }}
                className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800/80 text-rose-800 dark:text-rose-200 flex items-center gap-2 text-xs"
              >
                <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                <span>{errorMsg}</span>
              </motion.div>
            )}
          </AnimatePresence>

          <AnimatePresence mode="wait">
            {loginMode === 'user' ? (
              <motion.form
                key="consumer-form"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.22, ease: EASE_OUT_EXPO }}
                onSubmit={handleConsumerSubmit}
                className="space-y-4"
              >
                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5">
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
                      className="w-full min-h-[44px] bg-slate-50/90 dark:bg-slate-950/75 border border-slate-200 dark:border-white/10 rounded-xl pl-9 pr-8 py-2.5 text-base sm:text-xs font-medium text-slate-900 dark:text-white focus:outline-none focus:border-fire-500 focus:ring-2 focus:ring-fire-500/20 cursor-pointer disabled:opacity-60 transition-all"
                    >
                      <option value="sgcc">SGCC State Grid (28 Meters)</option>
                      <option value="us_cities">US Metro Grid (30 Meters)</option>
                      <option value="default">Greenwood Municipal (12 Meters)</option>
                    </select>
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Smart Meter ID
                    </label>
                    {meters.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setMeterIdInput(meters[0].id)}
                        className="text-[11px] text-fire-600 dark:text-fire-400 hover:underline font-mono font-semibold cursor-pointer"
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
                      className="w-full min-h-[44px] bg-slate-50/90 dark:bg-slate-950/75 border border-slate-200 dark:border-white/10 rounded-xl pl-9 pr-3.5 py-2.5 text-base sm:text-xs font-mono font-bold uppercase text-slate-900 dark:text-white placeholder:font-normal placeholder:text-slate-400 placeholder:normal-case focus:outline-none focus:border-fire-500 focus:ring-2 focus:ring-fire-500/20 transition-all"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5">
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
                      className="w-full min-h-[44px] bg-slate-50/90 dark:bg-slate-950/75 border border-slate-200 dark:border-white/10 rounded-xl pl-9 pr-3.5 py-2.5 text-base sm:text-xs font-mono text-slate-900 dark:text-white focus:outline-none focus:border-fire-500 focus:ring-2 focus:ring-fire-500/20 transition-all"
                    />
                  </div>
                </div>

                <motion.button
                  type="submit"
                  disabled={isSubmitting}
                  whileHover={{ scale: 1.01 }}
                  whileTap={{ scale: 0.985 }}
                  transition={{ duration: 0.14 }}
                  className="group relative overflow-hidden w-full min-h-[46px] py-3 px-4 rounded-xl text-sm sm:text-xs font-semibold bg-gradient-to-r from-fire-500 via-fire-500 to-fire-600 hover:from-fire-500 hover:to-fire-700 text-white flex items-center justify-center gap-2 transition-all disabled:opacity-50 cursor-pointer shadow-[0_10px_24px_-8px_rgba(208,91,55,0.65)] mt-2"
                >
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 -translate-x-full group-hover:translate-x-full transition-transform duration-700 bg-gradient-to-r from-transparent via-white/25 to-transparent"
                  />
                  <span className="relative z-10">{isSubmitting ? 'Signing In...' : 'Sign In'}</span>
                  <ArrowRight className="w-4 h-4 relative z-10 transition-transform group-hover:translate-x-0.5" />
                </motion.button>
              </motion.form>
            ) : (
              <motion.form
                key="admin-form"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.22, ease: EASE_OUT_EXPO }}
                onSubmit={handleAdminSignIn}
                className="space-y-4"
              >
                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5">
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
                      className="w-full min-h-[44px] bg-slate-50/90 dark:bg-slate-950/75 border border-slate-200 dark:border-white/10 rounded-xl pl-9 pr-3.5 py-2.5 text-base sm:text-xs font-mono text-slate-900 dark:text-white focus:outline-none focus:border-fire-500 focus:ring-2 focus:ring-fire-500/20 transition-all"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5">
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
                      className="w-full min-h-[44px] bg-slate-50/90 dark:bg-slate-950/75 border border-slate-200 dark:border-white/10 rounded-xl pl-9 pr-3.5 py-2.5 text-base sm:text-xs font-mono text-slate-900 dark:text-white focus:outline-none focus:border-fire-500 focus:ring-2 focus:ring-fire-500/20 transition-all"
                    />
                  </div>
                </div>

                <motion.button
                  type="submit"
                  disabled={isSubmitting}
                  whileHover={{ scale: 1.01 }}
                  whileTap={{ scale: 0.985 }}
                  transition={{ duration: 0.14 }}
                  className="group relative overflow-hidden w-full min-h-[46px] py-3 px-4 rounded-xl text-sm sm:text-xs font-semibold bg-gradient-to-r from-fire-500 via-fire-500 to-fire-600 hover:from-fire-500 hover:to-fire-700 text-white flex items-center justify-center gap-2 transition-all disabled:opacity-50 cursor-pointer shadow-[0_10px_24px_-8px_rgba(208,91,55,0.65)] mt-2"
                >
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 -translate-x-full group-hover:translate-x-full transition-transform duration-700 bg-gradient-to-r from-transparent via-white/25 to-transparent"
                  />
                  <span className="relative z-10">{isSubmitting ? 'Signing In...' : 'Sign In'}</span>
                  <ArrowRight className="w-4 h-4 relative z-10 transition-transform group-hover:translate-x-0.5" />
                </motion.button>
              </motion.form>
            )}
          </AnimatePresence>

          {/* Dual Opposite Magic UI BorderBeams */}
          <BorderBeam
            duration={8}
            size={120}
            borderWidth={1.6}
            colorFrom="#A97CF8"
            colorTo="#F38CB8"
          />
          <BorderBeam
            duration={8}
            delay={4}
            size={120}
            borderWidth={1.6}
            colorFrom="#FDCC92"
            colorTo="#D05B37"
          />
        </motion.div>
      </main>
    </div>
  );
};
