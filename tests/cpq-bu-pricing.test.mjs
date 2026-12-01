import assert from 'node:assert/strict';
import test from 'node:test';
import { makeCostSnapshot } from './helpers.mjs';
import {
  buildCpqBuPricing,
  resolveCpqBuTarget,
} from '../features/cpq/bu-pricing.ts';
import { buildCategoryDimensionSummary } from '../features/cost/category-dimension-summary.ts';
import {
  buildGroupCostSections,
  buildGroupCostSummary,
} from '../features/cost/group-cost-summary.ts';
import { getY1Year } from '../features/cost/domain.ts';
import {
  emptyCpq,
  confirmMapping,
  solveCpq,
  archiveCpq,
  calculationKey,
} from '../features/cpq/domain.ts';
import { openWorkspaceRepository } from '../server/workspace-repository.mjs';
import {
  createBlankWorkspace,
  projectRecord,
} from '../features/workbench/workspace-factories.ts';

const rates = [
  { id: 'core', bu: 'core', ratePercent: 12, cpqCostPercent: 50, active: true },
];
function fixture() {
  const baseline = { ...makeCostSnapshot(), code: 'V1', state: 'Draft' };
  baseline.costRows = ['A', 'B'].map((category, index) => ({
    ...baseline.costRows[0],
    id: `row-${index}`,
    category,
    bu: 'CORE',
    years: baseline.costRows[0].years.map((year, i) => ({
      ...year,
      cost: i ? 0 : (index + 1) * 100,
    })),
  }));
  baseline.manualCosts.riskContingency = 25;
  return baseline;
}

test('CPQ costs match every Category/BU Summary row, with 50% doubling each BU cost', () => {
  const b = fixture();
  const year = getY1Year(b.rateSettings);
  const summary = buildCategoryDimensionSummary(
    b.costRows,
    'bu',
    b.resourceTypes,
    buildGroupCostSections(
      buildGroupCostSummary(
        b.costRows,
        b.resourceTypes,
        b.travelSettings,
        b.manualCosts,
        b.subcontractCost,
        year,
      ),
    ),
    b.subcontractCost,
    year,
  );
  const cpq = buildCpqBuPricing(b, rates);
  assert.deepEqual(
    cpq.map((s) => [s.category, s.items.map((r) => [r.key, r.cost])]),
    summary.map((s) => [s.category, s.items.map((r) => [r.key, r.cost])]),
  );
  assert.equal(
    cpq.find((s) => s.category === 'A').items.find((r) => r.key === 'CORE')
      .quote,
    200,
  );
  assert.equal(
    cpq.find((s) => s.category === 'B').items.find((r) => r.key === 'CORE')
      .quote,
    400,
  );
  const unallocated = cpq.flatMap((s) => s.items).filter((r) => r.unallocated);
  assert.ok(unallocated.length);
  assert.ok(unallocated.every((r) => r.quote === null));
});

test('missing, inactive, zero, nonfinite, or invalid CPQ ratios never produce a quotation', () => {
  for (const rate of [
    undefined,
    { ...rates[0], active: false },
    ...[undefined, 0, -1, 101, Infinity, NaN].map((cpqCostPercent) => ({
      ...rates[0],
      cpqCostPercent,
    })),
  ]) {
    const rows = buildCpqBuPricing(fixture(), rate ? [rate] : []);
    assert.ok(rows.flatMap((s) => s.items).every((r) => r.quote === null));
  }
});

test('CPQ target follows BU costs, ratios, and cost version while old archives remain frozen', () => {
  const b = fixture();
  let data = emptyCpq();
  data.catalog = [
    {
      code: 'S',
      scope: 'Service',
      unit: 'unit',
      unitCost: 10,
      kind: 'service',
      adjustable: true,
      active: true,
      step: 1,
      minQty: 1,
      maxQty: 1000,
      referenceQty: 1,
      tags: '',
      revision: '1',
    },
  ];
  data.draft = {
    ...data.draft,
    brief: 'Service',
    buPricingSource: { category: 'A', bu: 'CORE' },
    selections: [
      { code: 'S', quantity: 1, locked: false, weight: 1, reason: 'Service' },
    ],
  };
  data.draft = resolveCpqBuTarget(
    data.draft,
    b,
    buildCpqBuPricing(b, rates),
  ).draft;
  data = confirmMapping(data, 'Tester');
  data.draft.result = solveCpq(data, b);
  assert.equal(data.draft.result.totalCost, 200);
  assert.equal(data.draft.result.lines[0].quantity, 20);
  data = archiveCpq(data, b);
  const before = structuredClone(data.archives);
  const revised = structuredClone(b);
  revised.code = 'V2';
  revised.costRows[0].years[0].cost = 300;
  data.draft = resolveCpqBuTarget(
    data.draft,
    revised,
    buildCpqBuPricing(revised, [{ ...rates[0], cpqCostPercent: 25 }]),
  ).draft;
  assert.equal(data.draft.targetCost, 1200);
  assert.equal(data.draft.costVersion, 'V2');
  assert.notEqual(calculationKey(data, revised), data.draft.result.inputKey);
  assert.deepEqual(data.archives, before);
  const missing = resolveCpqBuTarget(data.draft, revised, []);
  assert.ok(missing.error);
  assert.equal(missing.draft.targetCost, 0);
  const manual = emptyCpq().draft;
  assert.equal(resolveCpqBuTarget(manual, revised, []).draft, manual);
});

test('global Master Data persists CPQ percentage independently of profit share and accepts old records', () => {
  const repo = openWorkspaceRepository(':memory:');
  try {
    const store = repo.globalMasterData;
    let record = store.get('profit-share');
    record = store.update('profit-share', { upsert: rates }, record.revision);
    assert.equal(store.get('profit-share').items[0].cpqCostPercent, 50);
    assert.equal(record.items[0].ratePercent, 12);
    for (const cpqCostPercent of [0, -1, 101, '50'])
      assert.throws(() =>
        store.update(
          'profit-share',
          { upsert: [{ ...rates[0], cpqCostPercent }] },
          record.revision,
        ),
      );
    const workspace = createBlankWorkspace(
      projectRecord('CPQ-BU', 'CPQ', 'Client'),
      'costing',
    );
    workspace.pricing.profitShareRates = rates;
    workspace.cpq = emptyCpq();
    workspace.cpq.draft.buPricingSource = { category: 'A', bu: 'CORE' };
    const saved = repo.save(workspace.project.id, workspace, null);
    assert.deepEqual(saved.workspace.cpq.draft.buPricingSource, {
      category: 'A',
      bu: 'CORE',
    });
    assert.equal(
      saved.workspace.pricing.profitShareRates[0].cpqCostPercent,
      50,
    );
    record = store.update('profit-share', { upsert: [{ id: 'core', cpqCostPercent: null }] }, record.revision);
    assert.equal(record.items[0].cpqCostPercent, null);
    const old = { id: 'legacy', bu: 'Legacy', ratePercent: 10, active: true };
    record = store.update('profit-share', { upsert: [old] }, record.revision);
    assert.equal(
      record.items.find((r) => r.id === 'legacy').cpqCostPercent,
      undefined,
    );
  } finally {
    repo.close();
  }
});
