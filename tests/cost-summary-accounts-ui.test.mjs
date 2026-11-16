import assert from 'node:assert/strict';
import test from 'node:test';
import { registerHooks } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';
import { makeCostSnapshot } from './helpers.mjs';
import {
  getCostStatementValues,
  getHQTravelSummary,
  roundMoney,
} from '../features/cost/domain.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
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
const { CostSummaryView } =
  await import('../features/cost/cost-summary-view.tsx');
const { TaskTabs } = await import('../components/workbench/task-tabs.tsx');
const { BreakdownTable } =
  await import('../features/cost/components/breakdown-table.tsx');
const { CostStatementTable } =
  await import('../features/cost/components/cost-statement-table.tsx');
const { TableRow } = await import('../components/ui/table.tsx');
const { Input } = await import('../components/ui/input.tsx');
hooks.deregister();
const walk = (node) =>
  Array.isArray(node)
    ? node.flatMap(walk)
    : React.isValidElement(node)
      ? [
          node,
          ...walk(node.props.children),
          ...(node.type === TaskTabs
            ? walk(node.props.items.map((item) => item.content))
            : []),
        ]
      : [];

test('Cost Statement opens first; locked summaries keep named accounts and a separate Subcon tab without writes', () => {
  const snapshot = makeCostSnapshot();
  snapshot.manualCosts.riskContingency = 555;
  const before = structuredClone(snapshot);
  let writes = 0;
  const travelCost = getHQTravelSummary(
    snapshot.costRows,
    snapshot.resourceTypes,
    snapshot.travelSettings,
  ).totalCost;
  const view = walk(
    CostSummaryView({
      readOnly: true,
      rows: snapshot.costRows,
      resourceTypes: snapshot.resourceTypes,
      travelCost,
      travelSettings: snapshot.travelSettings,
      manualCosts: snapshot.manualCosts,
      setManualCosts: () => writes++,
    }),
  );
  const tabs = view.find((node) => node.type === TaskTabs);
  assert.equal(tabs.props.defaultTab, 'statement');
  assert.deepEqual(
    tabs.props.items.map((item) => item.id),
    [
      'statement',
      'category',
      'group',
      'bu',
      'resource',
      'scope',
      'subcontract',
    ],
  );
  const values = getCostStatementValues(
    snapshot.costRows,
    snapshot.resourceTypes,
    travelCost,
    snapshot.manualCosts,
  );
  const breakdowns = view
    .filter((node) => node.type === BreakdownTable)
    .map(
      (node) =>
        node.props.sections?.flatMap((section) => section.items) ??
        node.props.items,
    );
  assert.equal(breakdowns.length, 5);
  assert.equal(
    roundMoney(breakdowns[0].reduce((sum, item) => sum + item.amount, 0)),
    values.totalWithRisk,
  );
  for (const items of breakdowns.slice(1, 4)) {
    assert.equal(
      roundMoney(items.reduce((sum, item) => sum + item.amount, 0)),
      values.totalWithRisk,
    );
    assert.equal(
      items.find((item) => item.name.startsWith('15 · ')).amount,
      555,
    );
    assert.ok(
      !items.some((item) => /UNALLOCATED|Non-resource|待分摊/.test(item.name)),
    );
  }
  assert.equal(
    roundMoney(breakdowns[4].reduce((sum, item) => sum + item.amount, 0)),
    values.subcontract,
  );
  assert.equal(
    view.find((node) => node.type === CostStatementTable).props.readOnly,
    true,
  );
  assert.equal(writes, 0);
  assert.deepEqual(snapshot, before);
});

test('peer service accounts share the same row style while Settlement stays editable and locked rows cannot change', () => {
  const snapshot = makeCostSnapshot();
  let manualCosts = { ...snapshot.manualCosts, otherServiceRate: 0.01 };
  let writes = 0;
  const render = (readOnly) =>
    walk(
      CostStatementTable({
        readOnly,
        rows: snapshot.costRows,
        resourceTypes: snapshot.resourceTypes,
        travelCost: 0,
        manualCosts,
        setManualCosts: (update) => {
          writes++;
          manualCosts = update(manualCosts);
        },
      }),
    );
  const nodes = render(false);
  const statementRows = nodes.filter((node) => node.type === TableRow);
  const groupClass = statementRows.find((node) => node.key === '2.3.1').props
    .tone;
  for (const code of ['2.3.2', '2.3.3', '2.3.4'])
    assert.equal(
      statementRows.find((node) => node.key === code).props.tone,
      groupClass,
    );
  const settlement = nodes.find(
    (node) =>
      node.type === Input &&
      node.props['aria-label'] === 'Settlement Cost cost in SGD',
  );
  assert.equal(settlement.props.disabled, false);
  assert.equal(settlement.props.variant, 'grid');
  settlement.props.onChange({ target: { value: '123.45' } });
  assert.equal(manualCosts.settlement, 123.45);
  assert.equal(manualCosts.otherServiceRate, 0.01);
  assert.equal(writes, 1);
  const locked = render(true).find(
    (node) =>
      node.type === Input &&
      node.props['aria-label'] === 'Settlement Cost cost in SGD',
  );
  assert.equal(locked.props.disabled, true);
  locked.props.onChange({ target: { value: '999' } });
  assert.equal(manualCosts.settlement, 123.45);
  assert.equal(writes, 1);
});

test('category dimension worksheets show separate sections, scoped percentages and reconciled subtotals', () => {
  const snapshot = makeCostSnapshot();
  snapshot.costRows = ['Service A', 'Service B'].map((category, index) => ({
    ...structuredClone(snapshot.costRows[0]),
    id: `category-${index}`,
    category,
    scope: 'Same scope',
    bu: 'Same BU',
  }));
  const nodes = walk(
    CostSummaryView({
      rows: snapshot.costRows,
      resourceTypes: snapshot.resourceTypes,
      travelCost: getHQTravelSummary(
        snapshot.costRows,
        snapshot.resourceTypes,
        snapshot.travelSettings,
      ).totalCost,
      travelSettings: snapshot.travelSettings,
      manualCosts: snapshot.manualCosts,
      setManualCosts: () => {
        throw new Error('Read-only summary must not write');
      },
    }),
  );
  const tabs = nodes.find((node) => node.type === TaskTabs).props.items;
  for (const id of ['bu', 'resource', 'scope', 'subcontract']) {
    const table = tabs.find((tab) => tab.id === id).content;
    assert.deepEqual(
      table.props.sections.map((section) => section.label),
      ['Service A', 'Service B'],
    );
    const html = renderToStaticMarkup(table);
    assert.ok(!html.includes('Option'));
    assert.match(html, /data-tone="subtotal"/);
    for (const label of [
      'Category: Service A',
      'Category: Service B',
      'Category Subtotal',
      id === 'subcontract' ? 'Total Subcontract Cost' : 'Total Cost with Risk',
      'Cost % / 分类内成本',
    ])
      assert.ok(html.includes(label), `${id}: ${label}`);
  }
});
