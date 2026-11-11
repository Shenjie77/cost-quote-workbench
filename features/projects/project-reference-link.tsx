import { Surface, Text } from '@/components/ui/presentation';
/** Safe external links shared across project context bars. */
import { ArrowUpRight } from 'lucide-react';
import { useWorkbenchLanguage } from '@/features/workbench/workbench-language';
/** References may contain legacy notes; only explicit web addresses are links. */
export function safeProjectReferenceUrl(value?: string): string | null {
  const address = value?.trim();
  if (!address || !/^https?:\/\/\S+$/i.test(address)) return null;
  try {
    const parsed = new URL(address);
    if (
      !['http:', 'https:'].includes(parsed.protocol) ||
      !parsed.hostname ||
      parsed.username ||
      parsed.password
    )
      return null;
    return parsed.href;
  } catch {
    return null;
  }
}

/** Render a readable web link or the saved reference status without changing the underlying value. */
export function ReferenceLink({
  label,
  value,
}: {
  label: string;
  value?: string;
}) {
  const { enabled, label: translate } = useWorkbenchLanguage();
  const text = (en: string, zh: string) => (enabled ? translate(en, zh) : en);
  const href = safeProjectReferenceUrl(value);
  return href ? (
    <Surface
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={text(`Open ${label} in a new tab`, `在新标签页打开 ${label}`)}
      title={text(`Open ${label} in a new tab`, `在新标签页打开 ${label}`)}
      as="a"
      variant="body"
      tone="primary"
      textRole="body-small"
      className="inline-flex min-h-8 items-center gap-1 underline-offset-4 hover:underline"
    >
      {label}
      <ArrowUpRight className="size-3" aria-hidden="true" />
    </Surface>
  ) : (
    <Text
      as="span"
      tone="muted"
      textRole="body-small"
      title={text(
        `Set a valid ${label} link in Project info`,
        `请在项目资料中设置有效的 ${label} 链接`,
      )}
    >
      {label}:{' '}
      {value?.trim()
        ? text('Reference only', '仅备注')
        : text('Not set', '未设置')}
    </Text>
  );
}
