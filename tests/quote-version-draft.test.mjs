import test from 'node:test';
import assert from 'node:assert/strict';
import {
  synchronizeVersionQuoteDrafts,
  restoreVersionQuoteDraft,
} from '../features/quote/version-draft.ts';
import {
  createBlankWorkspace,
  projectRecord,
  createCostVersion,
} from '../features/workbench/workspace-factories.ts';
import { migrateWorkspaceDocument } from '../server/workspace-document.mjs';
import { openWorkspaceRepository } from '../server/workspace-repository.mjs';
import { costBaselineKey } from '../features/cpq/domain.ts';
const make = () =>
  createBlankWorkspace(
    projectRecord('QUOTE-VERSIONS', 'Version quotation test', 'Client'),
    'costing',
  );
test('legacy quotation is preserved once per version; migration remains idempotent', () => {
  const w = make();
  w.pricing.discountDescription = 'Original discount';
  w.costVersions.push(
    createCostVersion('V2', 'Draft', 'V1', w.costVersions[0]),
  );
  const migrated = migrateWorkspaceDocument(w, { workflow: false });
  assert.equal(
    migrated.quoteVersionDrafts.V1.pricing.discountDescription,
    'Original discount',
  );
  assert.equal(
    migrated.quoteVersionDrafts.V2.pricing.discountDescription,
    'Original discount',
  );
  assert.equal(
    migrateWorkspaceDocument(migrated, { workflow: false }),
    migrated,
  );
  migrated.quoteVersionDrafts.V2.pricing.discountDescription = 'Separate';
  assert.equal(
    migrated.quoteVersionDrafts.V1.pricing.discountDescription,
    'Original discount',
  );
});
test('V1 edits survive V2 edits, save, reload, clone and return without altering locked cost basis', () => {
  const repo = openWorkspaceRepository(':memory:');
  try {
    let w = migrateWorkspaceDocument(make());
    w.pricing.discountDescription = 'V1 description';
    w.pricing.lineRemarks = { a: 'V1 remark' };
    w = synchronizeVersionQuoteDrafts(w);
    const costKey = costBaselineKey(w.costVersions[0]);
    const v2 = createCostVersion('V2', 'Draft', 'V1', w.costVersions[0]);
    w.costVersions.push(v2);
    w.quoteVersionDrafts.V2 = restoreVersionQuoteDraft(w, 'V1');
    w.activeVersion = 'V2';
    Object.assign(w, restoreVersionQuoteDraft(w, 'V2'));
    w.pricing.discountDescription = 'V2 description';
    w.pricing.lineRemarks.a = 'V2 remark';
    w.quoteAssumptions = [];
    w = synchronizeVersionQuoteDrafts(w);
    const saved = repo.save(w.project.id, w, null);
    const loaded = repo.get(w.project.id).workspace;
    assert.equal(
      loaded.quoteVersionDrafts.V1.pricing.discountDescription,
      'V1 description',
    );
    assert.equal(
      loaded.quoteVersionDrafts.V2.pricing.discountDescription,
      'V2 description',
    );
    const old = restoreVersionQuoteDraft(loaded, 'V1');
    assert.equal(old.pricing.lineRemarks.a, 'V1 remark');
    assert.equal(costBaselineKey(loaded.costVersions[0]), costKey);
    old.pricing.lineRemarks.a = 'Local edit';
    assert.equal(
      loaded.quoteVersionDrafts.V1.pricing.lineRemarks.a,
      'V1 remark',
    );
    assert.ok(saved.revision);
    const legacy = structuredClone(loaded);
    delete legacy.quoteVersionDrafts;
    legacy.pricing.discountDescription = 'V2 legacy client update';
    const resaved = repo.save(w.project.id, legacy, saved.revision).workspace;
    assert.equal(
      resaved.quoteVersionDrafts.V1.pricing.discountDescription,
      'V1 description',
    );
    assert.equal(
      resaved.quoteVersionDrafts.V2.pricing.discountDescription,
      'V2 legacy client update',
    );
  } finally {
    repo.close();
  }
});
