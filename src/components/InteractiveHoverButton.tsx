import React from 'react';
import { ArrowRight } from 'lucide-react';

export interface InteractiveHoverButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  children: React.ReactNode;
}

export const InteractiveHoverButton = React.forwardRef<
  HTMLButtonElement,
  InteractiveHoverButtonProps
>(({ children, className = '', disabled, ...props }, ref) => {
  return (
    <button
      ref={ref}
      disabled={disabled}
      className={`group relative inline-flex w-auto cursor-pointer items-center justify-center overflow-hidden rounded-full border border-slate-300/90 dark:border-white/15 bg-white dark:bg-slate-950/90 px-6 py-2.5 md:px-8 md:py-3 text-center text-[12px] md:text-xs font-semibold tracking-[0.015em] text-slate-900 dark:text-white shadow-xs transition-colors duration-300 hover:border-fire-500 disabled:pointer-events-none disabled:opacity-50 ${className}`}
      {...props}
    >
      {/* Resting label + expanding Chilean Fire accent dot */}
      <div className="flex items-center justify-center gap-2 md:gap-2.5">
        <div
          aria-hidden="true"
          className="h-1.5 w-1.5 md:h-2 md:w-2 rounded-full bg-fire-500 transition-all duration-300 ease-out group-hover:scale-[100.8]"
        />
        <span className="inline-block transition-all duration-300 ease-out group-hover:translate-x-12 group-hover:opacity-0">
          {children}
        </span>
      </div>

      {/* Hover state sliding label + arrow */}
      <div
        aria-hidden="true"
        className="absolute inset-0 z-10 flex h-full w-full translate-x-12 items-center justify-center gap-2 text-white opacity-0 transition-all duration-300 ease-out group-hover:translate-x-0 group-hover:opacity-100"
      >
        <span>{children}</span>
        <ArrowRight className="w-4 h-4" />
      </div>
    </button>
  );
});

InteractiveHoverButton.displayName = 'InteractiveHoverButton';
