/** Preview visibility must never write quotation data or trigger customer output. */
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { registerHooks } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';
import { makeCostSnapshot } from './helpers.mjs';
import { calculatePricing } from '../features/quote/domain.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const hookKey = Symbol.for('quote-preview-layout-hooks');
const adapter = `data:text/javascript,${encodeURIComponent(`
  import * as React from ${JSON.stringify(import.meta.resolve('react'))};
  export * from ${JSON.stringify(import.meta.resolve('react'))};
  const hooks = () => globalThis[Symbol.for('quote-preview-layout-hooks')] || React;
  export const useState = (...args) => hooks().useState(...args);
  export const useRef = (...args) => hooks().useRef(...args);
  export const useEffect = (...args) => hooks().useEffect(...args);
  export const useSyncExternalStore = (...args) => hooks().useSyncExternalStore(...args);
`)}`;
const loader = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      specifier === 'react' &&
      /\/(quote-view|quote-preview-dialog|quote-lines-editor|manual-history-form|use-personnel-table-view)\.tsx?$/.test(
        context.parentURL || '',
      )
    )
      return { url: adapter, shortCircuit: true };
    if (
      specifier.startsWith('@/') ||
      (specifier.startsWith('.') &&
        context.parentURL?.startsWith(pathToFileURL(root).href) &&
        !context.parentURL.includes('/node_modules/'))
    ) {
      const base = specifier.startsWith('@/')
        ? path.join(root, specifier.slice(2))
        : fileURLToPath(new URL(specifier, context.parentURL));
      for (const extension of ['.ts', '.tsx'])
        if (existsSync(base + extension))
          return nextResolve(pathToFileURL(base + extension).href, context);
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.endsWith('/features/cost/use-personnel-table-view.ts'))
      return {
        format: 'module',
        shortCircuit: true,
        source: `export const usePersonnelTableView = () => ({ columnSettings: { ready: true }, layout: { grouped: false, yearIndex: 'all', columns: ['scope', 'totalCost'] } });`,
      };
    if (!url.endsWith('.tsx') || url.includes('/node_modules/'))
      return nextLoad(url, context);
    return {
      format: 'module',
      shortCircuit: true,
      source: ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), {
        compilerOptions: {
          jsx: ts.JsxEmit.ReactJSX,
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ES2022,
        },
      }).outputText,
    };
  },
});
const { ReviewWorkbookExport } =
  await import('../features/quote/review-workbook-export.tsx');
const { QuoteView } = await import('../features/quote/quote-view.tsx');
const { QuoteExportDialog } =
  await import('../features/quote/quote-export-dialog.tsx');
const { QuotePreviewDialog } =
  await import('../features/quote/quote-preview-dialog.tsx');
const { ManualHistoryForm } =
  await import('../features/quote/manual-history-form.tsx');
const { QuoteLinesEditor } =
  await import('../features/quote/quote-lines-editor.tsx');
const { Dialog, DialogTrigger, DialogContent, DialogFooter } =
  await import('../components/ui/dialog.tsx');
const { SectionHeading } =
  await import('../components/workbench/section-heading.tsx');
const { QuoteNumberInput } =
  await import('../features/quote/quote-number-input.tsx');
after(() => loader.deregister());

/** Walk public component slots without executing unrelated controls or their effects. */
const walk = (node) =>
  Array.isArray(node)
    ? node.flatMap(walk)
    : React.isValidElement(node)
      ? [
          node,
          ...walk(node.props.children),
          ...walk(node.props.action),
          ...walk(node.props.items?.map((item) => item.content)),
        ]
      : [];

/** Read native labels without rendering controlled inputs or invoking their browser effects. */
const textOf = (node) =>
  Array.isArray(node)
    ? node.map(textOf).join('')
    : React.isValidElement(node)
      ? textOf(node.props.children)
      : typeof node === 'string'
        ? node
        : '';

/** Retain only local hook state while running a component's actual event handlers. */
function harness(component, props) {
  const state = [];
  let cursor = 0;
  const backend = {
    useState(initial) {
      const index = cursor++;
      state[index] ??= {
        value: typeof initial === 'function' ? initial() : initial,
      };
      return [
        state[index].value,
        (next) => {
          state[index].value =
            typeof next === 'function' ? next(state[index].value) : next;
        },
      ];
    },
    useRef(initial) {
      return (state[cursor++] ??= { current: initial });
    },
    useEffect() {},
    useSyncExternalStore(_subscribe, getSnapshot) {
      return getSnapshot();
    },
  };
  return () => {
    cursor = 0;
    globalThis[hookKey] = backend;
    try {
      return component(props);
    } finally {
      delete globalThis[hookKey];
    }
  };
}

/** Use synthetic customer content and callbacks that count every business-state write. */
function fixture(overrides = {}) {
  const snapshot = makeCostSnapshot();
  const pricing = {
    targetGrossMargin: 20,
    discount: 30,
    gstPercent: 0,
    lineMode: 'manual',
    manualTargetPrice: 250,
    manualLines: [
      {
        id: 'line-1',
        description: 'Design & engineering',
        quantity: 1,
        unit: 'lot',
        unitPrice: 100,
        allocationWeight: 40,
      },
      {
        id: 'line-2',
        description: 'Delivery\nTwo visits',
        quantity: 2,
        unit: 'visit',
        unitPrice: 75,
        allocationWeight: 60,
        priceFixed: true,
      },
    ],
    ...overrides,
  };
  let writes = 0;
  const changed = () => {
    writes++;
  };
  return {
    writes: () => writes,
    props: {
      project: snapshot.project,
      activeVersion: 'V7',
      versionState: 'Confirmed',
      totalCost: 100,
      costSnapshot: snapshot,
      costErrors: [],
      onSave: changed,
      onOpenMasterData: changed,
      onApplyProfitShare: changed,
      onExportStateChange: changed,
      exportInProgress: false,
      pricing,
      setPricing: changed,
      assumptionLibrary: [],
      quoteTemplates: [
        {
          id: 'template-1',
          name: 'Customer workbook',
          active: true,
          clientPattern: '*',
          documentTitle: 'CUSTOMER SERVICES',
          validityDays: 45,
          paymentTerms: 'Thirty days after acceptance',
          termsAndConditions: 'First condition.\nSecond condition.',
          defaultAssumptionIds: [],
        },
      ],
      selectedQuoteTemplateId: 'template-1',
      setSelectedQuoteTemplateId: changed,
      quoteAssumptions: [
        {
          id: 'assumption-tax',
          text: 'SYSTEM TAX CLAUSE MUST NOT APPEAR',
          textZh: '',
          included: true,
        },
        {
          id: 'included',
          text: 'Access is provided by the client.',
          textZh: '',
          included: true,
        },
        {
          id: 'excluded',
          text: 'INTERNAL EXCLUDED ASSUMPTION',
          textZh: '',
          included: false,
        },
      ],
      setQuoteAssumptions: changed,
      quoteHistory: [],
      setQuoteHistory: changed,
      announce: changed,
    },
  };
}

test('internal combined export is available without a customer template and respects cost and pricing errors', () => {
  const { props, writes } = fixture();
  props.quoteTemplates = [];
  props.versionState = 'Draft';
  const button = () =>
    walk(harness(QuoteView, props)()).find(
      (node) => node.type === ReviewWorkbookExport,
    );
  assert.equal(button().props.disabled, false);
  props.costErrors = ['Invalid cost'];
  assert.equal(button().props.disabled, true);
  props.costErrors = [];
  props.exportInProgress = true;
  assert.equal(button().props.disabled, true);
  assert.equal(writes(), 0);
});

test('pricing puts editable discount and outcomes above the worksheet and keeps supporting tasks in separate tabs', () => {
  const { props, writes } = fixture();
  const view = harness(QuoteView, props)();
  const nodes = walk(view);
  const panel = nodes.find(
    (node) => node.props['aria-label'] === 'Quotation pricing',
  );
  assert.ok(panel);
  const children = React.Children.toArray(panel.props.children);
  assert.equal(children[1].type, QuoteLinesEditor);
  assert.ok(
    walk(children[0]).some((node) => node.props.id === 'pricing-discount'),
  );
  const tabs = nodes.find((node) =>
    node.props.items?.some((item) => item.id === 'pricing'),
  );
  assert.deepEqual(
    tabs.props.items.map((item) => item.id),
    ['pricing', 'terms', 'maintenance', 'history'],
  );
  const heading = nodes.find(
    (node) => node.type === SectionHeading && node.props.variant === 'page',
  );
  assert.ok(
    walk(heading.props.action).some((node) => node.type === QuotePreviewDialog),
  );
  const gp = nodes.find(
    (node) =>
      node.type === QuoteNumberInput && node.props.id === 'target-gross-margin',
  );
  assert.equal(
    gp,
    undefined,
    'whole-quote GP is computed from the detail prices',
  );
  assert.equal(
    nodes.find((node) => node.props.id === 'pricing-discount').props.disabled,
    false,
  );
  assert.equal(writes(), 0);
});

test('opening and closing the preview changes only visibility and preserves every customer field', () => {
  const { props, writes } = fixture();
  const before = structuredClone({
    pricing: props.pricing,
    snapshot: props.costSnapshot,
    templates: props.quoteTemplates,
    assumptions: props.quoteAssumptions,
    history: props.quoteHistory,
  });
  const preview = walk(harness(QuoteView, props)()).find(
    (node) => node.type === QuotePreviewDialog,
  );
  const render = harness(QuotePreviewDialog, preview.props);
  let dialog = render();
  assert.equal(dialog.type, Dialog);
  assert.equal(dialog.props.open, false);
  assert.ok(walk(dialog).some((node) => node.type === DialogTrigger));
  dialog.props.onOpenChange(true);
  dialog = render();
  assert.equal(dialog.props.open, true);
  assert.equal(
    walk(dialog).find((node) => node.type === DialogFooter).props
      .showCloseButton,
    true,
  );
  const content = walk(dialog).find((node) => node.type === DialogContent);
  assert.equal(content.props.size, 'lg');
  assert.match(
    readFileSync(new URL('../styles/components.css', import.meta.url), 'utf8'),
    /max-height: calc\(100dvh - var\(--space-8\)\)/,
  );
  const article = walk(content).find(
    (node) => node.type === 'article' || node.props.as === 'article',
  );
  const html = renderToStaticMarkup(article);
  for (const text of [
    'CUSTOMER SERVICES',
    'QT-TEST-001-V7',
    'Test Client',
    'Test Service Project',
    'Design &amp; engineering',
    'Delivery',
    'Two visits',
    '45 days',
    'Thirty days after acceptance',
    'First condition.',
    'Second condition.',
    'Access is provided by the client.',
    'Grand Total',
    '250.00',
    '220.00',
    '30.00',
  ])
    assert.ok(html.includes(text), text);
  assert.doesNotMatch(
    html,
    /SYSTEM TAX CLAUSE|INTERNAL EXCLUDED ASSUMPTION|allocationWeight|priceFixed|targetGrossMargin|GST|Before Tax|After Tax|<input|<textarea|<button|<select/,
  );
  dialog.props.onOpenChange(false);
  assert.equal(render().props.open, false);
  assert.equal(
    writes(),
    0,
    'preview must not save, export, set prices or record history',
  );
  assert.deepEqual(
    {
      pricing: props.pricing,
      snapshot: props.costSnapshot,
      templates: props.quoteTemplates,
      assumptions: props.quoteAssumptions,
      history: props.quoteHistory,
    },
    before,
  );
});

test('independent line prices are shared by editor and preview with current costs and no overall target control', () => {
  const { props, writes } = fixture({
    manualPricingBasis: 'line-gp',
    manualTargetPrice: undefined,
    manualLines: [
      {
        id: 'line-1',
        description: 'Design',
        quantity: 1,
        unit: 'lot',
        unitPrice: 1,
        costWeight: 40,
        targetGrossMargin: 50,
      },
      {
        id: 'line-2',
        description: 'Delivery',
        quantity: 2,
        unit: 'visit',
        unitPrice: 1,
        costWeight: 60,
        targetGrossMargin: 75,
      },
    ],
  });
  const before = structuredClone(props.pricing);
  const nodes = walk(harness(QuoteView, props)());
  const preview = nodes.find((node) => node.type === QuotePreviewDialog).props;
  const editor = nodes.find((node) => node.type === QuoteLinesEditor).props;
  const result = calculatePricing(props.totalCost, props.pricing);
  assert.equal(result.valid, true, result.errors.join('; '));
  assert.deepEqual(editor.allocatedLines, result.allocatedManualLines);
  assert.equal(editor.gpTargetPrice, undefined);
  assert.equal(editor.costSnapshot, props.costSnapshot);
  assert.equal(editor.totalCost, props.totalCost);
  assert.equal(editor.weightedProfitShareRate, result.weightedProfitShareRate);
  assert.deepEqual(preview.lines, editor.lines);
  assert.deepEqual(
    preview.lines.map((line) => line.amount),
    [80, 240],
  );
  assert.equal(result.listPrice, 320);
  assert.equal(preview.pricing.quoteBeforeTax, 290);
  assert.deepEqual(props.pricing, before);
  assert.equal(writes(), 0);
});

test('preview displays two-decimal unit rates without changing stored precision and flags unresolved draft prices outside the customer document', () => {
  const { props } = fixture({
    manualTargetPrice: 1000,
    manualLines: [
      {
        id: 'precision',
        description: 'Precise delivery rate',
        quantity: 2.5,
        unit: 'day',
        unitPrice: 373.332,
      },
    ],
  });
  const preview = walk(harness(QuoteView, props)()).find(
    (node) => node.type === QuotePreviewDialog,
  );
  const result = preview.props.pricing;
  assert.equal(
    result.valid,
    false,
    'the line total differs from the saved legacy target',
  );
  const nodes = walk(harness(QuotePreviewDialog, preview.props)());
  const alert = nodes.find((node) => node.props.role === 'alert');
  assert.ok(alert);
  assert.match(renderToStaticMarkup(alert), /Draft has unresolved pricing/);
  const article = nodes.find(
    (node) => node.type === 'article' || node.props.as === 'article',
  );
  const html = renderToStaticMarkup(article);
  assert.match(html, /S\$ 373\.33/);
  assert.equal(props.pricing.manualLines[0].unitPrice, 373.332);
  assert.match(html, /S\$ 933\.33/);
  assert.doesNotMatch(html, /373\.34|Draft has unresolved pricing/);
});

/** Whole-quotation GP is derived from line prices; only discount remains editable in the pricing summary. */
test('quotation summary displays computed GP without whole-quote GP or tax inputs and disables line editing during export', () => {
  const { props, writes } = fixture({ gstPercent: 9 });
  const before = structuredClone(props.pricing);
  const render = harness(QuoteView, props);
  const nodes = walk(render());
  assert.equal(
    nodes.some((node) => node.props.id === 'target-gross-margin'),
    false,
  );
  assert.equal(
    nodes.some((node) => node.type === QuoteNumberInput),
    false,
  );
  assert.equal(
    nodes.some((node) =>
      /gst|tax/i.test(node.props.id || node.props['aria-label'] || ''),
    ),
    false,
  );
  const pageText = [
    ...nodes.map((node) => textOf(node)),
    ...nodes.map((node) => node.props.en || ''),
  ].join(' ');
  assert.match(pageText, /Actual Sales GP/);
  assert.match(pageText, /54\.55%/);
  assert.match(pageText, /Quote Total/);
  assert.doesNotMatch(pageText, /GST|Before Tax|After Tax|SYSTEM TAX CLAUSE/);
  const editor = nodes.find((node) => node.type === QuoteLinesEditor);
  assert.equal(editor.props.disabled, false);
  assert.equal(editor.props.totalCost, 100);
  assert.equal(editor.props.costSnapshot, props.costSnapshot);
  const preview = nodes.find((node) => node.type === QuotePreviewDialog);
  assert.equal(preview.props.pricing.gstAmount, 0);
  assert.equal(preview.props.pricing.quoteBeforeTax, 220);
  assert.equal(preview.props.pricing.quoteAfterTax, 220);
  props.exportInProgress = true;
  const locked = walk(render());
  assert.equal(
    locked.find((node) => node.type === QuoteLinesEditor).props.disabled,
    true,
  );
  assert.equal(
    locked.find((node) => node.props.id === 'pricing-discount').props.disabled,
    true,
  );
  assert.equal(writes(), 0);
  assert.deepEqual(props.pricing, before);
});

/** New manual references accept one final quotation amount while keeping the durable record shape. */
test('manual history has one Quote Total field and stores no tax amount', () => {
  const records = [];
  const render = harness(ManualHistoryForm, {
    costVersion: 'V2',
    templateId: 'customer',
    onAdd: (record) => records.push(record),
    onCancel: () => {},
  });
  const set = (label, value) => {
    const control = walk(render()).find(
      (node) =>
        (node.type === 'label' || node.props.as === 'label') &&
        textOf(node).includes(label),
    );
    assert.ok(control, label);
    walk(control)
      .find((node) => typeof node.props.onChange === 'function')
      .props.onChange({ target: { value } });
  };
  assert.doesNotMatch(textOf(render()), /GST|tax|税/);
  set('Quote number', 'HISTORY-001');
  set('Quote date', '2026-09-24');
  set('Actual cost', '100');
  set('Quote Total', '200');
  render().props.onSubmit({ preventDefault() {} });
  assert.equal(records.length, 1);
  assert.equal(records[0].quoteBeforeTax, 200);
  assert.equal(records[0].quoteAfterTax, 200);
  assert.equal(records[0].gstAmount, 0);
  assert.equal(records[0].grossMarginPercent, 50);
});

test('export entry opens requirements for draft costs and final output stays gated', () => {
  const { props } = fixture();
  props.versionState = 'Draft';
  const view = harness(QuoteView, props);
  let nodes = walk(view());
  const entry = nodes.find(
    (node) =>
      node.props.title ===
      'Choose draft or final output and review export requirements',
  );
  assert.equal(entry.props.disabled, false);
  entry.props.onClick();
  nodes = walk(view());
  const dialog = nodes.find((node) => node.type === QuoteExportDialog);
  assert.equal(dialog.props.open, true);
  assert.equal(dialog.props.finalErrors.length, 1);
  const actions = () => walk(QuoteExportDialog(dialog.props));
  assert.equal(
    actions().find(
      (node) => textOf(node) === 'Export Draft XLSX' && node.props.onClick,
    ).props.disabled,
    false,
  );
  assert.equal(
    actions().find(
      (node) => textOf(node) === 'Export Final XLSX' && node.props.onClick,
    ).props.disabled,
    true,
  );
  dialog.props.errors.push('Fix invalid unit price');
  assert.equal(
    actions().find(
      (node) => textOf(node) === 'Export Draft XLSX' && node.props.onClick,
    ).props.disabled,
    true,
  );
});

test('Preview export button downloads one XLSX without writing pricing, archive or history', async (t) => {
  const { props, writes } = fixture();
  const preview = walk(harness(QuoteView, props)()).find(
    (node) => node.type === QuotePreviewDialog,
  );
  const render = harness(QuotePreviewDialog, preview.props);
  const button = () =>
    walk(render()).find(
      (node) =>
        textOf(node) === 'Export Preview XLSX' &&
        typeof node.props.onClick === 'function',
    );
  const clicked = [],
    blobs = [];
  const originalDocument = globalThis.document;
  const previewDocument = {
    createElement(tag) {
      assert.equal(tag, 'a');
      return {
        click() {
          clicked.push({ href: this.href, fileName: this.download });
        },
      };
    },
  };
  globalThis.document = previewDocument;
  t.after(() => {
    if (originalDocument === undefined) delete globalThis.document;
    else globalThis.document = originalDocument;
  });
  t.mock.method(URL, 'createObjectURL', (blob) => {
    blobs.push(blob);
    return 'blob:preview-test';
  });
  t.mock.method(URL, 'revokeObjectURL', () => {});
  assert.equal(button().props.disabled, false);
  const action = button().props.onClick;
  const first = action();
  await action();
  await first;
  assert.equal(clicked.length, 1);
  assert.match(clicked[0].fileName, /^Preview_.*\.xlsx$/);
  assert.equal(
    blobs[0].type,
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  );
  assert.ok(blobs[0].size > 1000);
  assert.equal(writes(), 0);
  const { default: ExcelJS } = await import('exceljs');
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(await blobs[0].arrayBuffer());
  assert.match(
    JSON.stringify(book.worksheets[0].getSheetValues()),
    /PREVIEW — Internal review only/,
  );
});

test('long quote descriptions edit directly in the row and locked callbacks cannot write', () => {
  const { props } = fixture();
  const editorProps = walk(harness(QuoteView, props)()).find(
    (node) => node.type === QuoteLinesEditor,
  ).props;
  let current = structuredClone(editorProps.pricing);
  const original = structuredClone(current);
  let writes = 0;
  const view = harness(QuoteLinesEditor, {
    ...editorProps,
    setPricing: (updater) => {
      current = typeof updater === 'function' ? updater(current) : updater;
      writes++;
    },
  });
  const field = walk(view()).find(
    (node) => node.props['aria-label'] === 'Line 1 description',
  );
  assert.ok(field);
  assert.equal(field.props.rows, 1);
  const value = 'One\nTwo\nThree\nFour\nFive';
  field.props.onChange({ target: { value } });
  assert.equal(current.manualLines[0].description, value);
  assert.equal(
    current.manualLines[0].unitPrice,
    original.manualLines[0].unitPrice,
  );
  assert.doesNotMatch(textOf(view()), /Save description|Full description/);
  const locked = harness(QuoteLinesEditor, {
    ...editorProps,
    disabled: true,
    setPricing: () => {
      writes++;
    },
  });
  walk(locked())
    .find((node) => node.props['aria-label'] === 'Line 1 description')
    .props.onChange({ target: { value: 'Changed' } });
  assert.equal(writes, 1);
});

test('pricing version selector delegates valid switches without rewriting pricing and blocks busy switches', () => {
  const { props, writes } = fixture();
  const selected = [];
  props.activeVersion = 'V1';
  props.costVersions = [
    { code: 'V1', state: 'Draft' },
    { code: 'V2', state: 'Confirmed' },
  ];
  props.onSelectCostVersion = (code) => selected.push(code);
  const control = () =>
    walk(harness(QuoteView, props)()).find(
      (node) => node.props.id === 'quotation-cost-version',
    );
  assert.equal(control().props.value, 'V1');
  control().props.onChange({ target: { value: 'V2' } });
  control().props.onChange({ target: { value: 'V1' } });
  control().props.onChange({ target: { value: 'missing' } });
  assert.deepEqual(selected, ['V2']);
  props.versionSwitchDisabled = true;
  assert.equal(control().props.disabled, true);
  control().props.onChange({ target: { value: 'V2' } });
  props.versionSwitchDisabled = false;
  props.exportInProgress = true;
  assert.equal(control().props.disabled, true);
  control().props.onChange({ target: { value: 'V2' } });
  assert.deepEqual(selected, ['V2']);
  assert.equal(writes(), 0);
});
