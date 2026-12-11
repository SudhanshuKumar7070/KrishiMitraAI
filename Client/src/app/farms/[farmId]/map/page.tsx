import { AppShell } from '@/components/AppShell';
import { BoundaryMappingWorkspace } from '@/features/mapping/BoundaryMappingWorkspace';

export default function FarmMappingPage({ params }: { params: { farmId: string } }) {
  return (
    <AppShell fullBleed>
      <BoundaryMappingWorkspace farmId={params.farmId} />
    </AppShell>
  );
}

