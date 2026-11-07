import { WorkbenchApp } from '@/features/workbench/workbench-app';

/** The canonical session owns every business action; its views use the approved design system. */
export default function Home() {
  return <WorkbenchApp />;
}
