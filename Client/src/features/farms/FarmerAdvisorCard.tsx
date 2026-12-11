'use client';

import React from 'react';
import { Loader2, RefreshCw, AlertTriangle, Sparkles } from 'lucide-react';
import type { FarmerPresentation } from '@/services/advisors.service';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion';

export type UiLanguage = 'en' | 'hi';

const UI_LABELS: Record<
  UiLanguage,
  {
    recommendation: string;
    whyThisHelps: string;
    farmData: string;
    nextSteps: string;
    limitations: string;
    supportingData: string;
    generateView: string;
    refresh: string;
    staleNotice: string;
    sourceBadges: Record<string, string>;
  }
> = {
  en: {
    recommendation: 'Recommendation',
    whyThisHelps: 'Why this recommendation?',
    farmData: 'What your farm data tells us',
    nextSteps: 'What you can do next',
    limitations: 'Important limitations',
    supportingData: 'View supporting data',
    generateView: 'Generate / View',
    refresh: 'Refresh',
    staleNotice: 'Update recommended',
    sourceBadges: {
      measured: 'Measured',
      provider_observation: 'Provider observation',
      derived: 'Satellite-derived',
      modelled: 'Provider-modelled',
      simulated: 'Simulated',
      unavailable: 'Unavailable',
    },
  },
  hi: {
    recommendation: 'सुझाव (Recommendation)',
    whyThisHelps: 'यह सुझाव क्यों उपयोगी है?',
    farmData: 'आपके खेत का डेटा क्या बताता है',
    nextSteps: 'आप आगे क्या कर सकते हैं',
    limitations: 'महत्वपूर्ण सीमाएं और सावधानियां',
    supportingData: 'View supporting data',
    generateView: 'देखें / तैयार करें',
    refresh: 'ताज़ा करें',
    staleNotice: 'पुनः जांच सुझाई जाती है',
    sourceBadges: {
      measured: 'प्रत्यक्ष माप (Measured)',
      provider_observation: 'प्रदाता अवलोकन',
      derived: 'उपग्रह आधारित (Derived)',
      modelled: 'मॉडल अनुमान (Modelled)',
      simulated: 'अनुमानित (Simulated)',
      unavailable: 'उपलब्ध नहीं',
    },
  },
};

export interface FarmerAdvisorRecordView {
  version: number;
  status: string;
  modelVersion?: string | null;
  knowledgeBaseVersion?: string | null;
  summary?: string;
  limitations?: string[];
  farmerPresentation?: FarmerPresentation | null;
  rawDetails?: unknown;
}

export function FarmerAdvisorCard({
  title,
  busy,
  generateDisabled = false,
  disabledReason,
  onGenerate,
  emptyText,
  stale,
  language,
  onLanguageChange,
  record,
}: {
  title: string;
  busy: boolean;
  generateDisabled?: boolean;
  disabledReason?: string | null;
  onGenerate: (forceRefresh: boolean) => void;
  emptyText: string;
  stale?: boolean;
  language: UiLanguage;
  onLanguageChange: (lang: UiLanguage) => void;
  record: FarmerAdvisorRecordView | null;
}) {
  const t = UI_LABELS[language];
  const fp = record?.farmerPresentation;

  const heading = fp?.recommendationTitle || title;
  const summaryText = fp?.recommendationSummary || record?.summary || '';
  const whyText = fp?.whyThisHelps;
  const farmData = fp?.farmDataExplanation || [];
  const actionSteps = fp?.actionSteps || [];
  const limitations =
    fp?.limitations && fp.limitations.length > 0
      ? fp.limitations
      : record?.limitations || [];
  const evidenceRefs = fp?.evidenceReferences || [];

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="font-heading text-base font-semibold text-ink-primary">{title}</h3>
          {stale && <Badge variant="warning">{t.staleNotice}</Badge>}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            className="inline-flex rounded-lg border border-border-warm bg-white p-0.5 text-xs"
            role="group"
            aria-label="Advisor display language"
          >
            <button
              type="button"
              onClick={() => onLanguageChange('en')}
              className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                language === 'en'
                  ? 'bg-brand-primary text-white'
                  : 'text-ink-secondary hover:text-ink-primary'
              }`}
            >
              English
            </button>
            <button
              type="button"
              onClick={() => onLanguageChange('hi')}
              className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                language === 'hi'
                  ? 'bg-brand-primary text-white'
                  : 'text-ink-secondary hover:text-ink-primary'
              }`}
            >
              हिन्दी
            </button>
          </div>

          <Button
            type="button"
            size="sm"
            disabled={busy || generateDisabled}
            title={disabledReason || undefined}
            onClick={() => onGenerate(false)}
          >
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            <span>{t.generateView}</span>
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy || generateDisabled}
            title={disabledReason || undefined}
            onClick={() => onGenerate(true)}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>{t.refresh}</span>
          </Button>
        </div>
      </div>

      {record ? (
        <Card>
          <CardContent className="p-6 space-y-6">
            {/* A. Recommendation */}
            <div className="border-l-4 border-brand-secondary pl-4 space-y-1.5">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-brand-primary">
                {t.recommendation}
              </p>
              <h4 className="font-heading text-lg font-semibold text-ink-primary">{heading}</h4>
              {summaryText && (
                <p className="text-sm text-ink-primary leading-relaxed">{summaryText}</p>
              )}
            </div>

            {/* B. Why this recommendation? */}
            {whyText && (
              <div className="rounded-xl border border-border-warm bg-surface-canvas p-4 space-y-1.5">
                <p className="text-xs font-semibold text-ink-primary">{t.whyThisHelps}</p>
                <p className="text-sm text-ink-secondary leading-relaxed">{whyText}</p>
              </div>
            )}

            {/* C. What your farm data tells us */}
            {farmData.length > 0 && (
              <div className="space-y-3">
                <p className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                  {t.farmData}
                </p>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {farmData.map((item) => (
                    <div
                      key={item.metricKey}
                      className="rounded-xl border border-border-warm bg-white p-3.5 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-ink-primary">{item.label}</span>
                        <Badge variant="secondary" className="text-[10px]">
                          {t.sourceBadges[item.sourceType] || item.sourceType}
                        </Badge>
                      </div>
                      <p className="font-heading text-base font-semibold text-brand-primary tabular-nums">
                        {item.valueDisplay}
                      </p>
                      <p className="text-xs text-ink-secondary leading-snug">{item.explanation}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* D. What you can do next */}
            {actionSteps.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                  {t.nextSteps}
                </p>
                <ul className="list-disc pl-5 text-sm text-ink-primary space-y-1.5">
                  {actionSteps.map((step, idx) => (
                    <li key={idx} className="leading-relaxed">
                      {step}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* E. Important limitations */}
            {limitations.length > 0 && (
              <Alert variant="warning">
                <AlertTriangle className="h-4 w-4" />
                <AlertTitle>{t.limitations}</AlertTitle>
                <AlertDescription>
                  <ul className="mt-1 list-disc pl-4 space-y-1 text-xs">
                    {limitations.map((lim, idx) => (
                      <li key={idx}>{lim}</li>
                    ))}
                  </ul>
                </AlertDescription>
              </Alert>
            )}

            {/* Technical / Supporting Data (Accordion) */}
            <Accordion type="single" collapsible className="border-t border-border-warm pt-1">
              <AccordionItem value="supporting-data" className="border-b-0">
                <AccordionTrigger className="py-2.5 text-xs text-ink-muted hover:no-underline">
                  {t.supportingData}
                </AccordionTrigger>
                <AccordionContent className="space-y-3 text-xs text-ink-muted">
                  <div className="flex flex-wrap gap-4">
                    <span>Version: {record.version}</span>
                    <span>Status: {record.status}</span>
                    {record.modelVersion && <span>Model: {record.modelVersion}</span>}
                    {record.knowledgeBaseVersion && <span>KB: {record.knowledgeBaseVersion}</span>}
                  </div>
                  {evidenceRefs.length > 0 && (
                    <div>
                      <span className="font-medium text-ink-secondary">Evidence References: </span>
                      <span>{evidenceRefs.join(', ')}</span>
                    </div>
                  )}
                  {record.rawDetails !== undefined && (
                    <pre className="max-h-52 overflow-auto rounded-xl border border-border-warm bg-surface-canvas p-3 text-[11px] text-ink-secondary">
                      {JSON.stringify(record.rawDetails, null, 2)}
                    </pre>
                  )}
                </AccordionContent>
              </AccordionItem>
            </Accordion>
          </CardContent>
        </Card>
      ) : (
        <Card className="border-dashed">
          <CardContent className="flex flex-col items-center justify-center py-10 text-center">
            <Sparkles className="mb-2 h-5 w-5 text-brand-secondary" />
            <p className="text-sm text-ink-secondary">{emptyText}</p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
