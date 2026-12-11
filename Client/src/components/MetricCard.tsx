import React from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { cn } from '@/lib/utils';

interface MetricCardProps {
  label: string;
  value: string | number;
  sublabel?: string;
  icon?: React.ReactNode;
  className?: string;
}

export function MetricCard({
  label,
  value,
  sublabel,
  icon,
  className,
}: MetricCardProps) {
  return (
    <Card className={cn('transition-colors hover:border-brand-secondary/60', className)}>
      <CardContent className="p-5">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-medium uppercase tracking-wider text-ink-muted">
            {label}
          </p>
          {icon && (
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-tint text-brand-primary">
              {icon}
            </div>
          )}
        </div>
        <p className="mt-3 font-heading text-2xl font-semibold text-ink-primary tabular-nums">
          {value}
        </p>
        {sublabel && <p className="mt-1 text-xs text-ink-secondary">{sublabel}</p>}
      </CardContent>
    </Card>
  );
}
