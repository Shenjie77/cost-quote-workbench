import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ChevronRight, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SelectField } from '@/components/ui/select-field';
import { Surface, Text } from '@/components/ui/presentation';
import type { DigestItem } from '../agent/digest-domain';
import type { Project } from '../projects/types';
import { searchProjects } from '../workbench/project-search-model';
import { useWorkbenchLanguage } from '../workbench/workbench-language';
import { todayFilters, todayProjects } from './today-projects';
import {
  ProjectPreview,
  ProjectPriority,
  type ProjectActions,
} from './project-workflow-preview';

type Filter = keyof typeof todayFilters;
export type TodayPreview = {
  projectId?: string;
  nodeCode?: string;
  filter: Filter;
  query: string;
  showDetails: boolean;
};
export type TodayPreviewProps = {
  initialPreview?: TodayPreview;
  onPreviewChange?: (preview: TodayPreview) => void;
};

/** Browsing the queue does not load a workspace or change the active cost version. */
export function ProjectFollowUps({
  projects,
  items,
  initialPreview,
  onPreviewChange,
  ...actions
}: ProjectActions &
  TodayPreviewProps & { projects: Project[]; items: DigestItem[] }) {
  const { label } = useWorkbenchLanguage();
  const [filter, setFilter] = useState<Filter>(
    initialPreview?.filter ?? 'pending',
  );
  const [query, setQuery] = useState(initialPreview?.query ?? '');
  const [selectedId, setSelectedId] = useState(initialPreview?.projectId ?? '');
  const [detailsOpen, setShowDetails] = useState(
    initialPreview?.showDetails ?? false,
  );
  const preview = useRef<HTMLElement>(null);
  const selectedButton = useRef<HTMLButtonElement>(null);
  const rows = useMemo(() => todayProjects(projects, items), [projects, items]);
  const matches = useMemo(() => {
    if (!query.trim()) return rows;
    const found = new Set(searchProjects(projects, query));
    return rows.filter((row) => found.has(row.project));
  }, [projects, query, rows]);
  const visible = matches.filter(todayFilters[filter]);
  const selected =
    visible.find((row) => row.project.id === selectedId) || visible[0];
  const projectId = selected?.project.id;
  // A finished project may leave the filter. On mobile return to the queue
  // instead of silently displaying another project's controls.
  const showDetails = detailsOpen && selectedId === projectId;
  const nodeCode = selected?.lead?.code;
  useEffect(() => {
    onPreviewChange?.({ projectId, nodeCode, filter, query, showDetails });
  }, [onPreviewChange, projectId, nodeCode, filter, query, showDetails]);
  const filters: [Filter, string][] = [
    ['pending', label('Follow-up', '待跟进项目')],
    ['urgent', label('Urgent', '紧急')],
    ['today', label('Handle today', '今日处理')],
    ['ready', label('Ready to start', '待启动')],
    ['all', label('All projects', '全部项目')],
  ];
  const counts = filters.map(([key, title]) => ({
    key,
    title,
    count: matches.filter(todayFilters[key]).length,
  }));
  const browse = (id: string) => {
    setSelectedId(id);
    setShowDetails(true);
    // On narrow screens the preview replaces the queue. Keep keyboard focus in view.
    if (window.matchMedia('(max-width: 767px)').matches)
      requestAnimationFrame(() => preview.current?.focus());
  };
  const back = () => {
    setShowDetails(false);
    requestAnimationFrame(() => selectedButton.current?.focus());
  };
  const searchLabel = label(
    'Search projects, clients or stages',
    '搜索项目、客户或流程',
  );

  return (
    <section aria-label="Today follow-ups" className="grid min-w-0 gap-3">
      <div
        className={
          showDetails && selected
            ? 'hidden md:flex md:flex-wrap md:items-center md:gap-3'
            : 'flex items-center gap-2 md:flex-wrap md:gap-3'
        }
      >
        <fieldset
          aria-label={label('Filter projects', '筛选项目')}
          className="hidden min-w-0 flex-wrap items-center gap-1 md:flex"
        >
          {counts.map(({ key, title, count }) => (
            <Button
              key={key}
              variant={key === filter ? 'default' : 'ghost'}
              aria-pressed={key === filter}
              onClick={() => {
                setFilter(key);
                setShowDetails(false);
              }}
            >
              {title} <strong>{count}</strong>
            </Button>
          ))}
        </fieldset>
        <SelectField
          className="max-w-36 md:hidden"
          aria-label={label('Filter projects', '筛选项目')}
          value={filter}
          onChange={(event) => {
            setFilter(event.target.value as Filter);
            setShowDetails(false);
          }}
        >
          {counts.map(({ key, title, count }) => (
            <option key={key} value={key}>
              {title} ({count})
            </option>
          ))}
        </SelectField>
        <div className="relative min-w-0 flex-1 md:ml-auto md:max-w-72 md:basis-60">
          <Text
            tone="muted"
            className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2"
          >
            <Search aria-hidden="true" className="size-4" />
          </Text>
          <Input
            type="search"
            variant="search"
            aria-label={searchLabel}
            placeholder={searchLabel}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setShowDetails(false);
            }}
          />
        </div>
      </div>
      {selected ? (
        <div className="grid min-w-0 items-start gap-3 md:grid-cols-[minmax(280px,36%)_minmax(0,1fr)]">
          <Surface
            variant="sheet"
            className={showDetails ? 'hidden md:block' : ''}
          >
            <Surface
              as="ul"
              variant="list"
              aria-label={label('Project queue', '项目队列')}
              className="md:max-h-[max(340px,calc(100dvh-208px))] md:overflow-y-auto"
            >
              {visible.map((row) => {
                const { project, lead, current, items } = row;
                const active = selected.project.id === project.id;
                return (
                  <li key={project.id} data-follow-up-project={project.id}>
                    <Button
                      variant="list-row"
                      ref={active ? selectedButton : undefined}
                      aria-pressed={active}
                      aria-controls="today-project-preview"
                      onClick={() => browse(project.id)}
                    >
                      <span className="grid min-w-0 flex-1 gap-1">
                        <span className="flex min-w-0 items-start justify-between gap-2">
                          <Text
                            textRole="h3"
                            tone={active ? 'primary' : 'default'}
                            className="break-words"
                          >
                            {project.name}
                          </Text>
                          <span className="shrink-0">
                            <ProjectPriority row={row} />
                          </span>
                        </span>
                        <Text
                          tone="muted"
                          textRole="body-small"
                          className="truncate"
                        >
                          {[
                            project.client,
                            project.proposalNumber || project.id,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </Text>
                        <span className="mt-1 flex min-w-0 items-center justify-between gap-2">
                          <Text
                            className="truncate"
                            tone={active ? 'primary' : 'default'}
                          >
                            {lead
                              ? label(lead.name, lead.nameZh)
                              : label(project.stage, project.stageZh) ||
                                label('No current stage', '暂无当前流程')}
                            {current.length > 1 && ` +${current.length - 1}`}
                          </Text>
                          {items.length > 0 && (
                            <Text tone="muted" className="shrink-0">
                              {label(
                                `${items.length} open`,
                                `${items.length} 项待办`,
                              )}
                            </Text>
                          )}
                        </span>
                      </span>
                      <Text tone={active ? 'primary' : 'muted'}>
                        <ChevronRight aria-hidden="true" />
                      </Text>
                    </Button>
                  </li>
                );
              })}
            </Surface>
          </Surface>
          <Surface
            as="section"
            variant="sheet"
            id="today-project-preview"
            tabIndex={-1}
            ref={preview}
            aria-label={label('Selected project', '所选项目')}
            className={showDetails ? '' : 'hidden md:block'}
          >
            <Surface variant="item" className="md:hidden">
              <Button variant="ghost" onClick={back}>
                <ArrowLeft />
                {label('Back to projects', '返回项目队列')}
              </Button>
            </Surface>
            <ProjectPreview
              key={selected.project.id}
              row={selected}
              {...actions}
              onTask={(project, nodeCode) => {
                // Keep the preview pinned even when saving changes the queue order.
                setSelectedId(project.id);
                actions.onTask(project, nodeCode);
              }}
            />
          </Surface>
        </div>
      ) : (
        <Surface
          variant="empty"
          as="output"
          className="grid justify-items-center gap-2"
        >
          {query.trim()
            ? label('No matching projects', '没有匹配的项目')
            : filter === 'pending'
              ? label('No follow-ups due', '当前没有需要跟进的事项')
              : label('No projects in this view', '当前筛选下没有项目')}
          {!!projects.length && (
            <Button
              variant="outline"
              onClick={() => {
                setFilter('all');
                setQuery('');
                setShowDetails(false);
              }}
            >
              {label('Show all projects', '查看全部项目')}
            </Button>
          )}
        </Surface>
      )}
    </section>
  );
}
