import { AppShell } from '@/components/AppShell';
import { BaselineProcessingView } from '@/features/farms/BaselineProcessingView';

export default function BaselineProcessingPage({
  params,
}: {
  params: { farmId: string; jobId: string };
}) {
  return (
    <AppShell>
      <BaselineProcessingView farmId={params.farmId} jobId={params.jobId} />
    </AppShell>
  );
}

