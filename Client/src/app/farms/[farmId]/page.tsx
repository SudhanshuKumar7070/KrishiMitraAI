import { AppShell } from '@/components/AppShell';
import { FarmDetailsView } from '@/features/farms/FarmDetailsView';

export default function FarmDetailsPage({ params }: { params: { farmId: string } }) {
  return (
    <AppShell>
      <FarmDetailsView farmId={params.farmId} />
    </AppShell>
  );
}

