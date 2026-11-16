import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCategoryDimensionSummary } from '../features/cost/category-dimension-summary.ts';
import {
  buildGroupCostSummary,
  buildGroupCostSections,
  categoryStatementAmounts,
} from '../features/cost/group-cost-summary.ts';
import {
  getCostStatementValues,
  getHQTravelSummary,
  roundMoney,
} from '../features/cost/domain.ts';
import { makeCostSnapshot } from './helpers.mjs';

function fixture() {
  const s = makeCostSnapshot();
  const hq = s.resourceTypes.find(
    (resource) => resource.pool === 'HQ' && resource.category !== 'subcontract',
  );
  s.costRows = ['Service A', 'Service B', ''].map((category, index) => ({
    ...structuredClone(s.costRows[0]),
    id: `r${index}`,
    category,
    groupName: 'Same group',
    scope: 'Same scope',
    bu: 'CORE',
    reTypeId: hq.id,
    inputMode: 'mandays',
    years: [0, 1, 2, 3, 4].map((i) => ({
      bucket: `Y${i + 1}`,
      sites: 0,
      mandays: i ? 0 : index + 1,
      cost: i ? 0 : (index + 1) * 100.01,
    })),
  }));
  s.travelSettings = {
    enabled: true,
    monthlyAllowance: 100,
    airfarePerTrip: 50.03,
    trips: 1,
  };
  s.manualCosts = {
    ...s.manualCosts,
    localPurchasedEquipment: 3.01,
    inlandLogistics: 2.03,
    countryWarehousing: 1.07,
    settlement: 7.09,
    nonInHouseLabour: 5.03,
    carFee: 3.03,
    otherServiceRate: 0.01,
    riskContingency: 60.05,
    categoryRiskWeights: [
      { category: 'Service A', weight: 0.8 },
      { category: 'Service B', weight: 0.2 },
    ],
  };
  const line = {
    id: 'package',
    code: 'P',
    description: 'Same scope',
    bu: 'CORE',
    unit: 'pcs',
    currency: 'SGD',
    unitPrice: 11.11,
  };
  s.subcontractCost = {
    mode: 'site-types',
    rateSettings: {
      baseYear: 2025,
      defaultUplift: 0.03,
      annualUplifts: [0.03, 0.04, 0.05, 0.06, 0.07],
    },
    lines: [{ ...line, category: 'Service A', quantities: [1, 2, 0, 0, 0] }],
    siteTypes: [
      {
        id: 'site',
        name: 'Site',
        sites: [1, 2, 0, 0, 0],
        lines: [{ ...line, category: 'Service B', quantityPerSite: 2 }],
      },
    ],
  };
  return s;
}
const categories = (s) =>
  buildGroupCostSections(
    buildGroupCostSummary(
      s.costRows,
      s.resourceTypes,
      s.travelSettings,
      s.manualCosts,
      s.subcontractCost,
      2026,
    ),
  );
const summary = (s, dimension, sections = categories(s)) =>
  buildCategoryDimensionSummary(
    s.costRows,
    dimension,
    s.resourceTypes,
    sections,
    s.subcontractCost,
    2026,
  );

test('each dimension retains option boundaries and existing category account allocations to the cent', () => {
  const s = fixture(),
    before = structuredClone(s),
    sections = categories(s);
  const statement = getCostStatementValues(
    s.costRows,
    s.resourceTypes,
    getHQTravelSummary(s.costRows, s.resourceTypes, s.travelSettings).totalCost,
    s.manualCosts,
    s.subcontractCost,
    2026,
  );
  for (const dimension of ['bu', 'scope', 'resourceType']) {
    const result = summary(s, dimension, sections);
    assert.deepEqual(
      result.map((part) => part.category),
      ['Service A', 'Service B', ''],
    );
    assert.equal(
      roundMoney(result.reduce((sum, part) => sum + part.total, 0)),
      statement.totalWithRisk,
    );
    for (const part of result) {
      const section = sections.find((item) => item.category === part.category);
      assert.equal(
        part.total,
        section.totals.total,
        `${dimension}: ${part.category}`,
      );
      const accounts = categoryStatementAmounts(section.items);
      for (const code of [
        '2.1.2',
        '2.2.1',
        '2.3.1.2',
        '2.3.1.3',
        '2.3.3',
        '2.3.4',
        '15',
      ]) {
        assert.equal(
          part.items.find((item) => item.key === `__STATEMENT__:${code}`)
            ?.cost ?? 0,
          accounts[code] ?? 0,
        );
      }
      assert.ok(
        Math.abs(
          part.items.reduce((sum, item) => sum + item.shareRatio, 0) - 1,
        ) < 1e-12,
      );
    }
    if (dimension === 'bu')
      assert.ok(
        result.every((part) =>
          part.items.some((item) => item.label === 'CORE'),
        ),
      );
  }
  assert.deepEqual(s, before);
});

test('subcontract summaries retain site quantities, annual escalation and legacy category assignments', () => {
  const s = fixture();
  const legacy = s.resourceTypes.find(
    (resource) => resource.category === 'subcontract',
  );
  assert.ok(legacy);
  s.costRows.push({
    ...structuredClone(s.costRows[0]),
    id: 'legacy',
    category: 'Service B',
    reTypeId: legacy.id,
  });
  const sections = categories(s),
    result = summary(s, 'subcontract', sections);
  for (const part of result) {
    const amounts = categoryStatementAmounts(
      sections.find((section) => section.category === part.category).items,
    );
    assert.equal(part.total, amounts['2.3.2'] ?? 0);
    assert.ok(
      !part.items.some((item) => item.key.startsWith('__STATEMENT__:')),
    );
  }
  assert.notEqual(result[0].total, result[1].total);
  assert.equal(result[2].total, 0);
  assert.deepEqual(result[2].items, []);
});

test('manual-only and zero-cost projects keep an uncategorized section without invalid shares', () => {
  const s = fixture();
  s.costRows = [];
  s.subcontractCost = undefined;
  for (const risk of [60.05, 0]) {
    s.manualCosts = { riskContingency: risk, otherServiceRate: 0 };
    for (const dimension of ['bu', 'scope', 'resourceType', 'subcontract']) {
      const result = summary(s, dimension);
      assert.equal(result.length, 1);
      assert.equal(result[0].category, '');
      assert.equal(result[0].total, dimension === 'subcontract' ? 0 : risk);
      assert.ok(
        result[0].items.every((item) => Number.isFinite(item.shareRatio)),
      );
    }
  }
});
