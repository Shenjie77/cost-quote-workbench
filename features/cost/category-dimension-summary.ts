/** Category is the service boundary; business dimensions only merge within it. */
import {
  buildCostDimensionSummary,
  buildSubcontractScopeSummary,
  roundMoney,
  roundQuantity,
  type CostDimension,
  type CostDimensionSummary,
  type CostInputRow,
  type ResourceType,
} from './domain.ts';
import {
  categoryStatementAmounts,
  type GroupCostSection,
} from './group-cost-summary.ts';
import type { SubcontractCost } from './subcontract-domain.ts';

export type CategoryDimensionSection = {
  key: string;
  label: string;
  category: string;
  items: CostDimensionSummary[];
  total: number;
  mandays: number;
};

export function buildCategoryDimensionSummary(
  rows: CostInputRow[],
  dimension: CostDimension | 'subcontract',
  resources: ResourceType[],
  categories: GroupCostSection[],
  subcontract?: SubcontractCost,
  startYear?: number | null,
): CategoryDimensionSection[] {
  return categories.map((section) => {
    const category = section.category ?? '';
    const belongs = (item: { category?: string }) =>
      (item.category?.trim() || '') === category;
    const categoryRows = rows.filter(belongs);
    // Preserve the site's quantities and annual price factors when selecting its leaves.
    const categorySubcontract = subcontract && {
      ...subcontract,
      lines: subcontract.lines.filter(belongs),
      siteTypes: subcontract.siteTypes.map((site) => ({
        ...site,
        lines: site.lines.filter(belongs),
      })),
    };
    const items =
      dimension === 'subcontract'
        ? buildSubcontractScopeSummary(
            categoryRows,
            resources,
            categorySubcontract,
            startYear,
          )
        : buildCostDimensionSummary(
            categoryRows,
            dimension,
            resources,
            categorySubcontract,
            startYear,
          );
    if (dimension !== 'subcontract') {
      // Reuse the statement's existing category allocations, never recompute EHS/risk
      // against a filtered project or charge the whole project account to each category.
      const amounts = categoryStatementAmounts(section.items);
      for (const code of [
        '2.1.2',
        '2.2.1',
        '2.3.1.2',
        '2.3.1.3',
        '2.3.3',
        '2.3.4',
        '15',
      ]) {
        // ARP personnel already appears in the allocated dimension rows.
        const cost =
          code === '2.3.1.2'
            ? (section.items.find((item) => item.accountCode === code)?.total ??
              0)
            : (amounts[code] ?? 0);
        if (!cost) continue;
        items.push({
          key: `__STATEMENT__:${code}`,
          label: code,
          cost,
          sites: 0,
          mandays: 0,
          shareRatio: 0,
          allocationStatus: 'UNALLOCATED',
          resourceCategory: 'unmapped',
        });
      }
    }
    const total = roundMoney(items.reduce((sum, item) => sum + item.cost, 0));
    return {
      key: section.key,
      label: section.label,
      category,
      total,
      mandays: roundQuantity(
        items.reduce((sum, item) => sum + item.mandays, 0),
      ),
      items: items
        .map((item) => ({ ...item, shareRatio: total ? item.cost / total : 0 }))
        .sort((a, b) => b.cost - a.cost || a.label.localeCompare(b.label)),
    };
  });
}
