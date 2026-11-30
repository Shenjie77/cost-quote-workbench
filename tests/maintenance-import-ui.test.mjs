/** Exercise the actual file-selection handler without writing any customer archive or workspace. */
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { registerHooks } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import React from 'react';
import ts from 'typescript';
import ExcelJS from 'exceljs';

const root = fileURLToPath(new URL('../', import.meta.url));
const stateKey = Symbol.for('maintenance-import-test-hooks');
const effectsKey = Symbol.for('maintenance-import-test-effects');
const adapter = `data:text/javascript,${encodeURIComponent(`
import * as React from ${JSON.stringify(import.meta.resolve('react'))};
export * from ${JSON.stringify(import.meta.resolve('react'))};
const hooks = () => globalThis[Symbol.for('maintenance-import-test-hooks')] || React;
export const useState = (...args) => hooks().useState(...args);
export const useRef = (...args) => hooks().useRef(...args);
export const useEffect = () => {};
export const useCallback = (fn) => fn;
`)}`;
const loader = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'next/link')
      return nextResolve('vinext/shims/link', context);
    if (
      specifier === 'react' &&
      context.parentURL?.endsWith('/service-quote-import.tsx')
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
      for (const ext of ['.ts', '.tsx'])
        if (existsSync(base + ext))
          return nextResolve(pathToFileURL(base + ext).href, context);
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.endsWith('/projects/project-files-panel.tsx'))
      return {
        format: 'module',
        shortCircuit: true,
        source: 'export function ProjectFileDropzone() {}',
      };
    if (url.endsWith('/projects/project-files.ts'))
      return {
        format: 'module',
        shortCircuit: true,
        source: `
      const effects = () => globalThis[Symbol.for('maintenance-import-test-effects')];
      export const archiveProjectFile = (...args) => effects().archive(...args);
      export const listProjectFiles = () => effects().list();
      export const deleteProjectFile = () => {throw new Error('Unexpected delete')};
      export const openArchiveFolder = () => {};
      export const projectFileDownloadUrl = () => '';
    `,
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
const { ServiceQuoteImport } =
  await import('../features/maintenance/service-quote-import.tsx');
const { ProjectFileDropzone } =
  await import('../features/projects/project-files-panel.tsx');
const { Dialog } = await import('../components/ui/dialog.tsx');
after(() => {
  loader.deregister();
  delete globalThis[effectsKey];
});
const walk = (node) =>
  Array.isArray(node)
    ? node.flatMap(walk)
    : React.isValidElement(node)
      ? [node, ...walk(node.props.children)]
      : [];
const textOf = (node) =>
  Array.isArray(node)
    ? node.map(textOf).join('')
    : React.isValidElement(node)
      ? textOf(node.props.children)
      : typeof node === 'string' || typeof node === 'number'
        ? String(node)
        : '';
const tick = () => new Promise((resolve) => setImmediate(resolve));
function harness(overrides = {}) {
  const state = [];
  let cursor = 0;
  const notices = [],
    busy = [],
    archives = [];
  let imported = 0;
  globalThis[effectsKey] = {
    list: async () => ({ files: [] }),
    archive: async (...args) => {
      archives.push(args);
      return { id: 'synthetic-file' };
    },
  };
  const props = {
    projectId: 'SYNTHETIC',
    versionCode: 'MV1',
    onSave: async () => true,
    canApply: () => true,
    onImport: () => imported++,
    onBusy: (v) => busy.push(v),
    announce: (v) => notices.push(v),
    ...overrides,
  };
  const render = () => {
    cursor = 0;
    globalThis[stateKey] = {
      useState(initial) {
        const slot = (state[cursor++] ??= {
          value: typeof initial === 'function' ? initial() : initial,
        });
        return [
          slot.value,
          (v) => {
            slot.value = typeof v === 'function' ? v(slot.value) : v;
          },
        ];
      },
      useRef(value) {
        return (state[cursor++] ??= { current: value });
      },
    };
    try {
      return ServiceQuoteImport(props);
    } finally {
      delete globalThis[stateKey];
    }
  };
  const upload = (file) =>
    walk(render())
      .find((n) => n.type === ProjectFileDropzone)
      .props.onFiles([file]);
  return { render, upload, notices, busy, archives, imported: () => imported };
}
async function workbookFile() {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('Quote');
  sheet.addRow([
    'node',
    'model',
    'node info',
    'quantity',
    'LPB Unit Price (SGD)',
    'total amount of LPB price (SGD)',
    'total amount of customer price (SGD)',
  ]);
  sheet.addRow(['CT 2027']);
  sheet.addRow([
    '12345',
    '',
    'Basic Service, Router A, per node per year',
    2,
    10,
    20,
    20,
  ]);
  const bytes = await book.xlsx.writeBuffer();
  return new File([bytes], 'synthetic.xlsx');
}
async function finish(f) {
  for (let i = 0; i < 200 && !f.busy.includes(false); i++) await tick();
  assert.equal(f.busy.at(-1), false);
}

test('selected workbook shows progress then opens real recognition preview without applying prices', async () => {
  let saved;
  const f = harness({
    onSave: () =>
      new Promise((resolve) => {
        saved = resolve;
      }),
  });
  f.upload(await workbookFile());
  assert.match(textOf(f.render()), /正在保存.*synthetic.xlsx/);
  saved(true);
  await finish(f);
  assert.equal(
    walk(f.render()).find((n) => n.type === Dialog).props.open,
    true,
  );
  assert.equal(f.archives.length, 1);
  assert.ok(f.notices.some((n) => /已识别 1 条/.test(n)));
  assert.equal(f.imported(), 0);
});
test('not-ready and post-save state changes show an error instead of silently discarding selection', async () => {
  const file = await workbookFile();
  const blocked = harness({ canApply: () => false });
  blocked.upload(file);
  assert.match(
    textOf(walk(blocked.render()).find((n) => n.props.role === 'alert')),
    /尚未就绪/,
  );
  assert.equal(blocked.archives.length, 0);
  let ready = true;
  const changed = harness({
    canApply: () => ready,
    onSave: async () => {
      ready = false;
      return true;
    },
  });
  changed.upload(file);
  await finish(changed);
  assert.match(textOf(changed.render()), /状态已改变/);
  assert.equal(changed.archives.length, 0);
});
test('save, archive and parsing failures are visible and reset busy for retry', async () => {
  const file = await workbookFile();
  for (const stage of ['save', 'archive', 'parse']) {
    const f = harness({ onSave: async () => stage !== 'save' });
    if (stage === 'archive')
      globalThis[effectsKey].archive = async () => {
        throw new Error('Archive unavailable');
      };
    f.upload(
      stage === 'parse' ? new File(['invalid workbook'], 'invalid.xlsx') : file,
    );
    await finish(f);
    assert.ok(
      walk(f.render()).some((n) => n.props.role === 'alert' && textOf(n)),
    );
    assert.ok(f.notices.length);
    assert.equal(
      walk(f.render()).find((n) => n.type === Dialog).props.open,
      false,
    );
    assert.equal(f.imported(), 0);
  }
});

test('a pending archive list refresh cannot swallow a successful file selection or delay preview', async () => {
  const f = harness();
  globalThis[effectsKey].list = () => new Promise(() => {});
  f.upload(await workbookFile());
  await finish(f);
  assert.equal(
    walk(f.render()).find((node) => node.type === Dialog).props.open,
    true,
  );
  assert.ok(f.notices.some((message) => /已识别 1 条/.test(message)));
});
