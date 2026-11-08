/** Read the actual project directory, including files placed there outside the platform. */
import { lstatSync, readdirSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { ProjectFileError } from './project-files.mjs';
import {
  archiveFolderOpenCommand,
  launchArchiveCommand,
} from './open-archive-folder.mjs';

const documentExtensions = new Set(
  'pdf txt md csv tsv json xml yaml yml log rtf doc docx docm odt xls xlsx xlsm xlsb ods ppt pptx pptm odp png jpg jpeg gif bmp webp tif tiff svg heic dwg dxf vsd vsdx'.split(
    ' ',
  ),
);
export const canOpenProjectDocument = (filename) =>
  documentExtensions.has(path.extname(filename).slice(1).toLowerCase());
const fail = (message, status = 400) => {
  throw new ProjectFileError(message, status, 'PROJECT_FOLDER_ENTRY');
};
const filesystemError = (error) => {
  if (error instanceof ProjectFileError) throw error;
  fail(
    error.code === 'ENOENT'
      ? 'File or folder no longer exists. Refresh the folder. / 文件已不存在，请刷新。'
      : 'Cannot access this project folder entry. Check its permissions. / 无法访问，请检查权限。',
    error.code === 'ENOENT' ? 404 : 403,
  );
};

export function resolveProjectFolderEntry(files, projectId, relativePath = '') {
  if (
    typeof relativePath !== 'string' ||
    relativePath.length > 4096 ||
    /[\\:]/.test(relativePath) ||
    Array.from(relativePath).some(
      (character) =>
        character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
    ) ||
    relativePath.startsWith('/') ||
    (relativePath &&
      relativePath
        .split('/')
        .some((part) => !part || part === '.' || part === '..'))
  )
    fail('Use a path inside this project folder. / 只能访问当前项目文件夹。');
  const root = files.folder(projectId);
  try {
    const realRoot = realpathSync(root);
    let absolutePath = root;
    let stat = lstatSync(root);
    for (const part of relativePath ? relativePath.split('/') : []) {
      absolutePath = path.join(absolutePath, part);
      stat = lstatSync(absolutePath);
      if (stat.isSymbolicLink())
        fail(
          'Linked files and folders cannot be opened here. / 此处不支持符号链接。',
          403,
        );
      const relative = path.relative(realRoot, realpathSync(absolutePath));
      if (
        relative === '..' ||
        relative.startsWith(`..${path.sep}`) ||
        path.isAbsolute(relative)
      )
        fail('Entry is outside the project folder.', 403);
    }
    if (!stat.isFile() && !stat.isDirectory())
      fail('Unsupported folder entry.', 403);
    return { root, absolutePath, relativePath, stat };
  } catch (error) {
    return filesystemError(error);
  }
}

export function browseProjectFolder(files, projectId, relativePath = '') {
  const target = resolveProjectFolderEntry(files, projectId, relativePath);
  if (!target.stat.isDirectory())
    fail('Choose a folder to browse. / 请选择文件夹。');
  try {
    const entries = readdirSync(target.absolutePath, {
      withFileTypes: true,
    }).filter(
      (entry) => !entry.name.startsWith('.') && !entry.name.startsWith('~$'),
    );
    entries.sort(
      (a, b) =>
        Number(b.isDirectory()) - Number(a.isDirectory()) ||
        a.name.localeCompare(b.name, 'en', { numeric: true }),
    );
    return {
      projectId,
      projectPath: target.root,
      relativePath,
      truncated: entries.length > 2000,
      entries: entries.slice(0, 2000).flatMap((entry) => {
        try {
          const stat = lstatSync(path.join(target.absolutePath, entry.name));
          if (stat.isSymbolicLink() || (!stat.isFile() && !stat.isDirectory()))
            return [];
          const directory = stat.isDirectory();
          return [
            {
              name: entry.name,
              relativePath: [relativePath, entry.name]
                .filter(Boolean)
                .join('/'),
              kind: directory ? 'directory' : 'file',
              sizeBytes: directory ? null : stat.size,
              modifiedAt: stat.mtime.toISOString(),
              openable: directory || canOpenProjectDocument(entry.name),
            },
          ];
        } catch {
          return [];
        } // Entries may disappear while another application saves a document.
      }),
    };
  } catch (error) {
    return filesystemError(error);
  }
}

/** Open documents in their associated app; executable files remain browsable only in the OS. */
export async function openProjectDocument(absolutePath, options = {}) {
  const platform = options.platform || process.platform;
  const command = archiveFolderOpenCommand(absolutePath, platform);
  const stat = (options.stat || lstatSync)(absolutePath);
  if (
    !stat.isFile() ||
    stat.isSymbolicLink() ||
    !canOpenProjectDocument(absolutePath)
  )
    fail(
      'Open this file from the system folder instead. / 请在系统文件夹中打开此类型文件。',
      415,
    );
  if (platform === 'darwin') command.args = ['--', absolutePath];
  return launchArchiveCommand(command, options);
}
