/** Readable BOQ and site-deployment sheets shared by both cost exports. */
import type { CostExportSnapshot } from './contracts.ts';
import {
  getY1Year,
  YEAR_BUCKETS,
  getActualYears,
  roundQuantity,
} from './domain.ts';
import {
  calculateSubcontractCost,
  getSubcontractRateFactors,
  subcontractCostDetails,
} from './subcontract-domain.ts';

export function addSubcontractWorkbookSheets(
  workbook: import('exceljs').Workbook,
  snapshot: CostExportSnapshot,
  includeEmptyDetail = false,
) {
  // Export assumptions even when the BOQ is empty so the captured pricing basis is reviewable.
  addSubcontractRateSheet(workbook, snapshot);
  const details = subcontractCostDetails(
    snapshot.subcontractCost,
    getY1Year(snapshot.rateSettings),
  );
  if (!details.length && !includeEmptyDetail) return;
  const years = getActualYears(snapshot.rateSettings);
  const sheet = workbook.addWorksheet('Subcon Detail');
  sheet.addRow([
    `${snapshot.project.name} · ${snapshot.costVersion.code} · Subcontract BOQ / 分包明细`,
  ]);
  sheet.addRow([
    snapshot.subcontractCost?.rateSettings
      ? `Base-year ${snapshot.subcontractCost.rateSettings.baseYear} unit prices in SGD; annual costs include Subcon uplifts and feed 2.3.2.`
      : 'Version unit prices in SGD; costs feed 2.3.2 / 本版本单价，自动汇总至 2.3.2',
  ]);
  sheet.addRow([]);
  sheet.addRow([
    'Site Type / 站型',
    'Code Number / 条目编码',
    'Description / 描述',
    'BU',
    'Unit',
    'Base Unit Price / 基准单价',
    'Qty / Site',
    'Total Qty',
    'Total Cost',
    ...YEAR_BUCKETS.flatMap((bucket, index) => [
      `${bucket} ${years[index] ?? ''} Qty`,
      `${bucket} ${years[index] ?? ''} Cost`,
    ]),
    'Category',
  ]);
  details.forEach((line) => {
    sheet.addRow([
      line.siteType || 'Project total',
      line.code,
      line.description,
      line.bu,
      line.unit,
      line.unitPrice,
      line.quantityPerSite,
      roundQuantity(line.quantities.reduce((sum, value) => sum + value, 0)),
      line.total,
      ...line.years.flatMap((value, index) => [line.quantities[index], value]),
      line.category || '',
    ]);
  });
  const totals = calculateSubcontractCost(
    snapshot.subcontractCost,
    getY1Year(snapshot.rateSettings),
  );
  sheet.addRow([
    'Total / 合计',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    totals.total,
    ...totals.years.flatMap((value) => [null, value]),
  ]);
  style(
    sheet,
    [
      24,
      22,
      46,
      22,
      12,
      20,
      16,
      18,
      22,
      ...YEAR_BUCKETS.flatMap(() => [18, 22]),
      24,
    ],
    [6, 9, ...YEAR_BUCKETS.map((_, index) => 11 + index * 2)],
  );
  // Codes belong to the captured version and remain literal text, including leading zeroes.
  sheet.getColumn(2).numFmt = '@';
  if (
    snapshot.subcontractCost?.mode === 'site-types' &&
    snapshot.subcontractCost.siteTypes.length
  ) {
    const sites = workbook.addWorksheet('Subcon Site Types');
    sites.addRow([
      `${snapshot.project.name} · ${snapshot.costVersion.code} · Annual Site Deployment / 年度站型计划`,
    ]);
    sites.addRow([
      'Each site cost is the sum of its BOQ; project shared items are listed in Subcon Detail.',
    ]);
    sites.addRow([]);
    sites.addRow([
      'Site Type / 站型',
      'Base Cost / Site',
      'Total Cost',
      ...YEAR_BUCKETS.flatMap((bucket, index) => [
        `${bucket} ${years[index] ?? ''} Sites`,
        `${bucket} ${years[index] ?? ''} Cost`,
      ]),
    ]);
    snapshot.subcontractCost.siteTypes.forEach((site, index) => {
      const result = totals.siteTypes[index];
      sites.addRow([
        site.name,
        result.unitCost,
        result.total,
        ...result.years.flatMap((value, year) => [site.sites[year], value]),
      ]);
    });
    style(
      sites,
      [30, 22, 22, ...YEAR_BUCKETS.flatMap(() => [18, 22])],
      [2, 3, ...YEAR_BUCKETS.map((_, index) => 5 + index * 2)],
    );
  }
}

/** Keeps the independent Subcon rate baseline beside annual calculated costs in both workbook formats. */
function addSubcontractRateSheet(
  workbook: import('exceljs').Workbook,
  snapshot: CostExportSnapshot,
) {
  const settings = snapshot.subcontractCost?.rateSettings;
  if (!settings) return;
  const years = getActualYears(snapshot.rateSettings);
  const factors = getSubcontractRateFactors(
    settings,
    getY1Year(snapshot.rateSettings),
  );
  const sheet = workbook.addWorksheet('Subcon Rates');
  sheet.addRow([
    `${snapshot.project.name} · ${snapshot.costVersion.code} · Subcontract Annual Rates`,
  ]);
  sheet.addRow([
    'Subcon base year is independent of personnel rates. Annual uplifts compound into the project delivery years shown below.',
  ]);
  sheet.addRow([]);
  sheet.addRow([
    'Assumption',
    'Base Year',
    'Default Uplift (%)',
    ...YEAR_BUCKETS.map((bucket, index) => `${bucket} ${years[index] ?? ''}`),
  ]);
  sheet.addRow([
    'Annual Uplift (%)',
    settings.baseYear,
    settings.defaultUplift,
    ...settings.annualUplifts,
  ]);
  sheet.addRow(['Price Factor', null, null, ...factors]);
  style(sheet, [30, 16, 24, ...YEAR_BUCKETS.map(() => 20)], []);
  for (let column = 4; column <= 8; column += 1)
    sheet.getCell(6, column).numFmt = '0.000000';
}

/** Applies the same compact workbook layout to BOQ, site deployment and rate assumptions. */
function style(
  sheet: import('exceljs').Worksheet,
  widths: number[],
  monetary: number[],
) {
  widths.forEach((width, index) => {
    sheet.getColumn(index + 1).width = width;
  });
  for (let column = 1; column <= widths.length; column += 1)
    sheet.getColumn(column).numFmt = monetary.includes(column)
      ? '"S$" #,##0.00'
      : '#,##0.####';
  sheet.mergeCells(1, 1, 1, widths.length);
  sheet.mergeCells(2, 1, 2, widths.length);
  sheet.getRow(1).font = {
    name: 'Arial',
    size: 15,
    bold: true,
    color: { argb: 'FF173A52' },
  };
  sheet.getRow(1).height = 30;
  sheet.getRow(2).height = 28;
  sheet.getRow(4).height = 34;
  sheet.getRow(4).eachCell((cell) => {
    cell.font = { name: 'Arial', bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF173A52' },
    };
  });
  sheet.eachRow((row) => {
    row.alignment = { wrapText: true, vertical: 'middle' };
    if (row.number > 4) row.height = 36;
  });
  sheet.views = [{ state: 'frozen', ySplit: 4, showGridLines: false }];
  sheet.autoFilter = {
    from: { row: 4, column: 1 },
    to: { row: sheet.rowCount, column: widths.length },
  };
  sheet.pageSetup = {
    orientation: 'landscape',
    paperSize: 9,
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    printTitlesRow: '1:4',
  };
}
