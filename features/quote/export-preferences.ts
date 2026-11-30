import {
  DEFAULT_EXPORT_PASSWORD,
  validateExportPassword,
} from '../../lib/protected-workbook.ts';
import {
  DEFAULT_REVIEW_SHEETS,
  type ReviewSheetId,
} from './review-export-sheets.ts';
const KEY = 'cost-quote-workbench:review-export-defaults:v1';
export type ExportDefaults = { sheets: ReviewSheetId[]; password: string };
const IDS: ReviewSheetId[] = [
  'Quotation Details',
  'Cost Detail',
  'Legacy Subcon',
  'Subcon Rates',
  'Subcon Detail',
  'Subcon Site Types',
  'Summary Group',
  'Summary Scope',
  'Summary BU',
  'Summary RE Type',
  'Summary Subcon',
  'Cost Statement',
];
export function loadExportDefaults(
  storage: Pick<Storage, 'getItem'>,
): ExportDefaults {
  const fallback = {
    sheets: [...DEFAULT_REVIEW_SHEETS],
    password: DEFAULT_EXPORT_PASSWORD,
  };
  try {
    const raw = storage.getItem(KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed.sheets) || typeof parsed.password !== 'string')
      return fallback;
    validateExportPassword(parsed.password);
    return {
      sheets: [
        ...new Set<ReviewSheetId>([
          ...parsed.sheets.filter((id: ReviewSheetId) => IDS.includes(id)),
          'Cost Statement',
        ]),
      ],
      password: parsed.password,
    };
  } catch {
    return fallback;
  }
}
export function saveExportDefaults(
  storage: Pick<Storage, 'setItem'>,
  value: ExportDefaults,
) {
  validateExportPassword(value.password);
  storage.setItem(
    KEY,
    JSON.stringify({
      sheets: [
        ...new Set([
          ...value.sheets.filter((id) => IDS.includes(id)),
          'Cost Statement',
        ]),
      ],
      password: value.password,
    }),
  );
}
