import { entryGridHeader, type GuidedColumn } from './column-guide.ts';
import {
  CellValueType,
  DataValidationErrorStyle,
  DataValidationRenderMode,
  DataValidationType,
  type ICellData,
  type ISheetDataValidationRule,
} from '@univerjs/core';
import { serializeListOptions } from '@univerjs/sheets';
import { DATA_VALIDATION_PLUGIN_NAME } from '@univerjs/sheets-data-validation';
import { ERROR_TYPE_SET, type ErrorType } from '@univerjs/engine-formula';
import {
  tableWorkbook,
  type CalculationDocument,
} from '../calculation/workbook.ts';
export type EntryColumn = GuidedColumn & {
  key: string;
  label: string;
  kind?: 'text' | 'number' | 'integer' | 'boolean' | 'date' | 'list';
  description?: string;
  required?: boolean;
  options?: string[];
};
export type EntrySheet = {
  id: string;
  name: string;
  columns: EntryColumn[];
  /** Current saved values, captured when the editor opens. */
  rows?: Record<string, string | number | boolean>[];
};
export type EntryIssue = {
  sheet: string;
  row: number;
  column?: number;
  message: string;
};
export type EntryRows = {
  row: number;
  values: Record<string, string | number | boolean>;
  cells: (string | number | boolean)[];
}[];
const MAX_INPUT_ROWS = 1000;

/** These are input aids. Pasted values and saved historical values still go through the business parsers. */
export function entryOptions(column: EntryColumn): string[] {
  if (column.computed || column.key === 'id') return [];
  const choices =
    column.kind === 'boolean' ? ['TRUE', 'FALSE'] : column.options;
  return [...new Set(choices?.filter((value) => value.trim()))];
}

/** Include dropdowns in the initial snapshot, outside the user's undo history. */
function entryDropdowns(spec: EntrySheet): ISheetDataValidationRule[] {
  return spec.columns.flatMap((column, index) => {
    const options = entryOptions(column);
    if (!options.length) return [];
    return [
      {
        uid: `entry-${spec.id}-${index}`,
        type: DataValidationType.LIST,
        formula1: serializeListOptions(options),
        allowBlank: true,
        showDropDown: true,
        showErrorMessage: false,
        errorStyle: DataValidationErrorStyle.WARNING,
        renderMode: DataValidationRenderMode.ARROW,
        ranges: [
          {
            startColumn: index,
            endColumn: index,
            startRow: 1,
            endRow: MAX_INPUT_ROWS,
          },
        ],
      },
    ];
  });
}

export function entryWorkbook(sheets: EntrySheet[]): CalculationDocument {
  const workbook = tableWorkbook('Bulk Entry', []);
  workbook.sheetOrder = [];
  workbook.sheets = {};
  const dropdowns: Record<string, ISheetDataValidationRule[]> = {};
  for (const spec of sheets) {
    const rules = entryDropdowns(spec);
    if (rules.length) dropdowns[spec.id] = rules;
    const sheet = tableWorkbook(spec.name, [
      spec.columns.map(entryGridHeader),
      ...(spec.rows ?? []).map((row) =>
        spec.columns.map((column) => {
          const value = row[column.key] ?? '';
          return typeof value === 'boolean'
            ? String(value).toUpperCase()
            : value;
        }),
      ),
    ]).sheets!.calculation;
    for (const cell of Object.values(sheet.cellData?.[0] ?? {}))
      cell.s = {
        ...(typeof cell.s === 'object' ? cell.s : {}),
        tb: 3,
        vt: 1,
        fs: 11,
        bl: 0,
      };
    workbook.sheetOrder.push(spec.id);
    workbook.sheets[spec.id] = {
      ...sheet,
      id: spec.id,
      name: spec.name.slice(0, 31),
      rowCount: MAX_INPUT_ROWS + 2,
      rowData: { 0: { h: 56 } },
      columnCount: Math.max(spec.columns.length, 12),
      columnData: Object.fromEntries(
        spec.columns.map((c, i) => [
          i,
          {
            w: /description|scope|item/i.test(c.key)
              ? 280
              : c.kind === 'number' || c.kind === 'integer'
                ? 150
                : 200,
          },
        ]),
      ),
    };
  }
  if (Object.keys(dropdowns).length)
    workbook.resources = [
      { name: DATA_VALIDATION_PLUGIN_NAME, data: JSON.stringify(dropdowns) },
    ];
  return { workbook, basis: 'bulk-entry-v1' };
}
export function readEntrySheet(
  document: CalculationDocument,
  spec: EntrySheet,
): { rows: EntryRows; issues: EntryIssue[] } {
  const rows: EntryRows = [],
    issues: EntryIssue[] = [];
  const sheet = document.workbook.sheets?.[spec.id];
  const fail = (row: number, column: number | undefined, message: string) =>
    issues.push({ sheet: spec.id, row, column, message });
  if (!sheet) {
    fail(
      1,
      undefined,
      'The input sheet is missing. Reload current data to restore the format.',
    );
    return { rows, issues };
  }
  for (const [i, col] of spec.columns.entries())
    if (
      sheet.cellData?.[0]?.[i]?.v !== entryGridHeader(col) ||
      sheet.cellData?.[0]?.[i]?.f
    )
      fail(1, i + 1, `Keep the fixed header: ${col.label}.`);
  const data = (sheet.cellData ?? {}) as Record<
    number,
    Record<number, ICellData>
  >;
  for (const [key, cells] of Object.entries(data)) {
    const r = Number(key);
    if (!r) continue;
    const nonempty = Object.values(cells).some(
      (c) => c?.f || (c?.v !== undefined && c.v !== null && c.v !== ''),
    );
    if (!nonempty) continue;
    if (r > MAX_INPUT_ROWS) {
      fail(r + 1, undefined, 'Use at most 1,000 input rows.');
      continue;
    }
    const values: Record<string, string | number | boolean> = {},
      list: (string | number | boolean)[] = [];
    for (const [c, cell] of Object.entries(cells))
      if (
        Number(c) >= spec.columns.length &&
        (cell?.f || (cell?.v !== undefined && cell.v !== null && cell.v !== ''))
      )
        fail(r + 1, Number(c) + 1, 'Paste only into the defined columns.');
    for (const [c, col] of spec.columns.entries()) {
      const cell: ICellData | undefined = cells[c];
      let value = cell?.v ?? '';
      // FORCE_STRING is intentional apostrophe-prefixed text, not an error type.
      const spreadsheetError =
        cell?.t !== CellValueType.FORCE_STRING &&
        typeof value === 'string' &&
        ERROR_TYPE_SET.has(value as ErrorType);
      if (cell?.f || spreadsheetError) {
        fail(
          r + 1,
          c + 1,
          'Paste values only; formulas and spreadsheet errors cannot be imported.',
        );
        value = '';
      }
      if (
        typeof value !== 'string' &&
        typeof value !== 'number' &&
        typeof value !== 'boolean'
      ) {
        fail(r + 1, c + 1, 'Enter plain text or a number.');
        value = '';
      }
      if (
        (col.kind === 'text' || col.kind === 'date' || col.kind === 'list') &&
        typeof value !== 'string'
      ) {
        // Codes typed as numbers have already lost their leading zeroes; require a deliberate text paste.
        fail(
          r + 1,
          c + 1,
          `${col.label}: enter text (use an apostrophe for numeric codes).`,
        );
      }
      if (col.required && String(value).trim() === '')
        fail(r + 1, c + 1, `${col.label} is required.`);
      values[col.key] = value;
      list.push(value);
    }
    rows.push({ row: r + 1, values, cells: list });
  }
  rows.sort((a, b) => a.row - b.row);
  return { rows, issues };
}
/** Preserve multiline Excel cells and their original row positions for existing parsers. */
export function entryTsv(spec: EntrySheet, rows: EntryRows) {
  const quote = (v: string | number | boolean) =>
    '"' + String(v).replaceAll('"', '""') + '"';
  const last = rows.at(-1)?.row ?? 1;
  const byRow = new Map(rows.map((r) => [r.row, r.cells]));
  return Array.from({ length: last }, (_, i) =>
    (i === 0
      ? spec.columns.map((c) => c.label)
      : (byRow.get(i + 1) ?? spec.columns.map(() => ''))
    )
      .map(quote)
      .join('\t'),
  ).join('\n');
}

/** Upgrade only recognized old headers; preserve all data rows and reject damaged layouts. */
export function upgradeEntryHeaders(
  document: CalculationDocument,
  sheets: EntrySheet[],
): CalculationDocument {
  const next = structuredClone(document);
  const template = entryWorkbook(sheets);
  for (const spec of sheets) {
    const sheet = next.workbook.sheets?.[spec.id];
    const headers = sheet?.cellData?.[0];
    if (!sheet || !headers) continue;
    if (
      !spec.columns.every(
        (column, index) =>
          !headers[index]?.f &&
          (headers[index]?.v === entryGridHeader(column) ||
            headers[index]?.v === column.label ||
            (String(headers[index]?.v ?? '').includes('\nSample: ') &&
              [column.label, `${column.label} *`].includes(
                String(headers[index]?.v ?? '').split('\n')[0],
              ))),
      )
    )
      continue;
    if (
      Object.entries(headers).some(
        ([index, cell]) =>
          Number(index) >= spec.columns.length &&
          (cell?.f ||
            (cell?.v !== undefined && cell.v !== null && cell.v !== '')),
      )
    )
      continue;
    if (
      spec.columns.every(
        (column, index) => headers[index]?.v === entryGridHeader(column),
      )
    )
      continue;
    sheet.cellData![0] = template.workbook.sheets![spec.id].cellData![0];
    sheet.rowData = {
      ...sheet.rowData,
      0: { ...sheet.rowData?.[0], h: 56 },
    };
    sheet.columnData = template.workbook.sheets![spec.id].columnData;
  }
  return next;
}
