import { AppShell } from '@/components/AppShell';
import { BoundaryReviewWorkspace } from '@/features/mapping/BoundaryReviewWorkspace';

export default function BoundaryReviewPage({
  params,
}: {
  params: { farmId: string; boundaryId: string };
}) {
  return (
    <AppShell>
      <BoundaryReviewWorkspace farmId={params.farmId} boundaryId={params.boundaryId} />
    </AppShell>
  );
}

