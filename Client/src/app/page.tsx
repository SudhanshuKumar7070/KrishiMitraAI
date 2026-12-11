import { AppShell } from '@/components/AppShell';
import { DashboardView } from '@/features/farms/DashboardView';

export default function DashboardPage() {
  return (
    <AppShell>
      <DashboardView />
    </AppShell>
  );
}

