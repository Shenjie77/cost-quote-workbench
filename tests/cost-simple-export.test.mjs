import { costRowsIncludingHQTravel } from '../features/cost/group-cost-summary.ts';
import { exportTimestamp } from '../lib/file-names.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import ExcelJS from 'exceljs';
import {
  buildCostStatementRows,
  buildReconciledCostDimensionSummary,
  getCostStatementValues,
  getHQTravelSummary,
  recalculateCostRows,
  roundMoney,
  totalRowCost,
  totalRowMandays,
  totalRowSites,
  yearRowMandays,
} from '../features/cost/domain.ts';
import {
  buildSimpleCostWorkbookBytes,
  getSimpleCostWorkbookFileName,
} from '../features/cost/export-simple-workbook.ts';
import { getAvailableSimpleCostSheets } from '../features/cost/simple-export-sheets.ts';
import { makeCostSnapshot } from './helpers.mjs';

const load = async (bytes) => {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  );
  return workbook;
};
const exportFixture = async (snapshot = makeCostSnapshot()) => ({
  snapshot,
  workbook: await load(await buildSimpleCostWorkbookBytes(snapshot)),
});
const cached = (cell) => (cell.formula ? (cell.result ?? 0) : cell.value);
const values = (row, columns) =>
  Array.from({ length: columns }, (_, index) => cached(row.getCell(index + 1)));

test('simple export serializes visible business tables and Cost Input columns', async () => {
  const snapshot = makeCostSnapshot();
  snapshot.costRows[0].source = {
    fileName: 'PRIVATE-SOURCE-FILE.xlsx',
    sheet: 'PRIVATE-SOURCE-SHEET',
    row: 7,
    role: 'TD',
    sha256: 'PRIVATE-SHA256',
    importedAt: snapshot.exportedAt,
    mappingKey: 'PRIVATE-MAPPING-KEY',
  };
  snapshot.costRows[0].id = 'PRIVATE-INPUT-ID';
  const { workbook } = await exportFixture(snapshot);
  assert.deepEqual(
    workbook.worksheets
      .filter((sheet) => sheet.state !== 'hidden')
      .map((sheet) => sheet.name),
    [
      'Cost Detail',
      'Subcon Detail',
      'Summary Group',
      'Summary Scope',
      'Summary BU',
      'Summary RE Type',
      'Summary Subcon',
      'Cost Statement',
    ],
  );
  const detail = workbook.getWorksheet('Cost Detail');
  assert.equal(detail.columnCount, 23);
  assert.deepEqual(values(detail.getRow(4), 7), [
    'Scope / 服务范围',
    'BU / 业务部',
    'RE Type / 资源类型',
    'MD / Site\n单站人天',
    'Total Sites\n总站点数',
    'Total MD\n总人天',
    'Total Cost\n总成本',
  ]);
  assert.match(cached(detail.getCell('H4')), /^Y1 · /);
  assert.match(cached(detail.getCell('T4')), /^Y5 · /);
  assert.deepEqual(
    [8, 9, 10].map((column) => cached(detail.getCell(5, column))),
    ['Sites / 站点数', 'Mandays / 人天', 'Cost / 成本'],
  );
  const displayed = costRowsIncludingHQTravel(
    snapshot.costRows,
    snapshot.resourceTypes,
    snapshot.travelSettings,
  );
  displayed.forEach((row, index) => {
    const actual = detail.getRow(6 + index);
    assert.deepEqual(values(actual, 7), [
      row.scope,
      row.bu,
      snapshot.resourceTypes.find((item) => item.id === row.reTypeId).name,
      row.mdPerSite,
      totalRowSites(row),
      totalRowMandays(row),
      totalRowCost(row),
    ]);
    row.years.forEach((year, yearIndex) => {
      const firstColumn = 8 + yearIndex * 3;
      assert.equal(cached(actual.getCell(firstColumn)), year.sites);
      assert.equal(
        cached(actual.getCell(firstColumn + 1)),
        yearRowMandays(row, yearIndex),
      );
      assert.equal(
        cached(actual.getCell(firstColumn + 2)),
        roundMoney(year.cost),
      );
      assert.ok(
        [ExcelJS.ValueType.Formula, ExcelJS.ValueType.Number].includes(
          actual.getCell(firstColumn + 2).type,
        ),
      );
      assert.match(actual.getCell(firstColumn + 2).numFmt, /S\$.*0\.00/);
    });
  });
  assert.equal(cached(detail.getCell('G6')), totalRowCost(displayed[0]));
  assert.equal(
    cached(detail.getCell(detail.rowCount, 7)),
    roundMoney(displayed.reduce((sum, row) => sum + totalRowCost(row), 0)),
  );
  assert.equal(detail.views[0].xSplit, 3);
  assert.equal(detail.views[0].ySplit, 5);
  const serializedValues = [];
  workbook.eachSheet((sheet) =>
    sheet.eachRow((row) =>
      row.eachCell((cell) => serializedValues.push(cell.value)),
    ),
  );
  assert.doesNotMatch(
    JSON.stringify(serializedValues),
    /PRIVATE-|Source Kind|RE Type ID|RE Code|Statement Code|Allocation Status|Source Note|来源|__NON_RESOURCE__|__UNALLOCATED__/,
  );
});

test('simple dimensional sheets match page sorting, percentages, mandays and Total Cost with Risk', async () => {
  const { workbook, snapshot } = await exportFixture();
  const travel = getHQTravelSummary(
    snapshot.costRows,
    snapshot.resourceTypes,
    snapshot.travelSettings,
  );
  const statement = getCostStatementValues(
    snapshot.costRows,
    snapshot.resourceTypes,
    travel.totalCost,
    snapshot.manualCosts,
  );
  for (const [sheetName, dimension] of [
    ['Summary Scope', 'scope'],
    ['Summary BU', 'bu'],
    ['Summary RE Type', 'resourceType'],
  ]) {
    const sheet = workbook.getWorksheet(sheetName);
    const items = buildReconciledCostDimensionSummary(
      snapshot.costRows,
      dimension,
      snapshot.resourceTypes,
      travel.totalCost,
      snapshot.manualCosts,
      snapshot.subcontractCost,
      { includeRisk: true },
    );
    assert.equal(sheet.columnCount, 5);
    assert.deepEqual(values(sheet.getRow(4), 5), [
      'Dimension / 维度',
      'Cost Distribution / 成本分布',
      'Mandays / 人天',
      'Cost / 成本',
      'Share / 占比',
    ]);
    items.forEach((item, index) => {
      const row = sheet.getRow(5 + index);
      assert.ok(cached(row.getCell(1)).startsWith(item.label));
      assert.equal(cached(row.getCell(2)), item.cost);
      assert.equal(row.getCell(2).numFmt, ';;;');
      assert.equal(cached(row.getCell(3)), item.mandays);
      assert.equal(row.getCell(3).type, ExcelJS.ValueType.Formula);
      assert.match(row.getCell(3).numFmt, /MD/);
      assert.equal(cached(row.getCell(4)), item.cost);
      assert.equal(cached(row.getCell(5)), item.shareRatio);
      assert.equal(row.getCell(5).numFmt, '0.0%;-0.0%;"-"');
    });
    assert.equal(
      cached(sheet.getCell(sheet.rowCount, 4)),
      statement.totalWithRisk,
    );
    assert.equal(cached(sheet.getCell(sheet.rowCount, 5)), 1);
    assert.ok(sheet.conditionalFormattings.length >= items.length);
    assert.equal(sheet.conditionalFormattings[0].rules[0].type, 'dataBar');
    assert.equal(
      sheet.conditionalFormattings[0].rules[0].color.argb,
      'FF173A52',
    );
  }
});

test('simple Cost Statement keeps bilingual item and account together with page hierarchy styling', async () => {
  const { workbook, snapshot } = await exportFixture();
  const travel = getHQTravelSummary(
    snapshot.costRows,
    snapshot.resourceTypes,
    snapshot.travelSettings,
  );
  const expected = buildCostStatementRows(
    snapshot.costRows,
    snapshot.resourceTypes,
    travel.totalCost,
    snapshot.manualCosts,
  );
  const sheet = workbook.getWorksheet('Cost Statement');
  assert.equal(sheet.columnCount, 3);
  assert.equal(sheet.getCell(4, 3).value, 'Uncategorized Cost (SGD) / 成本');
  assert.deepEqual(values(sheet.getRow(4), 2), [
    'Report Item (SGD) / 报表项',
    'Total Cost (SGD) / 总成本',
  ]);
  expected.forEach((item, index) => {
    const row = sheet.getRow(5 + index);
    assert.equal(
      cached(row.getCell(1)),
      `${item.code ? `${item.code}  ` : ''}${item.en} / ${item.zh}`,
    );
    assert.equal(row.getCell(1).alignment.indent || 0, item.level);
    assert.equal(cached(row.getCell(2)), item.amount);
    assert.ok(
      [ExcelJS.ValueType.Formula, ExcelJS.ValueType.Number].includes(
        row.getCell(2).type,
      ),
    );
    assert.match(row.getCell(2).numFmt, /S\$.*0\.00/);
    const expectedFill =
      item.mode === 'grand-total'
        ? 'FF17437A'
        : item.mode === 'section'
          ? 'FFEFE0D1'
          : item.code === '15'
            ? 'FFF4E5D9'
            : item.mode === 'subtotal' || ['2.3.2', '2.3.3'].includes(item.code)
              ? 'FFE3F0EF'
              : 'FFFFFFFF';
    assert.equal(row.getCell(1).fill.fgColor.argb, expectedFill);
    assert.equal(row.getCell(2).fill.fgColor.argb, expectedFill);
    if (item.mode === 'grand-total')
      assert.equal(row.getCell(1).font.color.argb, 'FFFFFFFF');
  });
  assert.equal(
    cached(sheet.getCell(sheet.rowCount, 2)),
    expected.at(-1).amount,
  );
});

test('simple statement and dimensions use shared automatic one-percent service-cost calculation', async () => {
  const snapshot = makeCostSnapshot();
  snapshot.manualCosts.otherServiceRate = 0.01;
  snapshot.manualCosts.otherService = 999999;
  const { workbook } = await exportFixture(snapshot);
  const travel = getHQTravelSummary(
    snapshot.costRows,
    snapshot.resourceTypes,
    snapshot.travelSettings,
  );
  const statement = getCostStatementValues(
    snapshot.costRows,
    snapshot.resourceTypes,
    travel.totalCost,
    snapshot.manualCosts,
  );
  const rows = buildCostStatementRows(
    snapshot.costRows,
    snapshot.resourceTypes,
    travel.totalCost,
    snapshot.manualCosts,
  );
  const sheet = workbook.getWorksheet('Cost Statement');
  const rowIndex = rows.findIndex((row) => row.code === '2.3.4.2');
  assert.equal(
    cached(sheet.getCell(rowIndex + 5, 2)),
    roundMoney(
      (statement.labour +
        statement.subcontract +
        roundMoney(snapshot.manualCosts.settlement)) *
        0.01,
    ),
  );
  for (const name of ['Summary Scope', 'Summary BU', 'Summary RE Type']) {
    const summary = workbook.getWorksheet(name);
    assert.equal(
      cached(summary.getCell(summary.rowCount, 4)),
      statement.totalWithRisk,
    );
  }
});

test('simple export reads Confirmed and Suspended versions without mutation and detaches concurrent edits', async () => {
  for (const status of ['Confirmed', 'Suspended']) {
    const snapshot = makeCostSnapshot();
    snapshot.costVersion.status = status;
    const original = structuredClone(snapshot);
    const bytes = await buildSimpleCostWorkbookBytes(snapshot);
    assert.deepEqual(snapshot, original);
    const workbook = await load(bytes);
    assert.match(
      cached(workbook.getWorksheet('Cost Detail').getCell('A2')),
      new RegExp(status),
    );
  }
  const snapshot = makeCostSnapshot();
  const expectedName = snapshot.costRows[0].scope;
  const expectedCost = totalRowCost(
    costRowsIncludingHQTravel(
      snapshot.costRows,
      snapshot.resourceTypes,
      snapshot.travelSettings,
    )[0],
  );
  const pending = buildSimpleCostWorkbookBytes(snapshot);
  snapshot.costRows[0].scope = 'Concurrent edit after export clicked';
  snapshot.costRows[0].years[0].cost = 1;
  const workbook = await load(await pending);
  assert.equal(
    cached(workbook.getWorksheet('Cost Detail').getCell('A6')),
    expectedName,
  );
  assert.equal(
    cached(workbook.getWorksheet('Cost Detail').getCell('G6')),
    expectedCost,
  );
});

test('simple export handles direct mandays, applies shared validation and uses a safe distinct file name', async () => {
  const snapshot = makeCostSnapshot();
  const row = snapshot.costRows[0];
  row.inputMode = 'mandays';
  row.mdPerSite = 0;
  row.years = row.years.map((year, index) => ({
    ...year,
    sites: 0,
    mandays: index === 4 ? 1.2345 : 0,
  }));
  snapshot.costRows = recalculateCostRows(
    snapshot.costRows,
    snapshot.resourceTypes,
    snapshot.rateSettings,
  );
  const { workbook } = await exportFixture(snapshot);
  const detail = workbook.getWorksheet('Cost Detail');
  assert.equal(cached(detail.getCell('D6')), 0);
  assert.equal(cached(detail.getCell('E6')), 0);
  assert.equal(cached(detail.getCell('F6')), 1.2345);
  assert.equal(cached(detail.getCell('U6')), 1.2345);
  snapshot.costRows[0].reTypeId = 'missing';
  await assert.rejects(buildSimpleCostWorkbookBytes(snapshot), (error) => {
    assert.match(error.message, /validation error/);
    assert.ok(
      error.issues.some((issue) => issue.code === 'RESOURCE_TYPE_NOT_FOUND'),
    );
    return true;
  });
  snapshot.project.id = 'internal-id';
  snapshot.project.name = '../Project / test';
  snapshot.costVersion.code = 'V/2';
  assert.equal(
    getSimpleCostWorkbookFileName(snapshot),
    `Cost_Simple_..-Project - test_V-2_${exportTimestamp(snapshot.exportedAt)}.xlsx`,
  );
});

/** Compare serialized cell content, including all monetary values, across selected reports. */
const sheetValues = (sheet) =>
  Array.from({ length: sheet.rowCount }, (_, index) =>
    values(sheet.getRow(index + 1), sheet.columnCount),
  );
const sheetNames = (workbook) =>
  workbook.worksheets
    .filter((sheet) => sheet.state !== 'hidden')
    .map((sheet) => sheet.name);
const personnelLayout = () => ({
  grouped: true,
  yearIndex: 1,
  columns: ['scope', 'bu', 'Y2:cost', 'totalCost', 'action'],
});

/** A valid capture containing every conditional Simple Cost Export report. */
const completeSheetFixture = () => {
  const snapshot = makeCostSnapshot();
  snapshot.subcontractCost = {
    mode: 'site-types',
    rateSettings: {
      baseYear: 2026,
      defaultUplift: 2,
      annualUplifts: [2, 2, 2, 2, 2],
    },
    lines: [
      {
        id: 'project-install',
        code: '00123',
        description: 'Shared installation',
        bu: 'Network',
        unit: 'pcs',
        unitPrice: 50,
        currency: 'SGD',
        quantities: [1, 2, 0, 0, 0],
      },
    ],
    siteTypes: [
      {
        id: 'site-a',
        name: 'Type A',
        sites: [2, 3, 0, 0, 0],
        lines: [
          {
            id: 'site-install',
            code: '00456',
            description: 'Site installation',
            bu: 'Network',
            unit: 'pcs',
            unitPrice: 200,
            currency: 'SGD',
            quantityPerSite: 2,
          },
        ],
      },
    ],
  };
  return snapshot;
};

test('available report options match actual workbook order for default, legacy, empty and structured Subcon captures', async () => {
  const base = makeCostSnapshot();
  const complete = completeSheetFixture();
  const ratesOnly = structuredClone(complete);
  ratesOnly.subcontractCost.lines = [];
  ratesOnly.subcontractCost.siteTypes = [];
  const emptySites = structuredClone(ratesOnly);
  emptySites.subcontractCost.siteTypes = [
    { id: 'empty', name: 'Empty', sites: [0, 0, 0, 0, 0], lines: [] },
  ];
  const projectOnly = structuredClone(complete);
  projectOnly.subcontractCost.mode = 'project';
  projectOnly.subcontractCost.siteTypes = [];
  const projectWithEmptySite = structuredClone(emptySites);
  projectWithEmptySite.subcontractCost.lines = structuredClone(
    complete.subcontractCost.lines,
  );
  const noLegacy = structuredClone(base);
  noLegacy.costRows = noLegacy.costRows.filter(
    (row) =>
      noLegacy.resourceTypes.find((resource) => resource.id === row.reTypeId)
        .category !== 'subcontract',
  );
  for (const [snapshot, layout] of [
    [base, undefined],
    [base, personnelLayout()],
    [noLegacy, personnelLayout()],
    [ratesOnly, personnelLayout()],
    [emptySites, undefined],
    [projectOnly, undefined],
    [projectWithEmptySite, undefined],
    [complete, personnelLayout()],
  ]) {
    const before = structuredClone(snapshot);
    const options = getAvailableSimpleCostSheets(snapshot, layout);
    const workbook = await load(
      await buildSimpleCostWorkbookBytes(snapshot, layout),
    );
    assert.deepEqual(
      options.map((sheet) => sheet.id),
      sheetNames(workbook),
    );
    assert.ok(options.every((sheet) => sheet.label && sheet.description));
    assert.deepEqual(snapshot, before);
  }
  assert.deepEqual(
    getAvailableSimpleCostSheets(ratesOnly)
      .filter((sheet) => sheet.id.startsWith('Subcon'))
      .map((sheet) => sheet.id),
    ['Subcon Rates', 'Subcon Detail'],
  );
  assert.deepEqual(
    getAvailableSimpleCostSheets(complete, personnelLayout()).map(
      (sheet) => sheet.id,
    ),
    [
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
    ],
  );
});

test('explicit all, single and multiple sheet selections preserve existing report contents and workbook order', async () => {
  const snapshot = completeSheetFixture();
  const layout = personnelLayout();
  const baseline = await load(
    await buildSimpleCostWorkbookBytes(snapshot, layout),
  );
  const names = sheetNames(baseline);
  const requestedSets = [
    names,
    ...names.map((name) => [name]),
    ['Cost Statement', 'Summary BU', 'Subcon Detail', 'Summary BU'],
  ];
  for (const requested of requestedSets) {
    const originalSelection = [...requested];
    const workbook = await load(
      await buildSimpleCostWorkbookBytes(snapshot, layout, requested),
    );
    assert.deepEqual(
      sheetNames(workbook),
      names.filter((name) => requested.includes(name)),
    );
    for (const sheet of workbook.worksheets.filter(
      (sheet) => sheet.state !== 'hidden',
    )) {
      const expected = baseline.getWorksheet(sheet.name);
      assert.deepEqual(sheetValues(sheet), sheetValues(expected));
      assert.deepEqual(sheet.pageSetup, expected.pageSetup);
      // Group subtotal formulas reference only cells on the same selected sheet.
      sheet.eachRow((row) =>
        row.eachCell((cell) => {
          if (cell.formula) {
            for (const match of cell.formula.matchAll(/'([^']+)'!/g))
              assert.ok(workbook.getWorksheet(match[1]));
            assert.equal(typeof (cell.result ?? 0), 'number');
          }
          assert.equal(cell.numFmt, expected.getCell(cell.address).numFmt);
        }),
      );
    }
    assert.deepEqual(requested, originalSelection);
  }
});

test('empty or unavailable selections fail clearly without silently producing an empty workbook', async () => {
  const snapshot = makeCostSnapshot();
  await assert.rejects(
    buildSimpleCostWorkbookBytes(snapshot, undefined, []),
    /Select at least one sheet/,
  );
  for (const unavailable of ['Subcon Site Types', 'Legacy Subcon', 'Missing']) {
    await assert.rejects(
      buildSimpleCostWorkbookBytes(snapshot, undefined, [
        'Summary BU',
        unavailable,
      ]),
      (error) => {
        assert.match(error.message, /unavailable/);
        assert.ok(error.message.includes(unavailable));
        return true;
      },
    );
  }
});

test('summary-only exports ignore empty personnel business columns while selected Cost Detail still validates them', async () => {
  const snapshot = makeCostSnapshot();
  const hiddenPersonnel = {
    grouped: false,
    yearIndex: 0,
    columns: ['check', 'action'],
  };
  const workbook = await load(
    await buildSimpleCostWorkbookBytes(snapshot, hiddenPersonnel, [
      'Summary BU',
    ]),
  );
  const baseline = await load(await buildSimpleCostWorkbookBytes(snapshot));
  assert.deepEqual(sheetNames(workbook), ['Summary BU']);
  assert.deepEqual(
    sheetValues(workbook.getWorksheet('Summary BU')),
    sheetValues(baseline.getWorksheet('Summary BU')),
  );
  for (const selected of [
    undefined,
    ['Cost Detail'],
    ['Cost Detail', 'Summary BU'],
  ])
    await assert.rejects(
      buildSimpleCostWorkbookBytes(snapshot, hiddenPersonnel, selected),
      /at least one visible business column/,
    );
  snapshot.costRows[0].reTypeId = 'missing';
  await assert.rejects(
    buildSimpleCostWorkbookBytes(snapshot, hiddenPersonnel, ['Summary BU']),
    /validation error/,
  );
});

test('sheet selection is detached together with cost data and layout before asynchronous workbook generation', async () => {
  const snapshot = completeSheetFixture();
  const layout = personnelLayout();
  const selection = ['Cost Detail', 'Subcon Detail'];
  const baseline = await load(
    await buildSimpleCostWorkbookBytes(snapshot, layout, selection),
  );
  const pending = buildSimpleCostWorkbookBytes(snapshot, layout, selection);
  selection.splice(0, selection.length, 'Cost Statement');
  layout.columns.splice(0, layout.columns.length, 'action');
  snapshot.costRows[0].scope = 'Edited after export';
  snapshot.subcontractCost.lines[0].unitPrice = 99999;
  const workbook = await load(await pending);
  assert.deepEqual(sheetNames(workbook), ['Cost Detail', 'Subcon Detail']);
  for (const sheet of workbook.worksheets)
    assert.deepEqual(
      sheetValues(sheet),
      sheetValues(baseline.getWorksheet(sheet.name)),
    );
});
