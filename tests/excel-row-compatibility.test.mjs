import test from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import {
  loadExcelWorkbook,
  normalizeWorksheetRows,
} from '../lib/load-excel-workbook.ts';
import { inspectServiceQuote } from '../features/maintenance/import-service-quote.ts';
import { inspectCostWorkbook } from '../features/cost/import-workbook.ts';
import { importBoq } from '../features/maintenance/domain.ts';

async function fixture() {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('Quote');
  sheet.addRow([
    'node',
    'model',
    'node info',
    'quantity',
    'LPB Unit Price (SGD)',
    'total amount of LPB price (SGD)',
    'total amount of customer price (SGD)',
  ]);
  sheet.addRow(['CT 2027']);
  sheet.getRow(2).outlineLevel = 1;
  sheet.addRow([
    '12345',
    'Router A',
    'Basic Service, Router A, per node per year',
    2,
    10,
    20,
    20,
  ]);
  sheet.getRow(3).outlineLevel = 2;
  const boq = book.addWorksheet('BOQ');
  boq.addRow(['Model', 'Quantity']);
  boq.addRow(['Device 1', 4]);
  const zip = await JSZip.loadAsync(await book.xlsx.writeBuffer());
  for (const path of ['xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml'])
    zip.file(
      path,
      (await zip.file(path).async('string')).replace(
        /(<row\b[^>]*?)\sr="\d+"/g,
        '$1',
      ),
    );
  return zip.generateAsync({ type: 'uint8array' });
}
test('reproduces Invalid row number in model and imports missing optional row indices without changing source', async () => {
  const bytes = await fixture(),
    copy = bytes.slice();
  await assert.rejects(
    new ExcelJS.Workbook().xlsx.load(bytes),
    /Invalid row number in model/,
  );
  const book = await loadExcelWorkbook(bytes);
  assert.equal(book.getWorksheet('Quote').getRow(3).outlineLevel, 2);
  assert.equal(book.getWorksheet('Quote').getCell('G3').value, 20);
  const service = await inspectServiceQuote(bytes, 'maintenance.xlsx');
  assert.equal(service.parts.length, 1);
  assert.equal(service.parts[0].model, 'Router A');
  assert.equal(service.parts[0].customer, 20);
  const info = await inspectCostWorkbook(bytes);
  assert.equal(info.sheets.length, 2);
  const boq = await importBoq(bytes, 'maintenance.xlsx', {
    sheet: 'BOQ',
    headerRow: 1,
    modelColumn: 1,
    quantityColumn: 2,
  });
  assert.equal(boq[0].model, 'Device 1');
  assert.equal(boq[0].quantity, 4);
  assert.deepEqual(bytes, copy);
});
test('preserves sparse cell coordinates and refuses conflicting or invalid explicit indices', () => {
  assert.equal(
    normalizeWorksheetRows(
      '<sheetData><row><c r="A4"/></row><row/><row r="8"><c r="B8"/></row></sheetData>',
    ),
    '<sheetData><row r="4"><c r="A4"/></row><row r="5"/><row r="8"><c r="B8"/></row></sheetData>',
  );
  for (const xml of [
    '<row r="bad"><c r="A4"/></row>',
    '<row><c r="A4"/><c r="B5"/></row>',
    '<row r="0"/>',
  ])
    assert.throws(() => normalizeWorksheetRows(xml), /行号/);
});
