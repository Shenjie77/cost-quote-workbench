/** Some valid third-party XLSX files omit optional row indices. ExcelJS 4 expects them explicitly. */
import type { Workbook } from 'exceljs';

export function normalizeWorksheetRows(xml: string): string {
  let previous = 0;
  return xml.replace(
    /<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g,
    (whole, attributes: string, body: string | undefined) => {
      const raw = attributes.match(/\br\s*=\s*["']([^"']*)["']/)?.[1];
      const cellRows = [
        ...(body ?? '').matchAll(
          /<c\b[^>]*\br\s*=\s*["'][A-Za-z]+([0-9]+)["']/g,
        ),
      ].map((match) => Number(match[1]));
      const number =
        raw === undefined ? (cellRows[0] ?? previous + 1) : Number(raw);
      if (
        !Number.isInteger(number) ||
        number < 1 ||
        number > 1048576 ||
        number <= previous ||
        cellRows.some((row) => row !== number)
      )
        throw new Error(
          'Excel 行号缺失或与单元格位置冲突。请用 Excel 打开源文件，另存为新的 .xlsx 后再导入；无需调整型号列设置。',
        );
      previous = number;
      return raw === undefined
        ? whole.replace('<row', `<row r="${number}"`)
        : whole;
    },
  );
}
export async function loadExcelWorkbook(bytes: Uint8Array): Promise<Workbook> {
  const ExcelJS = (await import('exceljs')).default;
  let book = new ExcelJS.Workbook();
  try {
    await book.xlsx.load(bytes as never);
    return book;
  } catch (error) {
    if (
      !(error instanceof Error) ||
      !/Invalid row number in model/.test(error.message)
    )
      throw error;
  }
  const JSZip = (await import('jszip')).default;
  const zip = await JSZip.loadAsync(bytes);
  let changed = false;
  for (const file of Object.values(zip.files)) {
    if (!/^xl\/worksheets\/[^/]+\.xml$/.test(file.name)) continue;
    const original = await file.async('string');
    const normalized = normalizeWorksheetRows(original);
    if (normalized !== original) {
      zip.file(file.name, normalized);
      changed = true;
    }
  }
  if (!changed)
    throw new Error(
      'Excel 内部行号无法读取。请用 Excel 另存为新的 .xlsx 后重试，无需调整型号列设置。',
    );
  book = new ExcelJS.Workbook();
  await book.xlsx.load(
    (await zip.generateAsync({ type: 'uint8array' })) as never,
  );
  return book;
}
