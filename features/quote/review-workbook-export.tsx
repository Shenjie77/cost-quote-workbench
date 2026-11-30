'use client';

import { loadExportDefaults, saveExportDefaults } from './export-preferences';
import { useRef } from 'react';
import { SimpleCostExportDialog } from '@/features/cost/components/simple-cost-export-dialog';
import type { SimpleCostSheetId } from '@/features/cost/simple-export-sheets';
import {
  downloadCombinedQuoteWorkbook,
  type CombinedQuoteWorkbookInput,
} from './export-combined-workbook';
import {
  DEFAULT_REVIEW_SHEETS,
  REQUIRED_REVIEW_SHEETS,
  getReviewExportSheets,
  type ReviewSheetId,
} from './review-export-sheets';

/** Both workspaces use this same picker, snapshot capture, generator and archive destination. */
export function ReviewWorkbookExport({
  costSnapshot,
  pricing,
  maintenance,
  personnelLayout,
  disabled,
  quoteError,
  onBusy,
  announce,
}: CombinedQuoteWorkbookInput & {
  disabled: boolean;
  quoteError?: string;
  onBusy?: (busy: boolean) => void;
  announce: (message: string) => void;
}) {
  const inFlight = useRef(false);
  const exportSheets = async (
    sheets: readonly ReviewSheetId[],
    settings: { password: string },
  ) => {
    if (disabled || inFlight.current) return false;
    if (sheets.includes('Quotation Details') && quoteError)
      throw new Error(quoteError);
    inFlight.current = true;
    onBusy?.(true);
    try {
      const exported = await downloadCombinedQuoteWorkbook({
        costSnapshot,
        protectionPassword: settings.password,
        pricing,
        maintenance,
        personnelLayout,
        includeQuote: sheets.includes('Quotation Details'),
        selectedSheets: sheets.filter(
          (id): id is SimpleCostSheetId => id !== 'Quotation Details',
        ),
      });
      announce(
        `Saved ${exported.fileName} to Cost folder / 已保存到 Cost 文件夹。`,
      );
      return true;
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Export failed / 导出失败';
      announce(message);
      throw error;
    } finally {
      inFlight.current = false;
      onBusy?.(false);
    }
  };
  return (
    <SimpleCostExportDialog<ReviewSheetId>
      disabled={disabled}
      triggerLabel="Export Excel"
      title="Quote + Cost Export / 报价与成本导出"
      description="选择导出页签；取消 Quote 即可仅导出成本。Summary Statement 必选。HR Cost 沿用当前版本的表格视图，其余汇总包含所有年度。"
      requiredSheets={REQUIRED_REVIEW_SHEETS}
      defaultSheets={DEFAULT_REVIEW_SHEETS}
      loadDefaults={() => {
        try {
          return loadExportDefaults(window.localStorage);
        } catch {
          return loadExportDefaults({ getItem: () => null });
        }
      }}
      onSaveDefaults={(settings) =>
        saveExportDefaults(window.localStorage, settings)
      }
      getSheets={() => getReviewExportSheets(costSnapshot, personnelLayout)}
      onExport={exportSheets}
    />
  );
}
