import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  symlinkSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { openWorkspaceRepository } from '../server/workspace-repository.mjs';
import { createProject } from '../server/workspace-resources.mjs';
import {
  browseProjectFolder,
  resolveProjectFolderEntry,
  openProjectDocument,
} from '../server/project-folder-browser.mjs';
import { routeProjectFiles } from '../server/project-files-api.mjs';

function fixture(t) {
  const directory = mkdtempSync(path.join(tmpdir(), 'folder-browser-'));
  const repository = openWorkspaceRepository(
    path.join(directory, 'workspace.sqlite'),
  );
  t.after(() => {
    repository.close();
    rmSync(directory, { recursive: true, force: true });
  });
  createProject(repository, {
    id: 'BROWSE',
    name: 'Folder browser',
    client: 'Test',
  });
  const root = repository.files.folder('BROWSE');
  mkdirSync(path.join(root, 'Customer notes'));
  writeFileSync(
    path.join(root, 'Customer notes', '预算 #1 & final.txt'),
    'Original contents',
  );
  writeFileSync(
    path.join(root, 'Customer notes', 'tool.command'),
    'do not run',
  );
  return { directory, repository, root };
}
const action = {
  apiVersion: 'cost-workbench/local-v1',
  kind: 'ProjectFolderEntryOpenRequest',
};
async function call(repository, route, options = {}) {
  let result;
  const handled = await routeProjectFiles({
    repository,
    url: new URL(route, 'http://localhost'),
    request: { method: options.method || 'GET' },
    response: {},
    respond: (status, body) => {
      result = { status, body };
    },
    readJson: async () => options.json,
    openFolder: options.openFolder,
    openDocument: options.openDocument,
  });
  return { handled, ...result };
}

test('browser reads unmanaged files, sorts folders first, and leaves archive and business data unchanged', (t) => {
  const { repository, root } = fixture(t);
  const before = repository.get('BROWSE');
  const metadata = repository.files.list('BROWSE').files;
  writeFileSync(path.join(root, '.DS_Store'), 'hidden');
  writeFileSync(path.join(root, '~$office.xlsx'), 'temporary');
  const listed = browseProjectFolder(repository.files, 'BROWSE');
  assert.ok(
    listed.entries.some(
      (entry) => entry.name === 'Customer notes' && entry.kind === 'directory',
    ),
  );
  assert.ok(
    !listed.entries.some(
      (entry) => entry.name.startsWith('.') || entry.name.startsWith('~$'),
    ),
  );
  const nested = browseProjectFolder(
    repository.files,
    'BROWSE',
    'Customer notes',
  );
  assert.deepEqual(
    nested.entries.map((entry) => [
      entry.name,
      entry.sizeBytes,
      entry.openable,
    ]),
    [
      ['tool.command', 10, false],
      ['预算 #1 & final.txt', 17, true],
    ],
  );
  assert.equal(
    readFileSync(path.join(root, nested.entries[1].relativePath), 'utf8'),
    'Original contents',
  );
  assert.deepEqual(repository.files.list('BROWSE').files, metadata);
  assert.deepEqual(repository.get('BROWSE'), before);
});

test('directory paths reject traversal, absolute paths, foreign projects and linked entries', (t) => {
  const { repository, root, directory } = fixture(t);
  for (const candidate of [
    '../',
    '/tmp',
    'cost/../../',
    'cost//V1',
    'cost/./V1',
    'C:\\Windows',
    'cost\\..\\',
    'bad\0.txt',
  ]) {
    assert.throws(() =>
      resolveProjectFolderEntry(repository.files, 'BROWSE', candidate),
    );
  }
  assert.throws(() => browseProjectFolder(repository.files, 'OTHER'));
  symlinkSync(directory, path.join(root, 'outside'));
  symlinkSync(
    path.join(root, 'Customer notes', '预算 #1 & final.txt'),
    path.join(root, 'linked.txt'),
  );
  assert.throws(
    () =>
      resolveProjectFolderEntry(
        repository.files,
        'BROWSE',
        'outside/workspace.sqlite',
      ),
    (error) => error.status === 403,
  );
  assert.throws(
    () => resolveProjectFolderEntry(repository.files, 'BROWSE', 'linked.txt'),
    (error) => error.status === 403,
  );
  assert.ok(
    !browseProjectFolder(repository.files, 'BROWSE').entries.some((entry) =>
      /outside|linked/.test(entry.name),
    ),
  );
  assert.throws(
    () => browseProjectFolder(repository.files, 'BROWSE', 'missing'),
    (error) => error.status === 404,
  );
});

test('browse and open routes follow the relocated root and dispatch only the selected owned entry', async (t) => {
  const { repository, root, directory } = fixture(t);
  const moved = repository.files.moveProject('BROWSE', {
    projectPath: path.join(directory, 'Moved'),
    expectedProjectPath: root,
  });
  const relative = 'Customer notes/预算 #1 & final.txt';
  const response = await call(
    repository,
    '/api/local/projects/BROWSE/files/browse?path=Customer+notes',
  );
  assert.equal(response.body.data.projectPath, moved.projectPath);
  assert.equal(response.body.data.entries.length, 2);
  const opened = [];
  await call(
    repository,
    `/api/local/projects/BROWSE/files/open-entry?${new URLSearchParams({ path: relative })}`,
    {
      method: 'POST',
      json: action,
      openDocument: async (filename) => opened.push(filename),
    },
  );
  await call(
    repository,
    '/api/local/projects/BROWSE/files/open-entry?path=Customer+notes',
    {
      method: 'POST',
      json: action,
      openFolder: async (folder) => opened.push(folder),
    },
  );
  assert.deepEqual(opened, [
    path.join(moved.projectPath, relative),
    path.join(moved.projectPath, 'Customer notes'),
  ]);
});

test('browser routes validate methods, envelopes and duplicate queries and retain launcher errors', async (t) => {
  const { repository } = fixture(t);
  const endpoint = '/api/local/projects/BROWSE/files/';
  await assert.rejects(
    call(repository, endpoint + 'browse', { method: 'POST' }),
    (error) => error.status === 405,
  );
  await assert.rejects(
    call(repository, endpoint + 'open-entry'),
    (error) => error.status === 405,
  );
  await assert.rejects(
    call(repository, endpoint + 'browse?path=&path=cost'),
    /Invalid file query/,
  );
  await assert.rejects(
    call(repository, endpoint + 'open-entry', {
      method: 'POST',
      json: { ...action, absolutePath: '/tmp' },
    }),
    /Invalid .* envelope/,
  );
  await assert.rejects(
    call(repository, endpoint + 'open-entry', {
      method: 'POST',
      json: action,
      openFolder: async () => {
        throw Object.assign(new Error('Desktop unavailable'), { status: 504 });
      },
    }),
    (error) => error.status === 504 && error.message === 'Desktop unavailable',
  );
});

test('document launch uses platform associations with a single literal path and never a shell', async () => {
  for (const platform of ['darwin', 'linux', 'win32']) {
    const filename =
      platform === 'win32'
        ? 'D:\\Projects\\Quote & scope.xlsx'
        : '/tmp/Quote $(literal); & scope.xlsx';
    let received;
    await openProjectDocument(filename, {
      platform,
      stat: () => ({ isFile: () => true, isSymbolicLink: () => false }),
      spawnProcess: (...args) => {
        received = args;
        const child = new EventEmitter();
        child.unref = () => {};
        queueMicrotask(() => {
          child.emit('spawn');
          child.emit('exit', 0);
        });
        return child;
      },
    });
    assert.equal(
      received[0],
      platform === 'darwin'
        ? '/usr/bin/open'
        : platform === 'linux'
          ? 'xdg-open'
          : 'explorer.exe',
    );
    assert.deepEqual(
      received[1],
      platform === 'darwin' ? ['--', filename] : [filename],
    );
    assert.equal(received[2].shell, false);
  }
  await assert.rejects(
    openProjectDocument('/tmp/run.command', {
      stat: () => ({ isFile: () => true, isSymbolicLink: () => false }),
    }),
    (error) => error.status === 415,
  );
});
