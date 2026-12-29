'use client';
import { createContext, useContext, type ReactNode } from 'react';
import { Surface, Text } from '@/components/ui/presentation';
import { useWorkbenchLanguage } from '@/features/workbench/workbench-language';

/** Project pages and their portal dialogs share the same identity. Global views leave this empty. */
export const ProjectTitleContext = createContext('');

export function ProjectTitle({ children }: { children: ReactNode }) {
  const name = useContext(ProjectTitleContext);
  if (!name) return children;
  return (
    <span className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
      <span>{children}</span>
      <Text tone="primary" title={name} className="min-w-0 break-words">
        {name}
      </Text>
    </span>
  );
}

export function SectionHeading({
  index,
  title,
  titleZh,
  description,
  descriptionZh,
  action,
  variant = 'section',
}: {
  index?: string;
  title: string;
  titleZh?: string;
  description?: string;
  descriptionZh?: string;
  action?: ReactNode;
  variant?: 'page' | 'section';
}) {
  const { label } = useWorkbenchLanguage();
  return (
    <Surface variant={variant === 'page' ? 'page-heading' : 'header'}>
      <div className="min-w-0">
        <Text
          as={variant === 'page' ? 'h1' : 'h2'}
          title={[title, titleZh].filter(Boolean).join(' / ')}
        >
          {index && <span className="sr-only">{index} </span>}
          {variant === 'page' ? (
            <ProjectTitle>{label(title, titleZh)}</ProjectTitle>
          ) : (
            label(title, titleZh)
          )}
        </Text>
        {(description || descriptionZh) && (
          <Text as="p" tone="muted" textRole="body-small" className="mt-1">
            {label(description || '', descriptionZh)}
          </Text>
        )}
      </div>
      {action && (
        <div className="flex max-w-full flex-wrap items-center gap-2">
          {action}
        </div>
      )}
    </Surface>
  );
}
