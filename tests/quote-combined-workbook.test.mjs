/** Verify internal formula exports independently of real project state or browser downloads. */
import assert from 'node:assert/strict';
import test from 'node:test';
import ExcelJS from 'exceljs';
import { makeCostSnapshot } from './helpers.mjs';
import {
  buildCombinedQuoteWorkbook,
  buildCombinedQuoteWorkbookBytes,
} from '../features/quote/export-combined-workbook.ts';
import { buildSimpleCostWorkbook } from '../features/cost/export-simple-workbook.ts';
import { calculateBuCostAllocation } from '../features/quote/profit-share.ts';
import {
  calculatePricing,
  initialPricingSettings,
} from '../features/quote/domain.ts';
import { lineCostAmounts } from '../features/quote/line-pricing.ts';
import { targetPriceAfterShareRounding } from '../features/quote/target-price.ts';
import { roundMoney } from '../features/cost/domain.ts';

/** Mixed GP and saved-price rows exercise formula intent without converting commercial overrides. */
export const combinedFixture = () => ({
  costSnapshot: makeCostSnapshot(),
  pricing: {
    ...initialPricingSettings,
    discount: 12.34,
    lineMode: 'manual',
    manualPricingBasis: 'line-gp',
    lineSourceMode: 'manual',
    manualLines: [
      {
        id: 'gp',
        description: 'Engineering',
        quantity: 0.7,
        unit: 'lot',
        unitPrice: 0,
        costWeight: 2,
        targetGrossMargin: 50,
      },
      {
        id: 'fixed',
        description: 'Service',
        quantity: 2,
        unit: 'lot',
        unitPrice: 10000.1234,
        costWeight: 1,
        priceFixed: true,
      },
    ],
  },
});

test('combined quotation exposes inherited categories and explicit quotation overrides', async () => {
  const input = combinedFixture();
  input.pricing.manualLines[0].category = 'Installation';
  input.pricing.manualLines[1].category = 'Hardware';
  input.pricing.lineGroups = {
    fixed: { category: 'Customer Hardware', inclusion: 'mandatory' },
  };
  const book = await buildCombinedQuoteWorkbook(input);
  const sheet = book.getWorksheet('Quotation Details');
  assert.equal(sheet.getCell('O8').value, 'Category');
  assert.equal(sheet.getCell('O9').value, 'Installation');
  assert.equal(sheet.getCell('O10').value, 'Customer Hardware');
  assert.equal(sheet.getCell('B7').value, 'Quotation Lines');
  assert.equal(sheet.autoFilter, 'A8:O10');
  assert.match(sheet.pageSetup.printArea, /^A1:O/);
  const automatic = combinedFixture();
  automatic.pricing.lineMode = 'single';
  automatic.costSnapshot.costRows[0].category = 'Hardware';
  const autoBook = await buildCombinedQuoteWorkbook(automatic);
  const autoSheet = autoBook.getWorksheet('Quotation Details');
  const categories = Array.from(
    { length: autoSheet.rowCount },
    (_, i) => autoSheet.getCell(i + 1, 15).value,
  );
  assert.ok(categories.includes('Hardware'));
  assert.ok(categories.includes('Uncategorized'));
  assert.ok(!categories.includes('Professional Service'));
});

test('combined hidden calculation caches retain cost allocation and GP intermediates', async () => {
  const book = await buildCombinedQuoteWorkbook(combinedFixture());
  const sheet = book.getWorksheet('Quotation Details');
  const calc = book.getWorksheet('Pricing Calculations');
  const totalCost = sheet.getCell('C5').result;
  const share = sheet.getCell('E5').value;
  for (const row of [9, 10]) {
    const cost = sheet.getCell(`E${row}`).result;
    const gp = sheet.getCell(`H${row}`).value;
    const qty = sheet.getCell(`C${row}`).value;
    const denominator = 1 - gp - share;
    assert.equal(
      calc.getCell(`B${row}`).result,
      Number(
        (sheet.getCell(`F${row}`).value * Math.round(totalCost * 100)).toFixed(
          8,
        ),
      ),
    );
    assert.equal(
      calc.getCell(`C${row}`).result,
      Math.floor(calc.getCell(`B${row}`).result),
    );
    assert.equal(
      calc.getCell(`D${row}`).result,
      calc.getCell(`B${row}`).result - calc.getCell(`C${row}`).result,
    );
    assert.ok(calc.getCell(`E${row}`).result >= 1);
    assert.equal(calc.getCell(`F${row}`).result, denominator);
    assert.equal(
      calc.getCell(`G${row}`).result,
      denominator > 0 ? roundMoney(cost / denominator) : 0,
    );
    assert.equal(
      calc.getCell(`P${row}`).result,
      targetPriceAfterShareRounding(cost, gp * 100, share * 100, denominator),
    );
    assert.equal(
      calc.getCell(`R${row}`).result,
      roundMoney(calc.getCell(`Q${row}`).result * qty),
    );
  }
});

test('whole-cent cost weights do not gain phantom remainder priority after export', async () => {
  const input = combinedFixture();
  const initial = await buildCombinedQuoteWorkbook(input);
  const total = initial.getWorksheet('Quotation Details').getCell('C5').result;
  input.pricing.manualLines[0].costWeight = total - 160;
  input.pricing.manualLines[1].costWeight = 160;
  const book = await buildCombinedQuoteWorkbook(input);
  const calc = book.getWorksheet('Pricing Calculations');
  for (const row of [9, 10]) {
    assert.equal(calc.getCell(`D${row}`).result ?? 0, 0);
    assert.equal(calc.getCell(`E${row}`).result, row - 8);
    assert.match(calc.getCell(`B${row}`).formula, /^ROUND\(.*?,8\)$/);
  }
  assert.equal(
    book.getWorksheet('Quotation Details').getCell('E10').result,
    160,
  );
});

test('combined export includes the complete Simple Cost workbook and linked quote formulas with exact cached amounts', async () => {
  const input = combinedFixture();
  const before = structuredClone(input);
  const allocation = calculateBuCostAllocation(input.costSnapshot);
  const expected = calculatePricing(
    allocation.totalCost,
    input.pricing,
    allocation,
  );
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await buildCombinedQuoteWorkbookBytes(input));
  assert.deepEqual(input, before);
  const sheet = workbook.worksheets[0];
  assert.equal(sheet.name, 'Quotation Details');
  const simple = await buildSimpleCostWorkbook(input.costSnapshot);
  for (const original of simple.worksheets)
    assert.ok(workbook.getWorksheet(original.name));
  assert.equal(sheet.getCell('C5').result, expected.cost);
  assert.match(sheet.getCell('C5').formula, /^'Cost Statement'!B/);
  assert.equal(sheet.getCell('I5').result, expected.quoteBeforeTax);
  assert.equal(sheet.getCell('K5').result, expected.grossMarginPercent / 100);
  const costs = lineCostAmounts(expected.allocatedManualLines, expected.cost);
  for (const [index, line] of expected.allocatedManualLines.entries()) {
    const row = index + 9;
    assert.equal(sheet.getCell(`E${row}`).result, costs[index]);
    assert.equal(sheet.getCell(`I${row}`).result, line.unitPrice);
    assert.ok(sheet.getCell(`J${row}`).formula.includes(`C${row}*I${row}`));
    assert.ok(
      sheet.getCell(`I${row}`).formula.includes('Pricing Calculations'),
    );
  }
  assert.equal(sheet.getCell('L9').value, 'Target GP');
  assert.equal(sheet.getCell('L10').value, 'Saved price');
  assert.equal(sheet.getCell('M10').value, 10000.1234);
  assert.equal(workbook.getWorksheet('Pricing Calculations').state, 'hidden');
  assert.match(
    workbook.getWorksheet('Cost Detail').getCell('G6').formula,
    /Cost Calculations/,
  );
  assert.ok(workbook.getWorksheet('Cost Statement').getCell('B22').formula);
  assert.equal(sheet.getCell('E5').numFmt, '0.00%;-0.00%;"-"');
});

test('combined export freezes inputs before async work and rejects invalid pricing or costs', async () => {
  const input = combinedFixture();
  const pending = buildCombinedQuoteWorkbook(input);
  input.pricing.manualLines[0].description = 'Changed after click';
  input.costSnapshot.project.name = 'Changed after click';
  const workbook = await pending;
  assert.equal(
    workbook.getWorksheet('Quotation Details').getCell('B9').value,
    'Engineering',
  );
  assert.ok(
    !workbook
      .getWorksheet('Quotation Details')
      .getCell('A2')
      .value.includes('Changed'),
  );
  const invalid = combinedFixture();
  invalid.pricing.manualLines[0].targetGrossMargin = 100;
  await assert.rejects(buildCombinedQuoteWorkbook(invalid), /GP/);
  invalid.pricing.manualLines[0].targetGrossMargin = 50;
  invalid.costSnapshot.costRows[0].years[0].cost = -1;
  await assert.rejects(buildCombinedQuoteWorkbook(invalid), /validation|cost/i);
});

test('combined statement links structured Subcon and the complete EHS base without losing text codes', async () => {
  const input = combinedFixture();
  input.costSnapshot.manualCosts.otherServiceRate = 0.01;
  input.costSnapshot.subcontractCost = {
    mode: 'project',
    siteTypes: [],
    lines: [
      {
        id: 'subcon-1',
        code: '00017',
        description: 'Installation',
        bu: 'Network',
        unit: 'piece',
        unitPrice: 12.34,
        currency: 'SGD',
        quantities: [1, 2, 0, 0, 0],
      },
    ],
  };
  const workbook = await buildCombinedQuoteWorkbook(input);
  const statement = workbook.getWorksheet('Cost Statement');
  const subcon = workbook.getWorksheet('Subcon Detail');
  assert.equal(subcon.getCell('B5').value, '00017');
  assert.equal(subcon.getCell('I5').formula, 'SUM(K5,M5,O5,Q5,S5)');
  assert.equal(subcon.getCell('I6').formula, 'SUM(I5:I5)');
  assert.equal(subcon.getCell('K6').formula, 'SUM(K5:K5)');
  assert.ok(statement.getCell('B16').formula.includes("'Subcon Detail'!I6"));
  assert.ok(statement.getCell('B20').formula.includes('SUM(B12,B16,B17)*$B$3'));
  assert.equal(statement.getCell('B3').value, 0.01);
});

test('generated and legacy quotation modes preserve captured prices and complete cost allocation', async () => {
  for (const mode of ['single', 'scope', 'group', 'item', 'manual']) {
    const input = combinedFixture();
    input.pricing.lineMode = mode;
    delete input.pricing.manualPricingBasis;
    const allocation = calculateBuCostAllocation(input.costSnapshot);
    const result = calculatePricing(
      allocation.totalCost,
      input.pricing,
      allocation,
    );
    const workbook = await buildCombinedQuoteWorkbook(input);
    const sheet = workbook.getWorksheet('Quotation Details');
    assert.equal(sheet.getCell('I5').result, result.quoteBeforeTax);
    const serviceTotal = Number(
      sheet.getCell('I5').formula.match(/J(\d+)-G5/)[1],
    );
    assert.equal(sheet.getCell(`E${serviceTotal}`).result, result.cost);
    assert.equal(sheet.getCell(`J${serviceTotal}`).result, result.listPrice);
  }
});

/** Every emitted formula must refer only to worksheets actually included in the file. */
function assertSheetReferences(workbook) {
  const names = new Set(workbook.worksheets.map((sheet) => sheet.name));
  for (const sheet of workbook.worksheets)
    sheet.eachRow((row) =>
      row.eachCell((cell) => {
        for (const match of (cell.formula || '').matchAll(/'([^']+)'!/g))
          assert.ok(
            names.has(match[1]),
            `${sheet.name}!${cell.address} refers to omitted ${match[1]}`,
          );
      }),
    );
}

test('combined export supports summary-only and mixed selections with mandatory statement and no missing-sheet formulas', async () => {
  const input = combinedFixture();
  input.costSnapshot.subcontractCost = {
    mode: 'project',
    siteTypes: [],
    lines: [
      {
        id: 'selected-subcon',
        code: '00017',
        description: 'Installation',
        bu: 'Network',
        unit: 'lot',
        unitPrice: 12.34,
        currency: 'SGD',
        quantities: [1, 2, 0, 0, 0],
      },
    ],
  };
  const expected = calculateBuCostAllocation(input.costSnapshot).totalCost;
  for (const selectedSheets of [
    [],
    ['Summary Scope'],
    ['Cost Detail'],
    ['Subcon Detail'],
    ['Cost Detail', 'Subcon Detail'],
  ]) {
    const workbook = await buildCombinedQuoteWorkbook({
      ...input,
      selectedSheets,
    });
    assert.deepEqual(
      new Set(workbook.worksheets.map((sheet) => sheet.name)),
      new Set([
        'Quotation Details',
        'Cost Statement',
        'Pricing Calculations',
        'Category Calculations',
        ...selectedSheets,
        ...(selectedSheets.includes('Cost Detail')
          ? ['Cost Calculations']
          : []),
      ]),
    );
    assert.equal(
      workbook.getWorksheet('Quotation Details').getCell('C5').result,
      expected,
    );
    assertSheetReferences(workbook);
    const statement = workbook.getWorksheet('Cost Statement');
    assert.equal(
      Boolean(statement.getCell('B13').formula),
      selectedSheets.includes('Cost Detail'),
    );
  }
});

test('combined export captures sheet choices at click time and rejects unknown names', async () => {
  const input = { ...combinedFixture(), selectedSheets: ['Summary Scope'] };
  const pending = buildCombinedQuoteWorkbook(input);
  input.selectedSheets.push('Summary BU');
  const workbook = await pending;
  assert.ok(workbook.getWorksheet('Summary Scope'));
  assert.equal(workbook.getWorksheet('Summary BU'), undefined);
  await assert.rejects(
    buildCombinedQuoteWorkbook({
      ...combinedFixture(),
      selectedSheets: ['Unknown sheet'],
    }),
  );
});

test('combined Cost Detail matches saved Cost Input layout and statement references follow reordered grouped cells', async () => {
  const input = combinedFixture();
  input.personnelLayout = {
    grouped: true,
    yearIndex: 0,
    columns: ['scope', 'totalCost', 'Y1:cost', 'bu'],
  };
  const simple = await buildSimpleCostWorkbook(
    input.costSnapshot,
    input.personnelLayout,
  );
  const combined = await buildCombinedQuoteWorkbook(input);
  const expected = simple.getWorksheet('Cost Detail');
  const actual = combined.getWorksheet('Cost Detail');
  assert.equal(actual.rowCount, expected.rowCount);
  assert.deepEqual(actual.model.merges, expected.model.merges);
  expected.eachRow((row, index) =>
    row.eachCell((cell, column) => {
      const value = actual.getCell(index, column);
      assert.equal(
        value.formula ? value.result : value.value,
        cell.formula ? cell.result : cell.value,
      );
    }),
  );
  const statement = combined.getWorksheet('Cost Statement');
  assert.match(statement.getCell('B13').formula, /Cost Calculations/);
  assert.match(actual.getCell('B7').formula, /Cost Calculations/);
  assertSheetReferences(combined);
});

test('pricing and exported quotation use persisted Scope and Risk percentages after cost sources change', async () => {
  const input = combinedFixture();
  input.costSnapshot.costRows = input.costSnapshot.costRows
    .slice(0, 1)
    .map((row) => ({
      ...row,
      years: row.years.map((year) => ({ ...year, sites: 0, cost: 0 })),
    }));
  input.costSnapshot.manualCosts = {
    ...input.costSnapshot.manualCosts,
    localPurchasedEquipment: 60,
    inlandLogistics: 40,
    riskContingency: 20,
  };
  input.pricing.discount = 0;
  input.pricing.manualLines = [
    {
      id: 'a',
      description: 'Supply',
      quantity: 1,
      unit: 'lot',
      unitPrice: 0,
      targetGrossMargin: 50,
      costScopeAllocations: [
        { key: 'scope:equipment supply', percentage: 100 },
      ],
      riskAllocationPercent: 25,
    },
    {
      id: 'b',
      description: 'Delivery',
      quantity: 1,
      unit: 'lot',
      unitPrice: 0,
      targetGrossMargin: 50,
      costScopeAllocations: [
        { key: 'scope:inland logistics', percentage: 100 },
      ],
      riskAllocationPercent: 75,
    },
  ];
  const price = () =>
    calculatePricing(120, input.pricing, undefined, input.costSnapshot);
  assert.equal(price().valid, true);
  assert.deepEqual(
    price().allocatedManualLines.map((line) => line.costWeight),
    [65, 55],
  );
  input.pricing = JSON.parse(JSON.stringify(input.pricing));
  input.costSnapshot.manualCosts.localPurchasedEquipment = 80;
  input.costSnapshot.manualCosts.inlandLogistics = 20;
  const updated = price();
  assert.deepEqual(
    updated.allocatedManualLines.map((line) => line.costWeight),
    [85, 35],
  );
  assert.deepEqual(
    updated.allocatedManualLines.map((line) => line.unitPrice),
    [170, 70],
  );
  const workbook = await buildCombinedQuoteWorkbook(input);
  const sheet = workbook.getWorksheet('Quotation Details');
  assert.equal(sheet.getCell('E9').result, 85);
  assert.equal(sheet.getCell('E10').result, 35);
  assert.equal(sheet.getCell('I9').result, 170);
  assert.equal(sheet.getCell('I10').result, 70);
});

test('maintenance follows service lines with editable descriptions, annual totals and a discounted combined total', async () => {
  const { newMaintenanceLine } =
    await import('../features/maintenance/component-pricing.ts');
  const input = combinedFixture();
  input.maintenance = {
    pricingMode: 'components',
    startYear: 2026,
    coverageMonths: 12,
    archives: [],
    boq: [
      {
        ...newMaintenanceLine(3),
        model: 'Router',
        description: 'Core support',
        ct: 100,
        spms: 50,
        quantity: 2,
      },
      { ...newMaintenanceLine(1.5), model: 'Switch', ct: 50, quantity: 3 },
    ],
  };
  const before = structuredClone(input);
  const workbook = await buildCombinedQuoteWorkbook(input);
  assert.deepEqual(input, before);
  const sheet = workbook.getWorksheet('Quotation Details');
  const header = Array.from({ length: sheet.rowCount }, (_, i) => i + 1).find(
    (n) => sheet.getCell(`H${n}`).value === 'Yearly',
  );
  assert.ok(header);
  const first = header + 1,
    total = first + 2;
  assert.equal(sheet.getCell(`B${first}`).value, 'Core support');
  assert.equal(sheet.getCell(`C${first}`).value, 'Router');
  assert.equal(
    sheet.getCell(`F${first}`).formula,
    `ROUND(D${first}+E${first},2)`,
  );
  assert.equal(sheet.getCell(`H${first}`).result, 300);
  assert.equal(sheet.getCell(`J${first}`).result, 900);
  assert.equal(sheet.getCell(`H${total}`).result, 450);
  assert.equal(sheet.getCell(`J${total}`).result, 1125);
  assert.equal(sheet.getCell('M5').formula, `ROUND(I5+J${total},2)`);
  assert.ok(
    Math.abs(sheet.getCell('M5').result - sheet.getCell('I5').result - 1125) <
      0.001,
  );
  for (const page of workbook.worksheets)
    assert.deepEqual(page.model.merges, []);
  const reopened = new ExcelJS.Workbook();
  await reopened.xlsx.load(await workbook.xlsx.writeBuffer());
  for (const page of reopened.worksheets)
    assert.deepEqual(page.model.merges, []);
});

test('maintenance is captured before asynchronous export and invalid maintenance blocks the combined workbook', async () => {
  const { newMaintenanceLine } =
    await import('../features/maintenance/component-pricing.ts');
  const input = combinedFixture();
  input.maintenance = {
    coverageMonths: 12,
    archives: [],
    boq: [
      {
        ...newMaintenanceLine(2),
        ct: 10,
        quantity: 1,
        description: 'Original',
      },
    ],
  };
  const pending = buildCombinedQuoteWorkbook(input);
  input.maintenance.boq[0].ct = 999;
  input.maintenance.boq[0].description = 'Changed';
  const workbook = await pending;
  const sheet = workbook.getWorksheet('Quotation Details');
  assert.equal(sheet.getCell(`J${sheet.rowCount}`).result, 20);
  input.maintenance.boq[0].ct = -1;
  await assert.rejects(buildCombinedQuoteWorkbook(input), /CT/);
});

test('internal review workbook retains per-line pricing rationale', async () => {
  const source = combinedFixture();
  source.pricing.lineRemarks = {
    gp: '45% target due to delivery risk',
    fixed: 'Agreed customer ceiling',
  };
  const workbook = await buildCombinedQuoteWorkbook(source);
  const sheet = workbook.getWorksheet('Quotation Details');
  assert.equal(sheet.getCell('N8').value, 'Remark (internal)');
  assert.equal(sheet.getCell('N9').value, source.pricing.lineRemarks.gp);
  assert.equal(sheet.getCell('N10').value, source.pricing.lineRemarks.fixed);
});

test('same review generator can omit Quote while keeping statement and validating costs', async () => {
  const input = combinedFixture();
  input.pricing.targetGrossMargin = 100;
  input.pricing.manualLines = [];
  input.pricing.lineMode = 'single';
  const original = structuredClone(input);
  const workbook = await buildCombinedQuoteWorkbook({
    ...input,
    includeQuote: false,
    selectedSheets: ['Cost Detail', 'Subcon Detail', 'Summary BU'],
  });
  assert.deepEqual(
    workbook.worksheets
      .filter((sheet) => sheet.state !== 'hidden')
      .map((sheet) => sheet.name),
    ['Cost Detail', 'Subcon Detail', 'Summary BU', 'Cost Statement'],
  );
  assert.equal(workbook.getWorksheet('Quotation Details'), undefined);
  assert.equal(workbook.getWorksheet('Pricing Calculations'), undefined);
  assert.deepEqual(input, original);
  await assert.rejects(
    buildCombinedQuoteWorkbook({ ...input, includeQuote: true }),
    /margin|GP|100|pricing/i,
  );
  input.costSnapshot.costRows[0].reTypeId = 'missing-resource';
  await assert.rejects(
    buildCombinedQuoteWorkbook({ ...input, includeQuote: false }),
    /validation error/,
  );
});

test('default review selection roundtrips five visible worksheets with no omitted-sheet references', async () => {
  const { DEFAULT_REVIEW_SHEETS } =
    await import('../features/quote/review-export-sheets.ts');
  const bytes = await buildCombinedQuoteWorkbookBytes({
    ...combinedFixture(),
    selectedSheets: DEFAULT_REVIEW_SHEETS.filter(
      (id) => id !== 'Quotation Details',
    ),
  });
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(bytes);
  assert.deepEqual(
    book.worksheets
      .filter((sheet) => sheet.state !== 'hidden')
      .map((sheet) => sheet.name),
    DEFAULT_REVIEW_SHEETS,
  );
  const names = new Set(book.worksheets.map((sheet) => sheet.name));
  for (const sheet of book.worksheets)
    sheet.eachRow((row) =>
      row.eachCell((cell) => {
        if (cell.formula)
          for (const match of cell.formula.matchAll(/'([^']+)'!/g))
            assert.ok(
              names.has(match[1]),
              `Missing ${match[1]} in ${sheet.name}!${cell.address}`,
            );
      }),
    );
});
