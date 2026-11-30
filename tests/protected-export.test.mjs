import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import {
  writeProtectedWorkbook,
  DEFAULT_EXPORT_PASSWORD,
} from '../lib/protected-workbook.ts';
import {
  loadExportDefaults,
  saveExportDefaults,
} from '../features/quote/export-preferences.ts';

function passwordHash(password, salt, spins) {
  let hash = createHash('sha512')
    .update(Buffer.from(salt, 'base64'))
    .update(Buffer.from(password, 'utf16le'))
    .digest();
  for (let i = 0; i < spins; i++) {
    const counter = Buffer.alloc(4);
    counter.writeUInt32LE(i);
    hash = createHash('sha512').update(hash).update(counter).digest();
  }
  return hash.toString('base64');
}
test('structure protection uses the chosen password, keeps hidden calculations and editable visible values', async () => {
  for (const password of [DEFAULT_EXPORT_PASSWORD, 'Custom-密碼-42!']) {
    const book = new ExcelJS.Workbook();
    const visible = book.addWorksheet('HR Cost');
    visible.getCell('A1').value = {
      formula: "'Cost Calculations'!A1",
      result: 42,
    };
    const hidden = book.addWorksheet('Cost Calculations', { state: 'hidden' });
    hidden.getCell('A1').value = 42;
    const bytes = await writeProtectedWorkbook(book, password);
    const zip = await JSZip.loadAsync(bytes);
    const xml = await zip.file('xl/workbook.xml').async('string');
    assert.match(xml, /state="hidden"/);
    assert.match(xml, /<workbookProtection lockStructure="1"/);
    assert.ok(xml.indexOf('workbookProtection') < xml.indexOf('<sheets'));
    const attr = (name) => xml.match(new RegExp(`${name}="([^"]+)"`))[1];
    assert.equal(attr('workbookAlgorithmName'), 'SHA-512');
    assert.equal(
      attr('workbookHashValue'),
      passwordHash(
        password,
        attr('workbookSaltValue'),
        Number(attr('workbookSpinCount')),
      ),
    );
    assert.notEqual(
      attr('workbookHashValue'),
      passwordHash(
        'wrong',
        attr('workbookSaltValue'),
        Number(attr('workbookSpinCount')),
      ),
    );
    assert.ok(!xml.includes(password));
    const restored = new ExcelJS.Workbook();
    await restored.xlsx.load(bytes);
    assert.equal(restored.getWorksheet('HR Cost').getCell('A1').result, 42);
    assert.equal(restored.getWorksheet('Cost Calculations').state, 'hidden');
    assert.doesNotMatch(
      await zip.file('xl/worksheets/sheet1.xml').async('string'),
      /<sheetProtection/,
    );
    assert.match(
      await zip.file('xl/worksheets/sheet2.xml').async('string'),
      /<sheetProtection/,
    );
  }
});
test('saved defaults survive another entry point and keep statement mandatory; invalid password cannot remove protection', async () => {
  const map = new Map();
  const storage = {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => map.set(key, value),
  };
  assert.equal(loadExportDefaults(storage).password, '123456!');
  saveExportDefaults(storage, {
    sheets: ['Summary BU'],
    password: 'Custom42!',
  });
  assert.deepEqual(loadExportDefaults(storage), {
    sheets: ['Summary BU', 'Cost Statement'],
    password: 'Custom42!',
  });
  assert.throws(
    () => saveExportDefaults(storage, { sheets: [], password: '' }),
    /密码/,
  );
  await assert.rejects(
    writeProtectedWorkbook(new ExcelJS.Workbook(), ''),
    /密码/,
  );
  map.set([...map.keys()][0], '{invalid');
  assert.equal(loadExportDefaults(storage).password, '123456!');
});
