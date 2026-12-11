import React from 'react';
import Link from 'next/link';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';

interface EmptyStateProps {
  icon?: React.ReactNode;
  title: string;
  description: string;
  actionLabel?: string;
  actionHref?: string;
  onAction?: () => void;
}

export function EmptyState({
  icon,
  title,
  description,
  actionLabel,
  actionHref,
  onAction,
}: EmptyStateProps) {
  return (
    <Card className="border-dashed">
      <CardContent className="flex flex-col items-center justify-center px-6 py-12 text-center">
        {icon && (
          <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-tint text-brand-primary">
            {icon}
          </div>
        )}
        <h3 className="font-heading text-base font-semibold text-ink-primary">{title}</h3>
        <p className="mt-1.5 max-w-md text-sm text-ink-secondary">{description}</p>
        {actionLabel && actionHref && (
          <Button asChild className="mt-5">
            <Link href={actionHref}>{actionLabel}</Link>
          </Button>
        )}
        {actionLabel && onAction && !actionHref && (
          <Button type="button" onClick={onAction} className="mt-5">
            {actionLabel}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
