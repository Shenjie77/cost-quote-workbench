import assert from 'node:assert/strict';
import test from 'node:test';
import ExcelJS from 'exceljs';
import { makeCostSnapshot } from './helpers.mjs';
import {
  YEAR_BUCKETS,
  recalculateCostRows,
  getAllowanceResourceTypeIds,
  isPersonnelAllowanceApplied,
  validatePersonnelAllowanceSelection,
  getHQTravelSummary,
  getCostStatementValues,
  buildReconciledCostDimensionSummary,
  roundMoney,
  totalRowCost,
  isHQTravelEnabled,
} from '../features/cost/domain.ts';
import { validateCostExportSnapshot } from '../features/cost/validation.ts';
import { buildCostExportSnapshot } from '../features/cost/build-export-snapshot.ts';
import { buildCostWorkbookBytes } from '../features/cost/export-workbook.ts';
import { buildSimpleCostWorkbookBytes } from '../features/cost/export-simple-workbook.ts';
import { previewCostImport } from '../features/cost/import-workbook.ts';
import {
  buildGroupCostSections,
  buildGroupCostSummary,
  categoryStatementAmounts,
} from '../features/cost/group-cost-summary.ts';
import { buildCategoryDimensionSummary } from '../features/cost/category-dimension-summary.ts';

const fixture = () => {
  const snapshot = makeCostSnapshot();
  snapshot.rateSettings = {
    ...snapshot.rateSettings,
    tdStart: '2026-01-01',
    baseYear: 2026,
    defaultUplift: 0,
    annualUplifts: [0, 0, 0, 0, 0],
  };
  snapshot.resourceTypes = ['LOCAL', 'ARP', 'HQ', 'OTHER'].map(
    (pool, index) => ({
      id: `person-${pool}`,
      code: `RE-${pool}`,
      name: `${pool} Engineer`,
      category: 'internal',
      pool,
      level: 'L2',
      mandayRate: (index + 1) * 100.01,
      mandaysPerMonth: 10,
      hoursPerManday: 8,
      hqTravel: pool === 'HQ',
      effectiveFrom: '2025-01-01',
      effectiveTo: '',
      active: true,
    }),
  );
  snapshot.costRows = snapshot.resourceTypes.map((resource) => ({
    id: `cost-${resource.pool}`,
    scope: `${resource.pool} support`,
    bu: 'Services',
    reTypeId: resource.id,
    inputMode: 'mandays',
    mdPerSite: 0,
    years: YEAR_BUCKETS.map((bucket, index) => ({
      bucket,
      sites: 0,
      mandays: index + 1,
      cost: 0,
    })),
  }));
  snapshot.costRows = recalculateCostRows(
    snapshot.costRows,
    snapshot.resourceTypes,
    snapshot.rateSettings,
  );
  snapshot.travelSettings = {
    enabled: false,
    monthlyAllowance: 100,
    airfarePerTrip: 500,
    trips: 2,
  };
  snapshot.manualCosts = Object.fromEntries(
    Object.keys(snapshot.manualCosts).map((key) => [key, 0]),
  );
  return snapshot;
};
const travel = (s) =>
  getHQTravelSummary(s.costRows, s.resourceTypes, s.travelSettings);
const load = async (bytes) => {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(bytes);
  return workbook;
};
const column = (sheet, name) => {
  for (let c = 1; c <= sheet.columnCount; c++)
    if (sheet.getCell(4, c).value === name) return c;
  throw new Error(`Missing ${name}`);
};
const rowOf = (sheet, col, value) => {
  for (let r = 5; r <= sheet.rowCount; r++)
    if (sheet.getCell(r, col).value === value) return r;
  throw new Error(`Missing ${value}`);
};
const value = (cell) =>
  typeof cell.value === 'object' && cell.value !== null
    ? (cell.value.result ?? 0)
    : cell.value;

test('remote HQ and opt-in ARP splitting reconcile statement, category, dimensions and both workbooks', async () => {
  const s = fixture();
  const [local, arp, hq, other] = s.costRows;
  arp.category = 'External support';
  const remote = {
    ...structuredClone(hq),
    id: 'remote-hq',
    hqTravelExcluded: true,
  };
  s.costRows.push(remote);
  s.travelSettings.enabled = true;
  s.manualCosts.nonInHouseLabour = 25.01;
  s.manualCosts.otherServiceRate = 0.01;
  const calculate = () =>
    getCostStatementValues(
      s.costRows,
      s.resourceTypes,
      travel(s).totalCost,
      s.manualCosts,
    );
  const original = calculate();
  assert.equal(original.nonInHouseLabour, 25.01);
  s.manualCosts.splitArpLabour = true;
  const split = calculate();
  assert.equal(
    split.inHouseLabour,
    roundMoney(
      [local, hq, other, remote].reduce(
        (sum, row) => sum + totalRowCost(row),
        0,
      ),
    ),
  );
  assert.equal(split.nonInHouseLabour, roundMoney(totalRowCost(arp) + 25.01));
  assert.equal(split.labour, original.labour);
  assert.equal(split.otherService, original.otherService);
  assert.equal(split.totalWithRisk, original.totalWithRisk);
  assert.deepEqual(
    travel(s).hqRows.map((row) => row.id),
    [hq.id],
  );
  assert.equal(travel(s).totalCost, 1150);

  const groups = buildGroupCostSections(
    buildGroupCostSummary(
      s.costRows,
      s.resourceTypes,
      s.travelSettings,
      s.manualCosts,
    ),
  );
  const arpSection = groups.find((item) => item.category === arp.category);
  assert.equal(categoryStatementAmounts(arpSection.items)['2.3.1.1'], 0);
  assert.ok(
    categoryStatementAmounts(arpSection.items)['2.3.1.2'] >= totalRowCost(arp),
  );
  const scope = buildReconciledCostDimensionSummary(
    s.costRows,
    'scope',
    s.resourceTypes,
    split.travel,
    s.manualCosts,
  );
  assert.equal(
    scope.find((item) => item.key === '__STATEMENT__:2.3.1.2').cost,
    25.01,
  );
  assert.equal(
    roundMoney(scope.reduce((sum, item) => sum + item.cost, 0)),
    split.sales,
  );
  const byCategory = buildCategoryDimensionSummary(
    s.costRows,
    'scope',
    s.resourceTypes,
    groups,
  );
  assert.equal(
    roundMoney(byCategory.reduce((sum, item) => sum + item.total, 0)),
    split.totalWithRisk,
  );

  const full = await load(await buildCostWorkbookBytes(s));
  const statement = full.getWorksheet('06_Cost_Statement');
  const statementAmount = (code) =>
    value(
      statement.getCell(
        rowOf(statement, column(statement, 'Code'), code),
        column(statement, 'Total Cost (SGD)'),
      ),
    );
  assert.equal(statementAmount('2.3.1.1'), split.inHouseLabour);
  assert.equal(statementAmount('2.3.1.2'), split.nonInHouseLabour);
  assert.equal(statementAmount('2.3.1.3'), 1150);
  const detail = full.getWorksheet('01_Cost_Detail');
  assert.equal(
    detail.getCell(rowOf(detail, 1, arp.id), column(detail, 'Statement Code'))
      .value,
    '2.3.1.2',
  );
  assert.equal(
    detail.getCell(rowOf(detail, 1, remote.id), column(detail, 'HQ Travel'))
      .value,
    'No',
  );
  assert.equal(
    detail.getCell(
      rowOf(detail, 1, 'MANUAL-2-3-1-2'),
      column(detail, 'Direct Cost'),
    ).value,
    25.01,
  );
  const level = full.getWorksheet('05_Summary_RE_Level');
  assert.equal(
    value(level.getCell(level.rowCount, column(level, 'In-house Labour Cost'))),
    split.inHouseLabour,
  );

  for (const sheets of [
    undefined,
    ['Cost Statement', 'Summary Scope', 'Summary Group'],
  ]) {
    const simple = await load(
      await buildSimpleCostWorkbookBytes(s, undefined, sheets),
    );
    const statement = simple.getWorksheet('Cost Statement');
    const labourRow = Array.from(
      { length: statement.rowCount },
      (_, i) => i + 1,
    ).find((row) => statement.getCell(row, 1).text.startsWith('2.3.1.2 '));
    assert.equal(
      value(statement.getCell(labourRow, 2)),
      split.nonInHouseLabour,
    );
    assert.match(statement.getCell(labourRow, 2).formula, /\$D\$3/);
    assert.equal(statement.getCell('D3').value, 25.01);
    const summary = simple.getWorksheet('Summary Scope');
    assert.equal(
      value(summary.getCell(summary.rowCount, 4)),
      split.totalWithRisk,
    );
    const group = simple.getWorksheet('Summary Group');
    assert.equal(value(group.getCell(group.rowCount, 11)), split.totalWithRisk);
  }

  hq.hqTravelExcluded = true;
  assert.equal(travel(s).totalCost, 0);
  assert.equal(travel(s).airfareCost, 0);
  s.manualCosts.splitArpLabour = false;
  assert.equal(calculate().inHouseLabour, original.inHouseLabour);
  assert.equal(calculate().nonInHouseLabour, original.nonInHouseLabour);
});

test('explicit RE Type selection applies 3% to HQ and OTHER across all years and leaves unselected LOCAL/ARP unchanged', () => {
  const s = fixture();
  const before = structuredClone(s.costRows);
  s.rateSettings.localArpAllowanceEnabled = true;
  s.rateSettings.allowanceResourceTypeIds = ['person-HQ', 'person-OTHER'];
  s.costRows = recalculateCostRows(s.costRows, s.resourceTypes, s.rateSettings);
  assert.deepEqual(s.costRows.slice(0, 2), before.slice(0, 2));
  assert.deepEqual(
    s.costRows[2].years.map((year) => year.cost),
    [309.04, 618.07, 927.1, 1236.13, 1545.16],
  );
  assert.deepEqual(
    s.costRows[3].years.map((year) => year.cost),
    [412.05, 824.09, 1236.13, 1648.17, 2060.21],
  );
  assert.deepEqual(
    getAllowanceResourceTypeIds(s.rateSettings, s.resourceTypes),
    ['person-HQ', 'person-OTHER'],
  );
  assert.deepEqual(
    recalculateCostRows(s.costRows, s.resourceTypes, s.rateSettings),
    s.costRows,
  );
  assert.equal(
    isPersonnelAllowanceApplied(
      { ...s.resourceTypes[2], category: 'subcontract' },
      s.rateSettings,
    ),
    false,
  );
  assert.deepEqual(
    validateCostExportSnapshot(s).filter((issue) => issue.severity === 'error'),
    [],
  );
});

test('explicit empty selection disables the legacy switch while absent selection keeps legacy LOCAL/ARP behavior', () => {
  const s = fixture();
  const before = structuredClone(s.costRows);
  s.rateSettings.localArpAllowanceEnabled = true;
  s.rateSettings.allowanceResourceTypeIds = [];
  assert.deepEqual(
    recalculateCostRows(s.costRows, s.resourceTypes, s.rateSettings),
    before,
  );
  delete s.rateSettings.allowanceResourceTypeIds;
  assert.deepEqual(
    getAllowanceResourceTypeIds(s.rateSettings, s.resourceTypes),
    ['person-LOCAL', 'person-ARP'],
  );
  const legacy = recalculateCostRows(
    s.costRows,
    s.resourceTypes,
    s.rateSettings,
  );
  assert.equal(legacy[0].years[0].cost, 103.02);
  assert.equal(legacy[1].years[0].cost, 206.03);
  assert.deepEqual(legacy.slice(2), before.slice(2));
});

test('HQ travel requires explicit opt-in for new settings and never applies the personnel 3% to travel', () => {
  const s = fixture();
  s.resourceTypes[2].hqTravel = false;
  s.resourceTypes[3].hqTravel = true;
  const off = travel(s);
  assert.equal(off.enabled, false);
  assert.equal(off.required, false);
  assert.equal(off.hqMandays, 15);
  assert.equal(off.months, 1.5);
  assert.deepEqual(off.yearMandays, [1, 2, 3, 4, 5]);
  assert.deepEqual(
    [off.allowanceCost, off.airfareCost, off.totalCost],
    [0, 0, 0],
  );
  s.travelSettings.enabled = true;
  const on = travel(s);
  assert.deepEqual(
    on.hqRows.map((row) => row.reTypeId),
    ['person-HQ'],
  );
  assert.deepEqual(
    [on.allowanceCost, on.airfareCost, on.totalCost],
    [150, 1000, 1150],
  );
  s.rateSettings.allowanceResourceTypeIds = ['person-HQ'];
  s.costRows = recalculateCostRows(s.costRows, s.resourceTypes, s.rateSettings);
  assert.equal(travel(s).totalCost, 1150);
  assert.deepEqual(
    validateCostExportSnapshot(s).filter((issue) => issue.severity === 'error'),
    [],
  );
  s.costRows = s.costRows.filter((row) => row.reTypeId !== 'person-HQ');
  assert.equal(travel(s).totalCost, 0);
  assert.equal(travel(s).airfareCost, 0);
});

test('absent travel switch preserves historical HQ resource flags and saved fixture amounts', () => {
  const s = fixture();
  delete s.travelSettings.enabled;
  s.resourceTypes[2].hqTravel = false;
  s.resourceTypes[3].hqTravel = true;
  assert.deepEqual(
    travel(s).hqRows.map((row) => row.reTypeId),
    ['person-OTHER'],
  );
  assert.equal(isHQTravelEnabled(s.travelSettings), true);
  const historical = makeCostSnapshot();
  const result = travel(historical);
  assert.equal(result.hqMandays, 205);
  assert.equal(result.months, 9.4253);
  assert.equal(result.allowanceCost, 39586.26);
  assert.equal(result.airfareCost, 3400);
  assert.equal(result.totalCost, 42986.26);
  assert.equal(Object.hasOwn(historical.travelSettings, 'enabled'), false);
});

test('allowance validation rejects unknown, subcontract, duplicate and malformed IDs but accepts inactive captured personnel', () => {
  const s = fixture();
  s.resourceTypes.push({
    ...s.resourceTypes[0],
    id: 'package',
    code: 'PACKAGE',
    category: 'subcontract',
    pool: null,
    level: null,
    hqTravel: false,
  });
  for (const ids of [
    ['unknown'],
    ['package'],
    ['person-HQ', 'person-HQ'],
    [null],
    'person-HQ',
    null,
  ]) {
    s.rateSettings.allowanceResourceTypeIds = ids;
    assert.ok(
      validatePersonnelAllowanceSelection(s.rateSettings, s.resourceTypes)
        .length > 0,
    );
    assert.ok(
      validateCostExportSnapshot(s).some((issue) =>
        /ALLOWANCE_(RESOURCE|SELECTION)/.test(issue.code),
      ),
    );
  }
  s.rateSettings.allowanceResourceTypeIds = ['person-HQ'];
  s.resourceTypes[2].active = false;
  assert.deepEqual(
    validatePersonnelAllowanceSelection(s.rateSettings, s.resourceTypes),
    [],
  );
  s.travelSettings.enabled = 'false';
  assert.ok(
    validateCostExportSnapshot(s).some(
      (issue) => issue.code === 'INVALID_HQ_TRAVEL_SETTING',
    ),
  );
});

test('TD import uses selected HQ allowance and explains a base-cost mismatch without adding a second cost row', async () => {
  const s = fixture();
  s.rateSettings.allowanceResourceTypeIds = ['person-HQ'];
  const wb = new ExcelJS.Workbook(),
    sheet = wb.addWorksheet('TD');
  sheet.addRow(['Scope', 'MD', 'Cost']);
  sheet.addRow(['HQ design', 2, 600.06]);
  const bytes = new Uint8Array(await wb.xlsx.writeBuffer());
  const mapping = {
    sheet: 'TD',
    headerRow: 1,
    role: 'TD',
    mode: 'mandays',
    year: 'Y2',
    columns: {
      scope: 1,
      mandays: 2,
      cost: 3,
      bu: 0,
      resource: 0,
      sites: 0,
      mdPerSite: 0,
    },
    defaultBu: 'Services',
    defaultResource: 'person-HQ',
  };
  const mismatch = await previewCostImport(
    bytes,
    'TD.xlsx',
    mapping,
    s.resourceTypes,
    s.rateSettings,
  );
  assert.match(mismatch.issues.join('\n'), /RE-HQ 3%/);
  const preview = await previewCostImport(
    bytes,
    'TD.xlsx',
    { ...mapping, columns: { ...mapping.columns, cost: 0 } },
    s.resourceTypes,
    s.rateSettings,
  );
  assert.deepEqual(preview.issues, []);
  assert.equal(preview.rows.length, 1);
  assert.deepEqual(
    preview.rows[0].years.map((year) => year.cost),
    [0, 618.07, 0, 0, 0],
  );
  assert.match(preview.rows[0].source.importedValues, /618.07/);
  s.rateSettings.allowanceResourceTypeIds = [];
  const noAllowance = await previewCostImport(
    bytes,
    'TD.xlsx',
    mapping,
    s.resourceTypes,
    s.rateSettings,
  );
  assert.deepEqual(noAllowance.issues, []);
  assert.equal(noAllowance.rows[0].years[1].cost, 600.06);
});

test('exports show selected personnel assumptions, omit disabled travel cost, and never create allowance statement lines', async () => {
  const s = fixture();
  s.rateSettings.allowanceResourceTypeIds = ['person-HQ', 'person-OTHER'];
  s.costRows = recalculateCostRows(s.costRows, s.resourceTypes, s.rateSettings);
  const expected = getCostStatementValues(
    s.costRows,
    s.resourceTypes,
    0,
    s.manualCosts,
  ).sales;
  const wb = await load(await buildCostWorkbookBytes(s));
  const detail = wb.getWorksheet('01_Cost_Detail');
  assert.equal(detail.rowCount - 4, 4);
  for (let r = 5; r <= detail.rowCount; r++) {
    assert.equal(
      detail.getCell(r, column(detail, 'Source Kind')).value,
      'COST_INPUT',
    );
    assert.equal(detail.getCell(r, column(detail, 'HQ Travel')).value, 'No');
  }
  const assumptions = wb.getWorksheet('08_Assumptions');
  const allowanceRow = rowOf(assumptions, 2, 'Personnel allowance 3%');
  assert.equal(assumptions.getCell(allowanceRow, 3).value, 'Enabled');
  assert.match(assumptions.getCell(allowanceRow, 4).value, /RE-HQ, RE-OTHER/);
  assert.equal(
    assumptions.getCell(rowOf(assumptions, 2, 'HQ travel enabled'), 3).value,
    'Disabled',
  );
  const statement = wb.getWorksheet('06_Cost_Statement');
  assert.equal(
    value(
      statement.getCell(
        rowOf(statement, column(statement, 'Code'), '2.3.1.3'),
        column(statement, 'Total Cost (SGD)'),
      ),
    ),
    0,
  );
  assert.equal(
    value(
      statement.getCell(
        rowOf(statement, column(statement, 'Code'), '2'),
        column(statement, 'Total Cost (SGD)'),
      ),
    ),
    expected,
  );
  const simple = await load(await buildSimpleCostWorkbookBytes(s));
  const summary = simple.getWorksheet('Summary Scope');
  assert.match(summary.getCell(summary.rowCount, 4).formula, /SUM/);
  assert.equal(value(summary.getCell(summary.rowCount, 4)), expected);
  s.travelSettings.enabled = true;
  const enabled = await load(await buildCostWorkbookBytes(s));
  const enabledStatement = enabled.getWorksheet('06_Cost_Statement');
  assert.equal(
    value(
      enabledStatement.getCell(
        rowOf(enabledStatement, column(enabledStatement, 'Code'), '2.3.1.3'),
        column(enabledStatement, 'Total Cost (SGD)'),
      ),
    ),
    1150,
  );
});

test('cost export snapshot detaches selected resource IDs while preserving absent legacy fields', () => {
  const s = fixture();
  s.rateSettings.allowanceResourceTypeIds = ['person-HQ'];
  const options = {
    ...s,
    rows: s.costRows,
    activeVersion: 'V1',
    versionStatus: 'Draft',
  };
  const captured = buildCostExportSnapshot(options);
  s.rateSettings.allowanceResourceTypeIds.push('person-OTHER');
  s.travelSettings.enabled = true;
  assert.deepEqual(captured.rateSettings.allowanceResourceTypeIds, [
    'person-HQ',
  ]);
  assert.equal(captured.travelSettings.enabled, false);
  delete options.rateSettings.allowanceResourceTypeIds;
  delete options.travelSettings.enabled;
  const legacy = buildCostExportSnapshot(options);
  assert.equal(
    Object.hasOwn(legacy.rateSettings, 'allowanceResourceTypeIds'),
    false,
  );
  assert.equal(Object.hasOwn(legacy.travelSettings, 'enabled'), false);
});
