/** Stable worksheet IDs preserve formulas and existing spreadsheet integrations. */
import type { CostExportSnapshot } from '../cost/contracts.ts';
import type { PersonnelTableLayout } from '../cost/personnel-table-layout.ts';
import {
  getAvailableSimpleCostSheets,
  type SimpleCostSheetId,
} from '../cost/simple-export-sheets.ts';

export type ReviewSheetId = SimpleCostSheetId | 'Quotation Details';
export const DEFAULT_REVIEW_SHEETS: readonly ReviewSheetId[] = [
  'Quotation Details',
  'Cost Detail',
  'Subcon Detail',
  'Summary BU',
  'Cost Statement',
];
export const REQUIRED_REVIEW_SHEETS: readonly ReviewSheetId[] = [
  'Cost Statement',
];
export function getReviewExportSheets(
  snapshot: CostExportSnapshot,
  layout?: PersonnelTableLayout,
) {
  return [
    {
      id: 'Quotation Details' as const,
      label: 'Quote',
      description:
        'Quotation, discount and maintenance details / 报价、折扣与维保明细。',
    },
    ...getAvailableSimpleCostSheets(snapshot, layout).map((sheet) => ({
      ...sheet,
      label:
        sheet.id === 'Cost Detail'
          ? 'HR Cost'
          : sheet.id === 'Subcon Detail'
            ? 'Subcon Details'
            : sheet.id === 'Cost Statement'
              ? 'Summary Statement'
              : sheet.label,
    })),
  ];
}
