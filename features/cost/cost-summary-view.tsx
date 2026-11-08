import { formatNumber } from '@/lib/number-display';
import { Surface } from '@/components/ui/presentation';
import { GroupCostTable } from './components/group-cost-table';
import {
  buildGroupCostSummary,
  buildGroupCostSections,
} from './group-cost-summary';
import { Worksheet, WorksheetMetrics } from '@/components/workbench/worksheet';
import { TaskTabs } from '@/components/workbench/task-tabs';
import type { TravelSettings } from './domain';
import {
  subcontractCostDetails,
  type SubcontractCost,
} from '@/features/cost/subcontract-domain';
/** Reconciled summary across Scope, BU, consolidated RE Type, and accounts. */

import { BreakdownTable } from '@/features/cost/components/breakdown-table';
import { CostStatementTable } from '@/features/cost/components/cost-statement-table';
import {
  buildReconciledCostDimensionSummary,
  buildCostStatementRows,
  buildSubcontractScopeSummary,
  getCostSummaryStatementCode,
  getCostStatementValues,
  totalRowMandays,
  type CostDimensionSummary,
  type CostInputRow,
  type ManualCostInputs,
  type ResourceType,
} from '@/features/cost/domain';
import type { BreakdownItem } from '@/features/cost/ui-types';
import { formatSgd } from '@/lib/formatters';

/** Present the current cost totals and all existing reporting dimensions. */
export function CostSummaryView({
  readOnly = false,
  rows,
  resourceTypes,
  travelCost,
  travelSettings,
  manualCosts,
  subcontractCost,
  subcontractStartYear,
  setManualCosts,
}: {
  readOnly?: boolean;
  rows: CostInputRow[];
  resourceTypes: ResourceType[];
  travelCost: number;
  travelSettings: TravelSettings;
  manualCosts: ManualCostInputs;
  subcontractCost?: SubcontractCost;
  subcontractStartYear?: number | null;
  setManualCosts: React.Dispatch<React.SetStateAction<ManualCostInputs>>;
}) {
  const statementValues = getCostStatementValues(
    rows,
    resourceTypes,
    travelCost,
    manualCosts,
    subcontractCost,
    subcontractStartYear,
  );
  const totalMandays = rows.reduce((sum, row) => sum + totalRowMandays(row), 0);
  const scopeCount = new Set(
    [
      ...rows.map((row) => row.scope.trim()),
      ...subcontractCostDetails(subcontractCost, subcontractStartYear).map(
        (line) => line.scope.trim(),
      ),
    ].filter(Boolean),
  ).size;
  const buCount = new Set(
    [
      ...rows.map((row) => row.bu.trim()),
      ...subcontractCostDetails(subcontractCost, subcontractStartYear).map(
        (line) => line.bu.trim(),
      ),
    ].filter(Boolean),
  ).size;
  const averageCost =
    totalMandays > 0 ? statementValues.totalWithRisk / totalMandays : 0;
  const palette = [
    'var(--primary)',
    'var(--ring)',
    'var(--accent)',
    'var(--accent)',
    'var(--accent)',
  ];
  const statementRows = buildCostStatementRows(
    rows,
    resourceTypes,
    travelCost,
    manualCosts,
    subcontractCost,
    subcontractStartYear,
  );
  const toBreakdown = (grouped: CostDimensionSummary[]): BreakdownItem[] =>
    grouped.map((item, index) => ({
      name: item.label,
      nameZh:
        statementRows.find(
          (statement) =>
            statement.code === getCostSummaryStatementCode(item.key),
        )?.zh || '',
      amount: item.cost,
      mandays: item.mandays,
      share: Number((item.shareRatio * 100).toFixed(1)),
      color: palette[index % palette.length],
    }));
  const makeBreakdown = (
    dimension: 'scope' | 'bu' | 'resourceType',
  ): BreakdownItem[] => {
    const grouped = buildReconciledCostDimensionSummary(
      rows,
      dimension,
      resourceTypes,
      travelCost,
      manualCosts,
      subcontractCost,
      { includeRisk: true },
      subcontractStartYear,
    );
    return toBreakdown(grouped);
  };
  const scopeBreakdown = makeBreakdown('scope');
  const buBreakdown = makeBreakdown('bu');
  const resourceBreakdown = makeBreakdown('resourceType');
  const subcontractBreakdown = toBreakdown(
    buildSubcontractScopeSummary(
      rows,
      resourceTypes,
      subcontractCost,
      subcontractStartYear,
    ),
  );
  const groups = buildGroupCostSummary(
    rows,
    resourceTypes,
    travelSettings,
    manualCosts,
    subcontractCost,
    subcontractStartYear,
  );
  const categoryBreakdown = buildGroupCostSections(groups).map((section) => ({
    name: section.label,
    nameZh: '',
    amount: section.totals.total,
    mandays: section.totals.mandays,
    share: Number((section.totals.share * 100).toFixed(1)),
    color: palette[0],
  }));
  return (
    <Surface variant="page">
      <WorksheetMetrics
        items={[
          {
            label: 'Total with risk / 含风险总成本',
            value: formatSgd(statementValues.totalWithRisk),
          },
          {
            label: 'Mandays / 人天',
            value: formatNumber(totalMandays),
          },
          { label: 'Average / MD', value: formatSgd(averageCost) },
          { label: 'Scope / BU', value: `${scopeCount} / ${buCount}` },
        ]}
      />
      <Worksheet aria-label="Multidimensional cost worksheet">
        <TaskTabs
          defaultTab="statement"
          items={[
            {
              id: 'statement',
              en: 'Cost statement',
              zh: '成本报表',
              content: (
                <CostStatementTable
                  readOnly={readOnly}
                  rows={rows}
                  resourceTypes={resourceTypes}
                  travelCost={travelCost}
                  travelSettings={travelSettings}
                  manualCosts={manualCosts}
                  subcontractCost={subcontractCost}
                  subcontractStartYear={subcontractStartYear}
                  setManualCosts={setManualCosts}
                />
              ),
            },
            {
              id: 'category',
              en: 'Category',
              zh: '分类汇总',
              content: <BreakdownTable items={categoryBreakdown} />,
            },
            {
              id: 'group',
              en: 'Group',
              zh: '分组汇总',
              content: (
                <GroupCostTable
                  readOnly={readOnly}
                  manualCosts={manualCosts}
                  setManualCosts={setManualCosts}
                  items={groups}
                />
              ),
            },
            {
              id: 'bu',
              en: 'BU',
              zh: 'BU 汇总',
              content: <BreakdownTable items={buBreakdown} />,
            },
            {
              id: 'resource',
              en: 'Resource & level',
              zh: '资源与级别',
              content: <BreakdownTable items={resourceBreakdown} />,
            },
            {
              id: 'scope',
              en: 'Scope',
              zh: '工作范围',
              content: <BreakdownTable items={scopeBreakdown} />,
            },
            {
              id: 'subcontract',
              en: 'Subcontract',
              zh: '分包汇总',
              content: <BreakdownTable items={subcontractBreakdown} />,
            },
          ]}
        />
      </Worksheet>
    </Surface>
  );
}
