'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  LayoutDashboard,
  LogOut,
  MapPin,
  PlusCircle,
  Sprout,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
} from 'lucide-react';
import { getAuthSession, type AuthUser } from '@/lib/authStorage';
import { authService } from '@/services/auth.service';
import { Sheet, SheetContent, SheetTrigger } from '@/components/ui/sheet';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface AppShellProps {
  children: React.ReactNode;
  fullBleed?: boolean;
}

const NAV_ITEMS = [
  { href: '/', label: 'Dashboard', icon: LayoutDashboard },
  { href: '/farms', label: 'My Farms', icon: MapPin },
  { href: '/farms/new', label: 'Create Farm', icon: PlusCircle },
];

export function AppShell({ children, fullBleed = false }: AppShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<AuthUser | null>(null);

  useEffect(() => {
    const session = getAuthSession();
    if (!session) {
      router.replace('/login');
      return;
    }
    setUser(session.user);
    setAuthReady(true);
  }, [router]);

  const handleLogout = async () => {
    await authService.logout();
    router.replace('/login');
  };

  const isActive = (href: string) => {
    if (href === '/') return pathname === '/';
    if (href === '/farms/new') return pathname === '/farms/new';
    return pathname === '/farms' || (pathname.startsWith('/farms/') && pathname !== '/farms/new');
  };

  const renderSidebarContent = (isCollapsed: boolean, isMobile = false) => (
    <div className="flex h-full flex-col justify-between bg-surface-card">
      <div>
        <div
          className={cn(
            'flex items-center border-b border-border-warm py-5',
            isCollapsed ? 'justify-center px-3' : 'justify-between px-5'
          )}
        >
          <Link
            href="/"
            onClick={() => isMobile && setMobileOpen(false)}
            className="flex items-center gap-3"
          >
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-primary text-white">
              <Sprout className="h-5 w-5" />
            </div>
            {!isCollapsed && (
              <div>
                <p className="font-heading text-base font-bold text-ink-primary leading-tight">
                  Krishimitra AI
                </p>
                <p className="text-[11px] font-medium text-ink-muted">
                  Permaculture Workspace
                </p>
              </div>
            )}
          </Link>
          {!isMobile && !isCollapsed && (
            <button
              type="button"
              onClick={() => setCollapsed(true)}
              aria-label="Collapse sidebar"
              className="rounded-lg p-1.5 text-ink-muted hover:bg-surface-subtle hover:text-ink-primary"
            >
              <PanelLeftClose className="h-4 w-4" />
            </button>
          )}
        </div>

        {!isMobile && isCollapsed && (
          <div className="flex justify-center pt-3">
            <button
              type="button"
              onClick={() => setCollapsed(false)}
              aria-label="Expand sidebar"
              className="rounded-lg p-2 text-ink-muted hover:bg-surface-subtle hover:text-ink-primary"
            >
              <PanelLeftOpen className="h-4 w-4" />
            </button>
          </div>
        )}

        <nav aria-label="Main navigation" className="space-y-1 px-3 py-4">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = isActive(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => isMobile && setMobileOpen(false)}
                title={isCollapsed ? item.label : undefined}
                className={cn(
                  'flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors',
                  isCollapsed && 'justify-center px-2',
                  active
                    ? 'bg-brand-primary text-white'
                    : 'text-ink-secondary hover:bg-surface-subtle hover:text-ink-primary'
                )}
              >
                <Icon className="h-4 w-4 shrink-0" />
                {!isCollapsed && <span>{item.label}</span>}
              </Link>
            );
          })}
        </nav>
      </div>

      <div className="border-t border-border-warm p-3">
        {!isCollapsed ? (
          <div className="rounded-xl border border-border-warm bg-surface-canvas p-3 space-y-2.5">
            <div className="min-w-0">
              <p className="truncate text-xs font-semibold text-ink-primary">
                {user?.name || 'Farmer'}
              </p>
              {user?.phone && (
                <p className="truncate text-[11px] text-ink-muted">{user.phone}</p>
              )}
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleLogout}
              className="w-full justify-start bg-white text-xs"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Log out</span>
            </Button>
          </div>
        ) : (
          <div className="flex justify-center">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={handleLogout}
              title="Log out"
              aria-label="Log out"
            >
              <LogOut className="h-4 w-4" />
            </Button>
          </div>
        )}
      </div>
    </div>
  );

  if (!authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-surface-canvas text-sm text-ink-secondary">
        Checking session...
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-surface-canvas">
      {/* Mobile / Tablet Top Bar */}
      <header className="sticky top-0 z-30 flex items-center justify-between border-b border-border-warm bg-surface-card px-4 py-3 lg:hidden">
        <Link href="/" className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-brand-primary text-white">
            <Sprout className="h-4 w-4" />
          </div>
          <span className="font-heading text-base font-bold text-ink-primary">
            Krishimitra AI
          </span>
        </Link>

        <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
          <SheetTrigger asChild>
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label="Open navigation menu"
            >
              <Menu className="h-4 w-4" />
            </Button>
          </SheetTrigger>
          <SheetContent side="left" className="p-0">
            {renderSidebarContent(false, true)}
          </SheetContent>
        </Sheet>
      </header>

      {/* Desktop Collapsible Sidebar */}
      <aside
        className={cn(
          'hidden lg:block shrink-0 border-r border-border-warm bg-surface-card transition-all duration-200',
          collapsed ? 'w-[72px]' : 'w-60'
        )}
      >
        <div className="sticky top-0 h-screen">{renderSidebarContent(collapsed, false)}</div>
      </aside>

      {/* Main Workspace */}
      <main
        className={cn(
          'flex-1 min-w-0',
          fullBleed ? 'p-0' : 'px-4 py-6 sm:px-6 lg:px-8 lg:py-8'
        )}
      >
        {children}
      </main>
    </div>
  );
}
