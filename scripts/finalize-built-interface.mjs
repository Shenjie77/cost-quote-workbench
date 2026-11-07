#!/usr/bin/env node

import { writeFile } from 'node:fs/promises';
import path from 'node:path';

/** Old saved preview URLs must not serve the incomplete integration after an upgrade. */
export async function finalizeBuiltInterface(
  clientDirectory = path.resolve('dist/client'),
) {
  const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>工作平台 · Workbench</title><script>
const target = new URL('/', window.location.origin);
target.search = window.location.search;
target.hash = window.location.hash;
window.location.replace(target.href);
</script><body><a href="/">打开工作平台 / Open workbench</a></body></html>`;
  await writeFile(
    path.join(clientDirectory, 'design-review', 'index.html'),
    html,
  );
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(import.meta.filename)
) {
  await finalizeBuiltInterface();
}
