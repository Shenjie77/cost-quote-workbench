'use client';

import { useId, useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { Surface, Text } from '@/components/ui/presentation';
import { Button } from '@/components/ui/button';
import { useWorkbenchLanguage } from '@/features/workbench/workbench-language';

/** Approved worksheet composition. Business owners supply controls and data, never styling. */
export function Worksheet({
  title,
  description,
  actions,
  toolbar,
  footer,
  children,
  ...props
}: {
  title?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  toolbar?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
  'aria-label'?: string;
}) {
  return (
    <Surface as="section" variant="sheet" {...props}>
      {(title || actions) && (
        <Surface variant="worksheet-toolbar">
          {title && (
            <div className="min-w-0">
              <Text as="h2">{title}</Text>
              {description && (
                <Text as="p" tone="muted" textRole="body-small">
                  {description}
                </Text>
              )}
            </div>
          )}
          {actions && (
            <div className="ml-auto flex flex-wrap items-center gap-2">
              {actions}
            </div>
          )}
        </Surface>
      )}
      {toolbar && <WorksheetToolbar>{toolbar}</WorksheetToolbar>}
      {children}
      {footer && <Surface variant="worksheet-footer">{footer}</Surface>}
    </Surface>
  );
}

export function WorksheetToolbar({
  children,
  ...props
}: {
  children: ReactNode;
  'aria-label'?: string;
}) {
  return (
    <Surface variant="worksheet-toolbar" {...props}>
      {children}
    </Surface>
  );
}

/** A single scan line replaces repeated KPI cards without changing their figures. */
export function WorksheetMetrics({
  items,
}: {
  items: { label: ReactNode; value: ReactNode; detail?: string }[];
}) {
  return (
    <Surface as="dl" variant="worksheet-metrics">
      {items.map((item, index) => (
        <div
          key={index}
          title={item.detail}
          className="flex items-baseline gap-2"
        >
          <Text as="dt" tone="muted" textRole="body-small">
            {item.label}
          </Text>
          <Text as="dd" textRole="body-main" className="tabular-nums">
            {item.value}
          </Text>
        </div>
      ))}
    </Surface>
  );
}

/** Supporting fields stay mounted while collapsed, retaining draft inputs and focus on reopen. */
export function WorksheetSettings({
  en,
  zh,
  summary,
  children,
}: {
  en: string;
  zh: string;
  summary?: ReactNode;
  children: ReactNode;
}) {
  const { label } = useWorkbenchLanguage();
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <Surface variant="sheet">
      <WorksheetToolbar>
        <Button
          variant="ghost"
          size="sm"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen(!open)}
        >
          <ChevronDown className={open ? 'rotate-180' : ''} />
          {label(en, zh)}
        </Button>
        {summary && (
          <Text tone="muted" textRole="body-small">
            {summary}
          </Text>
        )}
      </WorksheetToolbar>
      <div id={id} hidden={!open}>
        {children}
      </div>
    </Surface>
  );
}
