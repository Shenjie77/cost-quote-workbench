/** Workbook structure protection restricts unhiding in Excel. It is not file encryption. */
import type { Workbook } from 'exceljs';
export const DEFAULT_EXPORT_PASSWORD = '123456!';
export function validateExportPassword(password: string) {
  if (!password || password.length > 255)
    throw new Error('请输入 1–255 个字符的隐藏页签保护密码。');
}
export async function writeProtectedWorkbook(
  book: Workbook,
  password: string,
): Promise<Uint8Array> {
  validateExportPassword(password);
  const hidden = book.worksheets.filter(
    (sheet) => sheet.state === 'hidden' || sheet.state === 'veryHidden',
  );
  for (const sheet of hidden)
    await sheet.protect(password, { spinCount: 100000 });
  const bytes = new Uint8Array((await book.xlsx.writeBuffer()) as ArrayBuffer);
  if (!hidden.length) return bytes;
  // ExcelJS serializes worksheet protection but does not serialize workbook structure protection.
  // Reuse its salted SHA-512 verifier with OOXML's workbook-specific attribute names.
  const JSZip = (await import('jszip')).default;
  const zip = await JSZip.loadAsync(bytes);
  const sheetXml = await zip
    .file(`xl/worksheets/sheet${hidden[0].id}.xml`)!
    .async('string');
  const protection = sheetXml.match(/<sheetProtection\b[^>]*\/>/)?.[0];
  if (!protection) throw new Error('无法生成隐藏页签保护，请重试。');
  const attributes = ['algorithmName', 'hashValue', 'saltValue', 'spinCount']
    .map((name) => {
      const value = protection.match(new RegExp(`\\b${name}="([^"]+)"`))?.[1];
      if (!value) throw new Error('隐藏页签保护信息不完整。');
      return `workbook${name[0].toUpperCase()}${name.slice(1)}="${value}"`;
    })
    .join(' ');
  const workbookXml = await zip.file('xl/workbook.xml')!.async('string');
  const protectedXml = workbookXml.replace(
    /<(bookViews|sheets)\b/,
    `<workbookProtection lockStructure="1" ${attributes}/><$1`,
  );
  if (protectedXml === workbookXml) throw new Error('无法设置工作簿结构保护。');
  zip.file('xl/workbook.xml', protectedXml);
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
