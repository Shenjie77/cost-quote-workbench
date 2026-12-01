/** CPQ consumes the same category/BU rows as Cost Summary, without reallocating costs. */
import { buildCategoryDimensionSummary } from '../cost/category-dimension-summary.ts';
import {
  buildGroupCostSections,
  buildGroupCostSummary,
} from '../cost/group-cost-summary.ts';
import {
  buildCostStatementRows,
  getHQTravelSummary,
  getCostSummaryStatementCode,
  getY1Year,
  roundMoney,
  type CostVersionSnapshot,
} from '../cost/domain.ts';
import { normalizeBu, type ProfitShareRate } from '../quote/profit-share.ts';
import type { CpqDraft } from './domain.ts';

export function buildCpqBuPricing(
  baseline: CostVersionSnapshot,
  rates: ProfitShareRate[],
) {
  const startYear = getY1Year(baseline.rateSettings);
  const resources = baseline.resourceTypes ?? [];
  const statement = buildCostStatementRows(
    baseline.costRows,
    resources,
    getHQTravelSummary(baseline.costRows, resources, baseline.travelSettings)
      .totalCost,
    baseline.manualCosts,
    baseline.subcontractCost,
    startYear,
  );
  const categories = buildGroupCostSections(
    buildGroupCostSummary(
      baseline.costRows,
      resources,
      baseline.travelSettings,
      baseline.manualCosts,
      baseline.subcontractCost,
      startYear,
    ),
  );
  return buildCategoryDimensionSummary(
    baseline.costRows,
    'bu',
    resources,
    categories,
    baseline.subcontractCost,
    startYear,
  ).map((section) => ({
    ...section,
    items: section.items.map((item) => {
      const unallocated =
        item.allocationStatus === 'UNALLOCATED' || item.key === 'UNSPECIFIED';
      const matches = rates.filter(
        (rate) => rate.active && normalizeBu(rate.bu) === normalizeBu(item.key),
      );
      const percent =
        matches.length === 1 ? matches[0].cpqCostPercent : undefined;
      const configured =
        !unallocated &&
        typeof percent === 'number' &&
        Number.isFinite(percent) &&
        percent > 0 &&
        percent <= 100;
      const quote = configured ? roundMoney(item.cost / (percent / 100)) : null;
      const account = statement.find(
        (row) => row.code === getCostSummaryStatementCode(item.key),
      );
      return {
        ...item,
        label: account
          ? `${account.code} · ${account.en} / ${account.zh}`
          : item.label,
        cpqCostPercent: configured ? percent : null,
        quote,
        unallocated,
      };
    }),
  }));
}

/** Live sources update the draft; archives retain the original captured target and basis. */
export function resolveCpqBuTarget(
  draft: CpqDraft,
  baseline: CostVersionSnapshot,
  sections: ReturnType<typeof buildCpqBuPricing>,
) {
  if (!draft.buPricingSource) return { draft, error: '' };
  const source = draft.buPricingSource;
  const item = sections
    .find((section) => section.category === source.category)
    ?.items.find((row) => row.key === source.bu);
  const error = !item
    ? 'Selected BU is missing from this cost version / 当前成本版本没有所选 BU，请重新选择。'
    : item.quote === null
      ? 'Set an active CPQ cost percentage in Master Data / 请在主数据设置有效的 CPQ 成本占比。'
      : '';
  return {
    error,
    draft: {
      ...draft,
      costVersion: baseline.code,
      targetCost: item?.quote ?? 0,
      targetBasis: `BU Summary ${baseline.code} · ${source.category || 'Uncategorized'} / ${source.bu} · ${item?.cost ?? '-'} / ${item?.cpqCostPercent ?? '-'}%`,
    },
  };
}
