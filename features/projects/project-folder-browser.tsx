'use client';
import { useEffect, useRef, useState } from 'react';
import {
  ArrowUp,
  File,
  Folder,
  FolderOpen,
  RefreshCw,
  Search,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Text, Surface } from '@/components/ui/presentation';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Worksheet, WorksheetToolbar } from '@/components/workbench/worksheet';
import { useWorkbenchLanguage } from '../workbench/workbench-language';
import {
  browseProjectFolder,
  openProjectFolderEntry,
  projectFileSizeLabel,
  type ProjectFolderContents,
} from './project-files';

/** Actual disk contents stay separate from archived-document metadata and business snapshots. */
export function ProjectFolderBrowser({
  projectId,
  initialPath = '',
  refreshKey = 0,
}: {
  projectId: string;
  initialPath?: string;
  refreshKey?: number;
}) {
  const { label, language } = useWorkbenchLanguage();
  const [path, setPath] = useState(initialPath);
  const [query, setQuery] = useState('');
  const [revision, setRevision] = useState(0);
  const [contents, setContents] = useState<ProjectFolderContents | null>(null);
  const requestKey = JSON.stringify([projectId, path, revision, refreshKey]);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const loading = loadedKey !== requestKey;
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [opening, setOpening] = useState<string | null>(null);
  const openingRef = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    const abort = new AbortController();
    browseProjectFolder(projectId, path, abort.signal)
      .then((result) => {
        if (!abort.signal.aborted) {
          setContents(result);
          setError('');
          setLoadedKey(requestKey);
        }
      })
      .catch((cause) => {
        if (!abort.signal.aborted) {
          setContents(null);
          setLoadedKey(requestKey);
          setError(
            cause instanceof Error
              ? cause.message
              : 'Unable to read folder. / 无法读取文件夹。',
          );
        }
      });
    return () => abort.abort();
  }, [projectId, path, requestKey]);
  const navigate = (next: string) => {
    setPath(next);
    setQuery('');
    setNotice('');
  };
  const open = async (target: string) => {
    if (openingRef.current) return;
    openingRef.current = true;
    setOpening(target);
    setNotice('');
    setError('');
    try {
      await openProjectFolderEntry(projectId, target);
      if (mounted.current)
        setNotice(
          label(
            'Open request sent to the application on this computer.',
            '已请求在本机应用中打开。',
          ),
        );
    } catch (cause) {
      if (mounted.current)
        setError(
          cause instanceof Error
            ? cause.message
            : label('Unable to open. Please retry.', '无法打开，请重试。'),
        );
    } finally {
      openingRef.current = false;
      if (mounted.current) setOpening(null);
    }
  };
  const segments = path ? path.split('/') : [];
  const entries = (loading ? [] : contents?.entries || []).filter((entry) =>
    entry.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
  );
  return (
    <Worksheet aria-label="Project folder browser">
      <WorksheetToolbar>
        <Button
          variant="ghost"
          size="sm"
          disabled={!path || loading}
          onClick={() => navigate(segments.slice(0, -1).join('/'))}
          aria-label={label('Parent folder', '返回上级')}
        >
          <ArrowUp />
          {label('Up', '上级')}
        </Button>
        <nav
          aria-label={label('Folder path', '文件夹路径')}
          className="flex min-w-0 flex-1 flex-wrap items-center gap-1"
        >
          <Button
            variant="ghost"
            size="sm"
            disabled={loading}
            onClick={() => navigate('')}
            aria-current={!path ? 'location' : undefined}
          >
            <Folder />
            {label('Project folder', '项目文件夹')}
          </Button>
          {segments.map((segment, i) => (
            <span
              key={segments.slice(0, i + 1).join('/')}
              className="flex min-w-0 items-center gap-1"
            >
              <Text tone="muted">/</Text>
              <Button
                variant="ghost"
                size="sm"
                disabled={loading}
                onClick={() => navigate(segments.slice(0, i + 1).join('/'))}
                aria-current={
                  i === segments.length - 1 ? 'location' : undefined
                }
                title={segment}
              >
                <span className="truncate">{segment}</span>
              </Button>
            </span>
          ))}
        </nav>
        <Button
          variant="ghost"
          size="sm"
          disabled={loading}
          onClick={() => setRevision((value) => value + 1)}
        >
          <RefreshCw />
          {label('Refresh', '刷新')}
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={loading || !contents || opening !== null}
          onClick={() => void open(path)}
        >
          <FolderOpen />
          {label('Open system folder', '在系统中打开')}
        </Button>
      </WorksheetToolbar>
      <WorksheetToolbar>
        <Search aria-hidden="true" className="size-4 shrink-0" />
        <Input
          className="max-w-80"
          aria-label={label('Search current folder', '搜索当前文件夹')}
          placeholder={label('Find a file or folder…', '搜索文件或文件夹…')}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <Text tone="muted" textRole="body-small">
          {label(
            'Actual folder contents · click a name to open',
            '实际文件夹内容 · 点击名称打开',
          )}
        </Text>
      </WorksheetToolbar>
      {error && !loading && (
        <Surface variant="body">
          <Text role="alert" tone="danger">
            {error}
          </Text>
        </Surface>
      )}
      {notice && (
        <Surface variant="body">
          <Text as="output" tone="muted">
            {notice}
          </Text>
        </Surface>
      )}
      <Table aria-label={label('Project folder contents', '项目文件夹内容')}>
        <TableHeader>
          <TableRow>
            <TableHead className="w-1/2">{label('Name', '名称')}</TableHead>
            <TableHead>{label('Type', '类型')}</TableHead>
            <TableHead variant="numeric">{label('Size', '大小')}</TableHead>
            <TableHead>{label('Modified', '修改时间')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {entries.map((entry) => (
            <TableRow key={entry.relativePath}>
              <TableCell>
                <Button
                  variant="ghost"
                  size="sm"
                  className="w-full min-w-0 justify-start text-left"
                  disabled={opening !== null || !entry.openable}
                  onClick={() =>
                    entry.kind === 'directory'
                      ? navigate(entry.relativePath)
                      : void open(entry.relativePath)
                  }
                  title={
                    entry.openable
                      ? entry.name
                      : label(
                          'Open this file from the system folder.',
                          '请在系统文件夹中打开此类型文件。',
                        )
                  }
                  aria-label={`${entry.kind === 'directory' ? label('Enter folder', '进入文件夹') : label('Open file', '打开文件')} ${entry.name}`}
                >
                  {entry.kind === 'directory' ? <Folder /> : <File />}
                  <span className="truncate">{entry.name}</span>
                </Button>
              </TableCell>
              <TableCell>
                {entry.kind === 'directory'
                  ? label('Folder', '文件夹')
                  : entry.name.split('.').at(-1)?.toUpperCase() ||
                    label('File', '文件')}
              </TableCell>
              <TableCell variant="numeric">
                {entry.sizeBytes === null
                  ? '—'
                  : projectFileSizeLabel(entry.sizeBytes)}
              </TableCell>
              <TableCell>
                {new Date(entry.modifiedAt).toLocaleString(
                  language === 'zh' ? 'zh-CN' : 'en-SG',
                  {
                    year: 'numeric',
                    month: '2-digit',
                    day: '2-digit',
                    hour: '2-digit',
                    minute: '2-digit',
                    hour12: false,
                  },
                )}
              </TableCell>
            </TableRow>
          ))}
          {!entries.length && (
            <TableRow>
              <TableCell colSpan={4}>
                <Text as="output" tone="muted">
                  {loading
                    ? label('Loading folder…', '正在读取文件夹…')
                    : error
                      ? label(
                          'Folder unavailable. Go up or refresh to retry.',
                          '文件夹不可用，请返回上级或刷新重试。',
                        )
                      : query
                        ? label(
                            'No matching files in this folder.',
                            '当前文件夹没有匹配文件。',
                          )
                        : label('This folder is empty.', '此文件夹为空。')}
                </Text>
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
      {contents && !loading && (
        <Surface variant="worksheet-footer">
          <Text textRole="body-small" tone="muted" className="break-all">
            {contents.projectPath}
            {path ? ` / ${path}` : ''}
          </Text>
          {contents.truncated && (
            <Text as="output" tone="warning">
              {label(
                'Showing the first 2,000 entries. Open the system folder to see all files.',
                '显示前 2,000 项，其余文件可在系统文件夹中查看。',
              )}
            </Text>
          )}
        </Surface>
      )}
    </Worksheet>
  );
}
