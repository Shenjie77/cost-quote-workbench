import assert from 'node:assert/strict';
import test from 'node:test';
import { CellValueType } from '@univerjs/core';
import { ERROR_TYPE_SET } from '@univerjs/engine-formula';
import {
  entryWorkbook,
  readEntrySheet,
  entryTsv,
} from '../features/bulk-entry/workbook.ts';
import { parsePersonnelBulkEntry } from '../features/cost/personnel-bulk-entry.ts';
import { initialRateSettings } from '../features/cost/demo-data.ts';
import { initialResourceTypes } from '../features/master-data/demo-data.ts';
import {
  bulkTabSpec,
  previewBulkImport,
} from '../features/master-data/bulk-import-model.ts';
import { entryGridHeader as entryHeader } from '../features/bulk-entry/column-guide.ts';
import { upgradeEntryHeaders } from '../features/bulk-entry/workbook.ts';
const spec = {
  id: 'personnel',
  name: 'Personnel',
  columns: [
    { key: 'scope', label: 'Scope', kind: 'text', required: true },
    { key: 'bu', label: 'BU', kind: 'text', required: true },
    { key: 'reType', label: 'RE Type', kind: 'text', required: true },
    { key: 'mandays:0', label: 'Y1 MD', kind: 'number' },
  ],
};
function fill(doc, id, row, values) {
  doc.workbook.sheets[id].cellData[row] = Object.fromEntries(
    values.map((v, c) => [c, { v, t: typeof v === 'number' ? 2 : 1 }]),
  );
}
test('dropdowns cover only input rows and keep catalog strings intact without adding data', () => {
  const sheet = {
    id: 'catalog',
    name: 'Catalog',
    columns: [
      { key: 'id', label: 'ID', options: ['ignore'] },
      {
        key: 'code',
        label: 'Item Code',
        kind: 'text',
        options: ['000123', ' ', '000123'],
      },
      {
        key: 'description',
        label: 'Description',
        options: ['Cabling, on-site', 'Test "B"'],
      },
      {
        key: 'amount',
        label: 'Calculated',
        computed: true,
        options: ['ignore'],
      },
    ],
  };
  const doc = entryWorkbook([sheet, spec]);
  const [resource] = doc.workbook.resources;
  assert.equal(resource.name, 'SHEET_DATA_VALIDATION_PLUGIN');
  const dropdowns = JSON.parse(resource.data);
  assert.deepEqual(Object.keys(dropdowns), [sheet.id]);
  assert.deepEqual(
    dropdowns.catalog.map((rule) => JSON.parse(rule.formula1)),
    [['000123'], ['Cabling, on-site', 'Test "B"']],
  );
  for (const [i, rule] of dropdowns.catalog.entries()) {
    assert.equal(rule.type, 'list');
    assert.equal(rule.showDropDown, true);
    assert.equal(rule.showErrorMessage, false);
    assert.deepEqual(rule.ranges, [
      { startRow: 1, endRow: 1000, startColumn: i + 1, endColumn: i + 1 },
    ]);
  }
  assert.deepEqual(readEntrySheet(doc, sheet), { rows: [], issues: [] });
  fill(doc, sheet.id, 1000, ['', '000123', 'Cabling, on-site']);
  const read = readEntrySheet(doc, sheet);
  assert.deepEqual(read.issues, []);
  assert.equal(read.rows[0].values.code, '000123');
  assert.equal(read.rows[0].values.description, 'Cabling, on-site');
});

test('fixed master data choices and boolean fields use searchable lists on their own sheets', () => {
  const sheets = ['resources', 'cpq-catalog'].map((id) => ({
    id,
    name: id,
    columns: bulkTabSpec(id).columns,
    rows: [{ active: false }],
  }));
  const doc = entryWorkbook(sheets);
  const rules = JSON.parse(doc.workbook.resources[0].data);
  const choices = (sheet, key) => {
    const column = sheet.columns.findIndex((c) => c.key === key);
    const rule = rules[sheet.id].find(
      (r) => r.ranges[0].startColumn === column,
    );
    return JSON.parse(rule.formula1);
  };
  assert.deepEqual(choices(sheets[0], 'pool'), ['LOCAL', 'ARP', 'HQ', 'OTHER']);
  assert.deepEqual(choices(sheets[0], 'level'), ['L0', 'L1', 'L2', 'L3', 'L4']);
  assert.deepEqual(choices(sheets[0], 'category'), ['internal', 'subcontract']);
  assert.deepEqual(choices(sheets[0], 'hqTravel'), ['TRUE', 'FALSE']);
  assert.deepEqual(choices(sheets[1], 'kind'), ['equipment', 'service']);
  for (const sheet of sheets) {
    assert.deepEqual(choices(sheet, 'active'), ['TRUE', 'FALSE']);
    assert.equal(readEntrySheet(doc, sheet).rows[0].values.active, 'FALSE');
  }
});

test('apostrophe-forced item codes preserve digits and leading zeroes through validation and TSV', () => {
  const sheet = {
    id: 'codes',
    name: 'Codes',
    columns: [{ key: 'code', label: 'Item Code', kind: 'text' }],
  };
  for (const code of ['12345', '0012345', '12345678901234567890']) {
    const doc = entryWorkbook([sheet]);
    doc.workbook.sheets.codes.cellData[1] = {
      0: { v: code, t: CellValueType.FORCE_STRING },
    };
    const read = readEntrySheet(doc, sheet);
    assert.deepEqual(read.issues, []);
    assert.equal(read.rows[0].values.code, code);
    assert.equal(entryTsv(sheet, read.rows), `"Item Code"\n"${code}"`);
  }
});
test('formulas remain blocked even with forced text metadata, and pasted error values are rejected', () => {
  for (const cell of [
    { f: '=1+1', v: 2, t: CellValueType.NUMBER },
    { f: '=1+1', v: '2', t: CellValueType.FORCE_STRING },
    ...Array.from(ERROR_TYPE_SET, (v) => ({ v, t: CellValueType.STRING })),
  ]) {
    const doc = entryWorkbook([spec]);
    fill(doc, spec.id, 1, ['Setup', 'Network', 'LOCAL-L1', 2]);
    doc.workbook.sheets.personnel.cellData[1][0] = cell;
    assert.ok(
      readEntrySheet(doc, spec).issues.some(
        (issue) =>
          issue.row === 2 &&
          issue.column === 1 &&
          /Paste values only/.test(issue.message),
      ),
    );
  }
});
test('fixed workbook preserves named sheets, frozen headers, multiline paste and personnel cost rules', () => {
  const doc = entryWorkbook([spec]);
  fill(doc, spec.id, 1, ['Install\nand test', 'Network', 'LOCAL-L1', 2.5]);
  const read = readEntrySheet(doc, spec);
  assert.deepEqual(read.issues, []);
  const preview = parsePersonnelBulkEntry(entryTsv(spec, read.rows), {
    resources: initialResourceTypes,
    rates: initialRateSettings,
    defaultMode: 'mandays',
    defaultYear: 0,
    hasHeader: true,
    mapping: Object.fromEntries(spec.columns.map((c, i) => [i, c.key])),
  });
  assert.equal(preview.canConfirm, true, JSON.stringify(preview));
  assert.equal(preview.rows.length, 1);
  assert.equal(preview.rows[0].scope, 'Install\nand test');
  assert.ok(preview.totalCost > 0);
  assert.equal(doc.workbook.sheets.personnel.freeze.ySplit, 1);
});
test('layout damage, formula errors and data outside fixed columns block import at exact cells', () => {
  const doc = entryWorkbook([spec]);
  fill(doc, spec.id, 1, ['Setup', 'Network', 'LOCAL-L1', 2]);
  doc.workbook.sheets.personnel.cellData[0][0].v = 'Wrong';
  doc.workbook.sheets.personnel.cellData[1][3] = { f: '=1+1', v: 2, t: 2 };
  doc.workbook.sheets.personnel.cellData[1][8] = { v: 'unexpected' };
  const { issues } = readEntrySheet(doc, spec);
  assert.ok(issues.some((i) => i.row === 1 && i.column === 1));
  assert.ok(issues.some((i) => i.row === 2 && i.column === 4));
  assert.ok(issues.some((i) => i.column === 9));
  delete doc.workbook.sheets.personnel;
  assert.match(readEntrySheet(doc, spec).issues[0].message, /missing/);
});
test('master catalog keys remain text and field-only updates retain existing fields', () => {
  const raw = bulkTabSpec('project-tags');
  const sheet = {
    id: 'project-tags',
    name: 'Project Tags',
    columns: raw.columns.map((c) => ({ ...c, required: false })),
  };
  const doc = entryWorkbook([sheet]);
  const data = { id: '001', name: 'Updated tag' };
  fill(
    doc,
    sheet.id,
    1,
    sheet.columns.map((c) => data[c.key] ?? ''),
  );
  const read = readEntrySheet(doc, sheet);
  assert.deepEqual(read.issues, []);
  const preview = previewBulkImport('project-tags', read.rows, [
    { id: '001', name: 'Old tag', active: true },
  ]);
  assert.deepEqual(preview.issues, []);
  assert.equal(preview.items[0].id, '001');
  assert.equal(preview.items[0].name, 'Updated tag');
  const idColumn = sheet.columns.findIndex((c) => c.key === 'id');
  doc.workbook.sheets[sheet.id].cellData[1][idColumn].v = 1;
  assert.ok(
    readEntrySheet(doc, sheet).issues.some((i) => i.column === idColumn + 1),
  );
});

test('first-row guidance marks required fields and keeps sample values out of imported data', () => {
  const sheet = {
    id: 'service',
    name: 'Service',
    columns: [
      {
        key: 'quantity',
        label: 'Quantity',
        kind: 'number',
        required: true,
        description: 'Number of sites.',
        example: 3,
      },
      {
        key: 'quotedAmount',
        label: 'Quoted Amount',
        kind: 'number',
        computed: true,
      },
    ],
  };
  const doc = entryWorkbook([sheet]);
  assert.equal(doc.workbook.sheets.service.cellData[0][0].v, 'Quantity *');
  assert.match(
    doc.workbook.sheets.service.cellData[0][1].v,
    /Calculated — leave blank/,
  );
  assert.ok(doc.workbook.sheets.service.rowData[0].h === 56);
  assert.deepEqual(readEntrySheet(doc, sheet), { rows: [], issues: [] });
  fill(doc, 'service', 1, [3, '']);
  assert.deepEqual(readEntrySheet(doc, sheet).rows[0].values, {
    quantity: 3,
    quotedAmount: '',
  });
});

test('upgrading recognized draft headers preserves pasted rows and rejects damaged or shifted columns', () => {
  const doc = entryWorkbook([spec]);
  fill(
    doc,
    spec.id,
    0,
    spec.columns.map((c) => c.label),
  );
  fill(doc, spec.id, 1, ['Install', 'Network', 'LOCAL-L1', 2]);
  const original = structuredClone(doc);
  const upgraded = upgradeEntryHeaders(doc, [spec]);
  assert.equal(
    upgraded.workbook.sheets.personnel.cellData[0][0].v,
    entryHeader(spec.columns[0]),
  );
  assert.deepEqual(
    upgraded.workbook.sheets.personnel.cellData[1],
    doc.workbook.sheets.personnel.cellData[1],
  );
  assert.deepEqual(doc, original);
  assert.deepEqual(readEntrySheet(upgraded, spec).issues, []);
  const revised = {
    ...spec,
    columns: spec.columns.map((c) => ({
      ...c,
      description: 'Updated input guidance.',
      example: 'Updated sample',
    })),
  };
  const refreshed = upgradeEntryHeaders(upgraded, [revised]);
  assert.equal(
    refreshed.workbook.sheets.personnel.cellData[0][0].v,
    entryHeader(revised.columns[0]),
  );
  assert.deepEqual(
    refreshed.workbook.sheets.personnel.cellData[1],
    original.workbook.sheets.personnel.cellData[1],
  );
  doc.workbook.sheets.personnel.cellData[0][0].v = 'Wrong';
  assert.deepEqual(upgradeEntryHeaders(doc, [spec]), doc);
  assert.ok(readEntrySheet(doc, spec).issues.length);
});

test('new-record requirement is visible without blocking partial updates by ID', () => {
  const raw = bulkTabSpec('project-tags');
  const sheet = {
    id: raw.tab,
    name: raw.label,
    columns: raw.columns.map((c) => ({
      ...c,
      required: false,
      requiredForNew: c.required,
    })),
  };
  const doc = entryWorkbook([sheet]);
  assert.match(
    entryHeader(sheet.columns.find((c) => c.key === 'name')),
    /^Tag name\nRequired for new records/,
  );
  const values = { id: 'tag-1', active: false };
  fill(
    doc,
    sheet.id,
    1,
    sheet.columns.map((c) => values[c.key] ?? ''),
  );
  const read = readEntrySheet(doc, sheet);
  assert.deepEqual(read.issues, []);
  assert.deepEqual(
    previewBulkImport(raw.tab, read.rows, [
      { id: 'tag-1', name: 'Existing', active: true },
    ]).issues,
    [],
  );
});

test('alternative identifiers have no required stars and legacy starred drafts retain data', () => {
  const sheet = {
    id: 'subcontract',
    name: 'Subcontract',
    columns: [
      {
        key: 'code',
        label: 'Item Code',
        kind: 'text',
        requiredTogether: 'Item Code or Description is required.',
      },
      {
        key: 'description',
        label: 'Description',
        kind: 'text',
        requiredTogether: 'Item Code or Description is required.',
      },
    ],
  };
  const doc = entryWorkbook([sheet]);
  for (const column of sheet.columns)
    assert.ok(!entryHeader(column).includes('*'));
  fill(
    doc,
    sheet.id,
    0,
    sheet.columns.map(
      (c) => `${c.label} *\nItem Code or Description is required.\nSample: old`,
    ),
  );
  fill(doc, sheet.id, 1, ['SC-001', '']);
  const upgraded = upgradeEntryHeaders(doc, [sheet]);
  assert.deepEqual(readEntrySheet(upgraded, sheet).issues, []);
  assert.deepEqual(
    upgraded.workbook.sheets[sheet.id].cellData[1],
    doc.workbook.sheets[sheet.id].cellData[1],
  );
});
