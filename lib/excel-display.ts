import type { Workbook } from 'exceljs';
import { HR_COST } from './business-labels.ts';

/** Split Excel format sections without treating a quoted/escaped semicolon as a separator. */
export function numberFormatSections(format: string): string[] {
  const sections = [''];
  let quoted = false;
  for (let i = 0; i < format.length; i++) {
    const char = format[i];
    if (char === '\\' && i + 1 < format.length) {
      sections[sections.length - 1] += char + format[++i];
    } else if (char === '"') {
      quoted = !quoted;
      sections[sections.length - 1] += char;
    } else if (char === ';' && !quoted) sections.push('');
    else sections[sections.length - 1] += char;
  }
  return sections;
}

/** Preserve precision, currency, negatives, text and dates; only replace the numeric zero section. */
export function zeroDashNumberFormat(format = 'General'): string {
  if (!format || format === 'General') return 'General;General;"-"';
  const sections = numberFormatSections(format);
  if (sections.slice(0, 3).every((section) => !section)) return format;
  const mask = format.replace(/"[^"]*"|\\.|\[[^\]]*\]/g, '');
  if (
    /\[[hms]+\]/i.test(format) ||
    /[ymdhs]/i.test(mask) ||
    !/[0#?]/.test(mask)
  )
    return format;
  // Conditional sections are governed by their predicates, not positive/negative/zero positions.
  if (/\[[<>=]/.test(format)) return format;
  const positive = sections[0];
  const negative = sections[1] ?? `-${positive}`;
  return [positive, negative, '"-"', ...sections.slice(3)].join(';');
}

/** Final formatting pass for generated exports. Values and formula references are never replaced. */
export function applyWorkbookDisplay(workbook: Workbook): void {
  for (const sheet of workbook.worksheets) {
    for (const column of sheet.columns ?? []) {
      // Assign a fresh default style: the numFmt setter overwrites explicit cell formats.
      if (column.numFmt)
        column.style = {
          ...column.style,
          numFmt: zeroDashNumberFormat(column.numFmt),
        };
    }
    sheet.eachRow((row) =>
      row.eachCell((cell) => {
        if (
          typeof cell.value === 'string' &&
          /^(?:personal|personnel)(?:\s+cost)?(?:\s*\/\s*人力成本)?$/i.test(
            cell.value.trim(),
          )
        ) {
          cell.value = cell.value.includes('人力成本')
            ? `${HR_COST.en} / ${HR_COST.zh}`
            : HR_COST.en;
        }
        const value = cell.value;
        if (
          typeof value === 'number' ||
          (value &&
            typeof value === 'object' &&
            ('formula' in value || 'sharedFormula' in value) &&
            (value.result === undefined || typeof value.result === 'number'))
        ) {
          cell.style = {
            ...cell.style,
            numFmt: zeroDashNumberFormat(cell.numFmt),
          };
        }
      }),
    );
  }
}
