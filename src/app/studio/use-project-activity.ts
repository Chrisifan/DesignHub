import { useEffect, useState } from 'react';
import { isAgentRun, type AgentRun } from '../../features/agent/run-model';
import type { TaskRecord } from '../../features/tasks/state';
import { getDesktopApi } from '../../platform/runtime';

export type ProjectActivity = { state: 'running' | 'queued' | 'waiting-input' | 'waiting-approval' | 'paused'; count: number };
export type ProjectActivities = Record<string, ProjectActivity>;
const activeStates: ProjectActivity['state'][] = ['waiting-approval', 'waiting-input', 'running', 'queued', 'paused'];

const summarize = (projectIds: string[], runs: Map<string, AgentRun>, tasks: TaskRecord[]): ProjectActivities => {
  const result: ProjectActivities = {};
  for (const projectId of projectIds) {
    const projectRuns = [...runs.values()].filter((run) => run.projectId === projectId);
    const childIds = new Set(projectRuns.flatMap((run) => run.steps.flatMap((step) => step.taskIds ?? [])));
    const states = [
      ...projectRuns.flatMap((run) => activeStates.includes(run.state as ProjectActivity['state']) ? [run.state as ProjectActivity['state']] : []),
      ...tasks.filter((task) => task.source?.kind === 'project' && task.source.id === projectId && !childIds.has(task.id) && (task.state === 'running' || task.state === 'queued')).map((task) => task.state as ProjectActivity['state']),
    ];
    const state = activeStates.find((state) => states.includes(state));
    if (state) result[projectId] = { state, count: states.length };
  }
  return result;
};

/** Shared by home and navigation; lives above the canvas so leaving a project keeps its activity live. */
export const useProjectActivity = (libraryId: string | undefined, projectIds: string[]) => {
  const projectKey = JSON.stringify([...new Set(projectIds)].sort());
  const scope = `${libraryId ?? ''}:${projectKey}`;
  const [snapshot, setSnapshot] = useState<{ scope: string; activities: ProjectActivities; loadFailed: boolean }>({ scope, activities: {}, loadFailed: false });

  useEffect(() => {
    const ids = JSON.parse(projectKey) as string[];
    setSnapshot({ scope, activities: {}, loadFailed: false });
    if (!libraryId || !ids.length) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const runs = new Map<string, AgentRun>();
    const unsupportedProjects = new Set<string>();
    let tasks: TaskRecord[] = [];
    let loadFailed = false;
    const publish = () => {
      if (disposed) return;
      const activities = summarize(ids, runs, tasks);
      // Streaming text events should not repaint the shell when only the conversation changed.
      setSnapshot((previous) => previous.scope === scope && previous.loadFailed === loadFailed && JSON.stringify(previous.activities) === JSON.stringify(activities)
        ? previous : { scope, activities, loadFailed });
    };
    const merge = (run: AgentRun) => {
      if (run.libraryId !== libraryId || !ids.includes(run.projectId)) return;
      const previous = runs.get(run.id);
      if (previous && (Date.parse(previous.updatedAt) > Date.parse(run.updatedAt) || previous.updatedAt === run.updatedAt && previous.revision > run.revision)) return;
      runs.set(run.id, run);
    };
    const unsubscribe = getDesktopApi().onAgentRunChanged?.((run) => {
      if (disposed || !isAgentRun(run)) return;
      merge(run); publish();
    });
    const refresh = async () => {
      const api = getDesktopApi();
      const requests: Array<Promise<void>> = [];
      if (api.listTasks) requests.push((async () => {
        const values = await api.listTasks!(libraryId);
        if (values === null) throw new Error('TASKS_UNAVAILABLE');
        if (!disposed) tasks = values;
      })());
      if (api.listAgentRuns) for (const projectId of ids.filter((id) => !unsupportedProjects.has(id))) requests.push((async () => {
        try {
          const values = await api.listAgentRuns!({ libraryId, projectId });
          if (values === null) throw new Error('RUNS_UNAVAILABLE');
          if (!disposed) for (const run of values) if (run.projectId === projectId) merge(run);
        } catch (error) {
          // Unsupported history cannot recover on a timer; do not poll it as a transient outage.
          if (error instanceof Error && /\bDOCUMENT_SCHEMA_REMOVED\b/u.test(error.message)) unsupportedProjects.add(projectId);
          else throw error;
        }
      })());
      const results = await Promise.allSettled(requests);
      if (disposed) return;
      loadFailed = results.some((result) => result.status === 'rejected');
      publish();
      timer = setTimeout(() => { void refresh(); }, 2500);
    };
    void refresh();
    return () => { disposed = true; clearTimeout(timer); unsubscribe?.(); };
  }, [libraryId, projectKey, scope]);

  return snapshot.scope === scope ? snapshot : { scope, activities: {}, loadFailed: false };
};
