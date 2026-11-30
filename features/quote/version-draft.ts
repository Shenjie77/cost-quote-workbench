import { contentKey } from '../cpq/domain.ts';
/** Commercial drafts follow their cost version; project quotation history remains append-only. */
import type { PricingSettings } from './domain.ts';
import type { QuoteAssumption } from './types.ts';
import type { WorkbenchWorkspace } from '../workbench/workspace-types.ts';
export type VersionQuoteDraft = {
  pricing: PricingSettings;
  selectedQuoteTemplateId: string;
  quoteAssumptions: QuoteAssumption[];
};
export function captureVersionQuoteDraft(
  value: VersionQuoteDraft,
): VersionQuoteDraft {
  return structuredClone({
    pricing: value.pricing,
    selectedQuoteTemplateId: value.selectedQuoteTemplateId,
    quoteAssumptions: value.quoteAssumptions,
  });
}
/** Legacy files only retained one quotation. Preserve that last saved draft as each version's starting point. */
export function synchronizeVersionQuoteDrafts(
  workspace: WorkbenchWorkspace,
): WorkbenchWorkspace {
  const current = captureVersionQuoteDraft(workspace);
  let changed = false;
  const drafts = { ...workspace.quoteVersionDrafts };
  for (const version of workspace.costVersions) {
    const saved = drafts[version.code];
    if (
      saved &&
      (version.code !== workspace.activeVersion ||
        contentKey(saved) === contentKey(current))
    )
      continue;
    changed = true;
    drafts[version.code] = structuredClone(current);
  }
  return changed ? { ...workspace, quoteVersionDrafts: drafts } : workspace;
}
export function restoreVersionQuoteDraft(
  workspace: WorkbenchWorkspace,
  code: string,
): VersionQuoteDraft {
  return captureVersionQuoteDraft(
    workspace.quoteVersionDrafts?.[code] ?? workspace,
  );
}
