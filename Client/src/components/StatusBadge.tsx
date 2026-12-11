import React from 'react';
import { Badge, type BadgeProps } from '@/components/ui/badge';

const STATUS_CONFIG: Record<string, { label: string; variant: BadgeProps['variant'] }> = {
  active: { label: 'Active', variant: 'success' },
  confirmed: { label: 'Confirmed', variant: 'success' },
  completed: { label: 'Completed', variant: 'success' },
  complete: { label: 'Complete', variant: 'success' },
  ready: { label: 'Ready', variant: 'success' },
  valid: { label: 'Valid', variant: 'success' },
  draft: { label: 'Draft', variant: 'secondary' },
  queued: { label: 'Queued', variant: 'warning' },
  processing: { label: 'Processing', variant: 'warning' },
  running: { label: 'Running', variant: 'warning' },
  partial: { label: 'Partial', variant: 'warning' },
  partial_success: { label: 'Partial Success', variant: 'warning' },
  unavailable: { label: 'Not Ready', variant: 'secondary' },
  insufficient_data: { label: 'Needs Data', variant: 'warning' },
  insufficient_evidence: { label: 'Needs Data', variant: 'warning' },
  stale: { label: 'Stale', variant: 'warning' },
  superseded: { label: 'Previous', variant: 'secondary' },
  failed: { label: 'Failed', variant: 'destructive' },
  archived: { label: 'Archived', variant: 'secondary' },
};

export function StatusBadge({
  status,
  label,
}: {
  status?: string | null;
  label?: string;
}) {
  const key = String(status || 'unknown').toLowerCase();
  const cfg = STATUS_CONFIG[key] || {
    label: status ? String(status).replace(/_/g, ' ') : 'Unknown',
    variant: 'secondary' as const,
  };

  return (
    <Badge variant={cfg.variant} className="capitalize">
      {label || cfg.label}
    </Badge>
  );
}
