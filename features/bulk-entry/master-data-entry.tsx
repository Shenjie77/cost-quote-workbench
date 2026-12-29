import { Surface } from '@/components/ui/presentation';
import { useEffect } from 'react';
import { historyFieldValue } from '../master-data/history-fields';
import { getBusinessUnitOptions } from '../master-data/business-units';
import { BulkEntryPage } from './bulk-entry-page';
import { readEntrySheet, type EntryIssue, type EntrySheet } from './workbook';
import {
  bulkTabSpec,
  previewBulkImport,
  bulkImportContextKey,
} from '../master-data/bulk-import-model';
import type { GlobalMasterDataStore } from '../master-data/use-global-master-data';
import { masterDataTabs, type MasterDataTab } from '../master-data/navigation';
import { Button } from '@/components/ui/button';
const tabs = masterDataTabs.filter(
  (t) => t.value !== 'workflow' && t.value !== 'status',
);
export function MasterDataBulkEntryPage({
  store,
  initialTab,
  onClose,
  onImported,
}: {
  store: GlobalMasterDataStore;
  initialTab: MasterDataTab;
  onClose: () => void;
  onImported: (tab: MasterDataTab) => void;
}) {
  const { load } = store;
  useEffect(() => {
    for (const tab of tabs) void load(tab.value);
  }, [load]);
  const states = tabs.map((t) => store.tabs[t.value]);
  const failure = states.find((s) => s?.error)?.error;
  if (states.some((s) => !s?.record || s.loading))
    return (
      <Surface
        as="div"
        variant="inset"
        className="fixed inset-0 z-[90] flex flex-col items-center justify-center gap-3"
        aria-label="Loading Master Data"
      >
        <p>{failure || 'Loading Master Data input sheets…'}</p>
        <Button variant="outline" onClick={onClose}>
          Back
        </Button>
        {failure && (
          <Button
            onClick={() => {
              for (const tab of tabs) void load(tab.value);
            }}
          >
            Retry
          </Button>
        )}
      </Surface>
    );
  const businessUnits = getBusinessUnitOptions(
    store.tabs['profit-share']?.record?.items,
  ).map((unit) => unit.value);
  const subcontractCurrencies = [
    'SGD',
    ...store.tabs.subcontract!.items.flatMap(({ currency }) =>
      typeof currency === 'string' ? [currency] : [],
    ),
  ];
  const sheets: EntrySheet[] = tabs.map((tab) => ({
    id: tab.value,
    name: tab.label,
    rows: store.tabs[tab.value]!.items.map((item) =>
      Object.fromEntries(
        bulkTabSpec(tab.value).columns.map((column) => {
          const value = column.computed
            ? ''
            : historyFieldValue(tab.value, column.key, item);
          return [
            column.key,
            typeof value === 'boolean' ||
            typeof value === 'number' ||
            typeof value === 'string'
              ? value
              : Array.isArray(value)
                ? JSON.stringify(value)
                : '',
          ];
        }),
      ),
    ),
    columns: bulkTabSpec(tab.value).columns.map((c) => ({
      ...c,
      ...(c.key === 'bu' && tab.value !== 'profit-share'
        ? { options: businessUnits }
        : {}),
      ...(c.key === 'currency'
        ? {
            options:
              tab.value === 'subcontract' ? subcontractCurrencies : ['SGD'],
          }
        : {}),
      requiredForNew: c.required,
      required: false,
    })),
  }));
  const contextKey = JSON.stringify(
    states.map((s) => [
      s!.record!.revision,
      bulkImportContextKey(s!.items),
      s!.saving,
    ]),
  );
  return (
    <BulkEntryPage
      draftId="bulk:master-data:history-v2"
      target="Global Master Data · Edit one catalog at a time · Keep Record ID to update · Calculated columns stay blank"
      sheets={sheets}
      initialSheet={initialTab}
      contextKey={contextKey}
      singleSheet
      disabled={states.some((s) => s!.saving)}
      onClose={onClose}
      onPreview={(document, selected) => {
        const tab = selected[0] as MasterDataTab,
          spec = sheets.find((s) => s.id === tab)!;
        const state = store.tabs[tab]!;
        const { rows, issues } = readEntrySheet(document, spec);
        const related = Object.fromEntries(
          tabs.map((t) => [t.value, store.tabs[t.value]!.items]),
        );
        const preview = previewBulkImport(tab, rows, state.items, related, {
          editCurrentRows: true,
        });
        const all: EntryIssue[] = [
          ...issues,
          ...preview.issues.map((i) => ({
            sheet: tab,
            row: i.row,
            column: i.column
              ? spec.columns.findIndex((c) => c.key === i.column) + 1
              : undefined,
            message: i.message,
          })),
        ];
        if (state.record!.conflicts.length)
          all.push({
            sheet: tab,
            row: 1,
            message:
              'Resolve this catalog’s existing conflicts before importing.',
          });
        if (!rows.length)
          all.push({
            sheet: tab,
            row: 2,
            message: 'Paste at least one data row.',
          });
        return {
          payload: {
            tab,
            items: preview.items,
            expected: bulkImportContextKey(state.items),
          },
          issues: all,
          summary: `${spec.name}: ${preview.added} added · ${preview.updated} updated · ${preview.unchanged} unchanged`,
          count: rows.length,
        };
      }}
      onImport={async ({ tab, items, expected }) => {
        const success = await store.importItems(tab, items, expected);
        if (success) onImported(tab);
        return success;
      }}
    />
  );
}
