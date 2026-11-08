import test from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import {
  applyWorkbookDisplay,
  zeroDashNumberFormat,
} from '../lib/excel-display.ts';
import {
  formatNumber,
  formatPercent,
  isNumericZero,
} from '../lib/number-display.ts';
import { includedHrAllowance } from '../features/cost/hr-cost-summary.ts';
import { makeCostSnapshot } from './helpers.mjs';

test('numeric presentation distinguishes zero from blank and preserves nonzero precision', () => {
  for (const value of [0, -0, '0', '0.00'])
    assert.equal(isNumericZero(value), true);
  for (const value of ['', ' ', null, undefined, 'invalid', 0.01])
    assert.equal(isNumericZero(value), false);
  assert.equal(formatNumber(0), '-');
  assert.equal(formatPercent(0), '-');
  assert.equal(formatNumber(1234.5678), '1,234.5678');
  assert.equal(formatPercent(12.345), '12.35%');
});

test('Excel zero formats preserve positive, negative, text, date and hidden formats', () => {
  for (const [source, expected] of [
    ['General', 'General;General;"-"'],
    ['0.00%', '0.00%;-0.00%;"-"'],
    [
      '"S$ "#,##0.00;[Red]("S$ "#,##0.00);0;@',
      '"S$ "#,##0.00;[Red]("S$ "#,##0.00);"-";@',
    ],
    ['0.00" MD"', '0.00" MD";-0.00" MD";"-"'],
    ['0"; units"', '0"; units";-0"; units";"-"'],
    ['yyyy-mm-dd', 'yyyy-mm-dd'],
    ['[h]:mm', '[h]:mm'],
    ['@', '@'],
    [';;;', ';;;'],
  ]) {
    assert.equal(zeroDashNumberFormat(source), expected);
    assert.equal(zeroDashNumberFormat(expected), expected);
  }
});

test('Excel roundtrip keeps numeric zero and formulas while renaming legacy HR headers', async () => {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Cost');
  sheet.getColumn('A').numFmt = '"S$ "0.00';
  sheet.addRow([
    'Personal Cost',
    'Personnel / 人力成本',
    'Project 0',
    0,
    -12.34,
  ]);
  sheet.getCell('D1').numFmt = '"S$ "0.00';
  sheet.getCell('A2').value = { formula: 'D1*2', result: 0 };
  sheet.getCell('A2').numFmt = '0.00%';
  sheet.getCell('B2').value = new Date('2026-11-08T00:00:00Z');
  sheet.getCell('B2').numFmt = 'yyyy-mm-dd';
  applyWorkbookDisplay(workbook);
  applyWorkbookDisplay(workbook);
  const loaded = new ExcelJS.Workbook();
  await loaded.xlsx.load(await workbook.xlsx.writeBuffer());
  const actual = loaded.getWorksheet('Cost');
  assert.equal(actual.getCell('D1').value, 0);
  assert.equal(actual.getCell('D1').numFmt, '"S$ "0.00;-"S$ "0.00;"-"');
  assert.equal(actual.getCell('A2').formula, 'D1*2');
  assert.equal(actual.getCell('A2').result, 0);
  assert.equal(actual.getCell('A2').numFmt, '0.00%;-0.00%;"-"');
  assert.equal(actual.getCell('E1').value, -12.34);
  assert.equal(actual.getCell('B2').numFmt, 'yyyy-mm-dd');
  assert.equal(actual.getCell('A1').value, 'HR Cost');
  assert.equal(actual.getCell('B1').value, 'HR Cost / 人力成本');
  assert.equal(actual.getCell('C1').value, 'Project 0');
});

test('included HR allowance respects selected pools, old selections, annual uplift and excludes subcontract', () => {
  const { costRows, resourceTypes, rateSettings } = makeCostSnapshot();
  const row = structuredClone(costRows[0]); // HQ L3, SGD 2,600 per MD
  row.mdPerSite = 1;
  row.years[0].sites = 1;
  row.years[1].sites = 1;
  const rows = [row, costRows.at(-1)];
  const settings = { ...rateSettings, allowancePools: ['HQ'] };
  // 2,600 × 1.05 × 3% + 2,600 × 1.05² × 3%, upward-rounded per year.
  assert.equal(includedHrAllowance(rows, resourceTypes, settings), 167.9);
  assert.equal(
    includedHrAllowance(rows, resourceTypes, {
      ...settings,
      allowancePools: [],
    }),
    0,
  );
  assert.equal(
    includedHrAllowance(rows, resourceTypes, {
      ...settings,
      allowancePools: ['LOCAL'],
    }),
    0,
  );
  const legacy = { ...rateSettings, allowanceResourceTypeIds: [row.reTypeId] };
  assert.equal(includedHrAllowance(rows, resourceTypes, legacy), 167.9);
  assert.equal(includedHrAllowance([], resourceTypes, settings), 0);
});
