'use client';

import React from 'react';
import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';

const STEPS = [
  { number: 1, title: 'Farm Information', subtitle: 'Name & optional notes' },
  { number: 2, title: 'Map Your Farm', subtitle: 'GPS & polygon boundary' },
  { number: 3, title: 'Review & Confirm', subtitle: 'Verify area & confirm' },
];

export function CreateFarmStepper({ currentStep }: { currentStep: 1 | 2 | 3 }) {
  return (
    <nav aria-label="Farm setup progress" className="rounded-2xl border border-border-warm bg-white p-4">
      <ol className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {STEPS.map((step) => {
          const isComplete = step.number < currentStep;
          const isActive = step.number === currentStep;
          return (
            <li
              key={step.number}
              className={cn(
                'flex items-center gap-3 rounded-xl px-3 py-2 transition-colors',
                isActive && 'bg-brand-tint/70',
                !isActive && 'opacity-85'
              )}
            >
              <div
                className={cn(
                  'flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold',
                  isComplete && 'bg-brand-primary text-white',
                  isActive && 'bg-brand-primary text-white',
                  !isComplete && !isActive && 'border border-border-warm bg-surface-canvas text-ink-muted'
                )}
              >
                {isComplete ? <Check className="h-3.5 w-3.5" /> : step.number}
              </div>
              <div className="min-w-0">
                <p
                  className={cn(
                    'text-xs font-semibold truncate',
                    isActive ? 'text-brand-primary' : 'text-ink-primary'
                  )}
                >
                  {step.title}
                </p>
                <p className="text-[11px] text-ink-muted truncate">{step.subtitle}</p>
              </div>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
