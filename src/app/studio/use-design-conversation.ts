import { useCallback, useEffect, useRef, useState } from 'react';
import { isAgentRun, type AgentRun, type AgentRunPreferences, type AgentCanvasContext } from '../../features/agent/run-model';
import { getDesktopApi } from '../../platform/runtime';
import type { ConversationDockAttachment } from './ConversationDock';

const newerRun = (current: AgentRun | undefined, next: AgentRun): AgentRun => {
  if (!current) return next;
  const rank = (run: AgentRun) => [Date.parse(run.updatedAt), run.messages?.length ?? 0, run.revision, run.steps.filter((step) => step.state === 'completed').length, run.state === 'completed' || run.state === 'stopped' ? 1 : 0];
  const previousRank = rank(current); const nextRank = rank(next);
  for (let index = 0; index < previousRank.length; index++) { if (previousRank[index] !== nextRank[index]) return previousRank[index]! > nextRank[index]! ? current : next; }
  return next;
};
const active = (run: AgentRun) => ['running', 'paused', 'waiting-input', 'waiting-approval'].includes(run.state);
export const useDesignConversation = ({ libraryId, projectId, readOnly, notify }: { libraryId?: string; projectId: string; readOnly: boolean; notify: (message: string) => void }) => {
  const [runs, setRuns] = useState<AgentRun[]>([]);
  const [ready, setReady] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [sending, setSending] = useState(false);
  const api = getDesktopApi();
  const available = Boolean(libraryId && api.sendAgentMessage);
  const scope = `${libraryId}\0${projectId}`;
  const current = useRef(scope); current.current = scope;
  const mounted = useRef(true);
  const generation = useRef(0);
  const operation = useRef<string | undefined>(undefined);
  const runsRef = useRef(runs); runsRef.current = runs;
  const notifyRef = useRef(notify); notifyRef.current = notify;
  const refresh = useCallback(async () => {
    if (!libraryId || !getDesktopApi().sendAgentMessage) return;
    const requestedScope = `${libraryId}\0${projectId}`;
    const token = generation.current;
    const values = await getDesktopApi().listAgentRuns?.({ libraryId, projectId });
    if (!mounted.current || current.current !== requestedScope || generation.current !== token) return;
    if (!values) throw new Error('CONVERSATION_LOAD_FAILED');
    const scoped = values.filter((run) => run.libraryId === libraryId && run.projectId === projectId);
    setRuns((prior) => {
      const merged = new Map(prior.map((run) => [run.id, run]));
      for (const run of scoped) merged.set(run.id, newerRun(merged.get(run.id), run));
      return [...merged.values()];
    });
    setReady(true); setLoadFailed(false);
  }, [libraryId, projectId]);
  useEffect(() => {
    generation.current++; mounted.current = true; setRuns([]); runsRef.current = []; setReady(!available); setLoadFailed(false); setSending(false); operation.current = undefined;
    if (available) void refresh().catch(() => { if (mounted.current && current.current === scope) { setLoadFailed(true); notifyRef.current('无法加载对话，请重试。 / Could not load the conversation.'); } });
    return () => { generation.current++; mounted.current = false; };
  }, [available, refresh, scope]);
  const running = runs.some((run) => run.state === 'running');
  useEffect(() => {
    if (!available) return;
    const token = generation.current;
    const pending = new Map<string, AgentRun>();
    let frame: number | undefined;
    let disposed = false;
    const flush = () => {
      frame = undefined;
      if (disposed || generation.current !== token || current.current !== scope) return;
      const updates = [...pending.values()]; pending.clear();
      setRuns((prior) => {
        const merged = new Map(prior.map((run) => [run.id, run]));
        for (const update of updates) merged.set(update.id, newerRun(merged.get(update.id), update));
        return [...merged.values()];
      });
    };
    const unsubscribe = getDesktopApi().onAgentRunChanged?.((run) => {
      if (disposed || generation.current !== token || current.current !== scope || !isAgentRun(run) || run.libraryId !== libraryId || run.projectId !== projectId) return;
      pending.set(run.id, newerRun(pending.get(run.id), run));
      frame ??= requestAnimationFrame(flush);
    });
    return () => { disposed = true; unsubscribe?.(); if (frame !== undefined) cancelAnimationFrame(frame); pending.clear(); };
  }, [available, libraryId, projectId, scope]);
  useEffect(() => {
    if (!running) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try { await refresh(); } catch { /* Keep persisted progress visible until the next successful poll. */ }
      if (!disposed) timer = setTimeout(() => { void poll(); }, getDesktopApi().onAgentRunChanged ? 1500 : 400);
    };
    timer = setTimeout(() => { void poll(); }, getDesktopApi().onAgentRunChanged ? 1500 : 400);
    return () => { disposed = true; clearTimeout(timer); };
  }, [running, refresh]);
  const send = async (message: string, attachments: ConversationDockAttachment[], referenced: string[], preferences: AgentRunPreferences, canvas?: AgentCanvasContext): Promise<boolean> => {
    const traceId = `message-${crypto.randomUUID()}`;
    const record = (event: import('../../platform/agent-contracts').ClientAgentDiagnostic['event'], reason?: string) => {
      try { void getDesktopApi().recordAgentDiagnostic?.({ traceId, libraryId, projectId, event, ...(reason ? { reason } : {}) }).catch(() => undefined); } catch { /* Diagnostics cannot block sending. */ }
    };
    const blocked = !available || !libraryId ? 'API_UNAVAILABLE' : readOnly ? 'WORKSPACE_READ_ONLY' : !ready ? 'HISTORY_NOT_READY' : operation.current ? 'SEND_IN_PROGRESS' : !message.trim() ? 'MESSAGE_EMPTY' : undefined;
    if (blocked) { record('client.send.rejected', blocked); return false; }
    if (!libraryId) return false;
    record('client.send.started');
    const token = `${scope}:${crypto.randomUUID()}`;
    const submittedGeneration = generation.current;
    operation.current = token; setSending(true);
    try {
      let assetIds = [...new Set([...referenced, ...attachments.flatMap((attachment) => attachment.assetId ? [attachment.assetId] : [])])];
      const fresh = attachments.filter((attachment) => !attachment.assetId);
      if (fresh.length) {
        const imported = await getDesktopApi().importAssets?.({ libraryId, projectId, items: fresh.map(({ name, mimeType, bytes }) => ({ name, mimeType, data: bytes })) });
        if (!mounted.current || current.current !== scope || generation.current !== submittedGeneration) { record('client.send.rejected', 'PROJECT_SCOPE_CHANGED'); return false; }
        if (!imported || imported.length !== fresh.length || imported.some((item) => item.status !== 'success')) throw new Error('CONVERSATION_ATTACHMENT_FAILED');
        assetIds = [...new Set([...assetIds, ...imported.flatMap((item) => item.status === 'success' ? [item.asset.id] : [])])];
      }
      const latest = [...runsRef.current].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      const target = latest.find(active) ?? (latest[0]?.state !== 'stopped' ? latest[0] : undefined);
      const result = await getDesktopApi().sendAgentMessage?.({ libraryId, projectId, traceId, message: message.trim(), assetIds, preferences, ...(canvas ? { canvas } : {}), ...(target ? { runId: target.id } : {}) });
      if (!mounted.current || current.current !== scope || generation.current !== submittedGeneration) { record('client.send.rejected', 'PROJECT_SCOPE_CHANGED'); return false; }
      if (!result || result.libraryId !== libraryId || result.projectId !== projectId) throw new Error('CONVERSATION_SEND_FAILED');
      setRuns((prior) => [...prior.filter((run) => run.id !== result.id), newerRun(prior.find((run) => run.id === result.id), result)]);
      record('client.send.accepted');
      return true;
    } catch (error) { record('client.send.failed', error instanceof Error && /^[A-Z][A-Z0-9_]{2,100}$/u.test(error.message) ? error.message : 'SEND_FAILED'); if (mounted.current && current.current === scope && generation.current === submittedGeneration) notifyRef.current('消息未发送，请重试。 / Could not send the message. Try again.'); return false; }
    finally { if (operation.current === token) { operation.current = undefined; if (mounted.current && current.current === scope && generation.current === submittedGeneration) setSending(false); } }
  };
  const stop = async () => {
    if (!libraryId || readOnly) return;
    const submittedGeneration = generation.current;
    const run = runsRef.current.find((entry) => entry.state === 'running');
    if (!run) return;
    try {
      const result = await getDesktopApi().controlAgentRun?.({ libraryId, projectId, runId: run.id, action: 'stop' });
      if (!result) throw new Error('CONVERSATION_STOP_FAILED');
      if (mounted.current && current.current === scope && generation.current === submittedGeneration) setRuns((prior) => prior.map((entry) => entry.id === result.id ? newerRun(entry, result) : entry));
    } catch { if (mounted.current && current.current === scope && generation.current === submittedGeneration) notifyRef.current('停止失败，请重试。 / Could not stop the task.'); }
  };
  const retry = async () => { try { await refresh(); } catch { if (mounted.current && current.current === scope) setLoadFailed(true); } };
  return { available, ready, loadFailed, retry, runs, sending, running, refresh, send, stop };
};
