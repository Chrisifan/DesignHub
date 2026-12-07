import { useEffect, useRef, useState } from 'react';
import type { ProjectMemoryEntry } from '../../features/agent/project-memory';
import type { AgentMemoryControl } from '../../platform/agent-contracts';
import { getDesktopApi } from '../../platform/runtime';
import type { Locale } from '../i18n';
import { t } from './ui';
import './conversation-run.css';

type Props = { locale: Locale; libraryId: string; projectId: string; readOnly?: boolean; revision?: number | string };
type MemoryPatch = Omit<AgentMemoryControl, 'libraryId' | 'projectId'>;
const statusLabels: Record<ProjectMemoryEntry['status'], [string, string]> = { active: ['生效中', 'Active'], candidate: ['待确认', 'Needs confirmation'], inactive: ['已停用', 'Inactive'], superseded: ['已替代', 'Superseded'] };

export const ConversationMemory = ({ locale, libraryId, projectId, readOnly = false, revision }: Props) => {
  const [entries, setEntries] = useState<ProjectMemoryEntry[]>([]);
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [editing, setEditing] = useState<{ id: string; text: string }>();
  const generation = useRef(0);
  const request = useRef(0);
  const inFlight = useRef(false);
  const pendingRefresh = useRef(false);
  const scope = `${libraryId}\0${projectId}`;
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const inScope = (entry: ProjectMemoryEntry) => entry.libraryId === libraryId && entry.projectId === projectId;
  useEffect(() => {
    generation.current++; request.current++; inFlight.current = false; pendingRefresh.current = false;
    setEntries([]); setEditing(undefined); setSaveError(false); setBusy(false); setLoadState('loading');
    return () => { generation.current++; request.current++; };
  }, [scope]);
  useEffect(() => {
    if (inFlight.current) { pendingRefresh.current = true; return; }
    const token = generation.current;
    const load = ++request.current;
    const current = () => generation.current === token && scopeRef.current === scope && request.current === load;
    setLoadState('loading');
    void Promise.resolve().then(async () => {
      if (!current()) return;
      const result = await getDesktopApi().listAgentMemory?.({ libraryId, projectId });
      if (!current()) return;
      if (!result) throw new Error('MEMORY_UNAVAILABLE');
      setEntries(result.filter((entry) => entry.libraryId === libraryId && entry.projectId === projectId));
      setLoadState('ready');
    }).catch(() => { if (current()) setLoadState('error'); });
    return () => { if (request.current === load) request.current++; };
  }, [libraryId, projectId, scope, revision, retry]);
  const disabled = readOnly || busy || loadState !== 'ready';
  const update = async (patch: MemoryPatch) => {
    if (disabled || inFlight.current || !entries.some((entry) => entry.id === patch.id && inScope(entry))) return;
    const token = generation.current;
    const current = () => generation.current === token && scopeRef.current === scope;
    inFlight.current = true; request.current++; setBusy(true); setSaveError(false);
    try {
      const result = await getDesktopApi().updateAgentMemory?.({ libraryId, projectId, ...patch });
      if (!current()) return;
      if (!result) throw new Error('MEMORY_UNAVAILABLE');
      setEntries(result.filter(inScope));
      if (patch.text !== undefined || patch.action === 'delete') setEditing(undefined);
    } catch { if (current()) setSaveError(true); }
    finally {
      if (current()) {
        inFlight.current = false; setBusy(false);
        if (pendingRefresh.current) { pendingRefresh.current = false; setRetry((value) => value + 1); }
      }
    }
  };
  return <details className="conversation-run-response">
    <summary>{t(locale, '记住的要求', 'Remembered requirements')}</summary>
    <div className="conversation-run__memory">
      {loadState === 'loading' && <p role="status" className="conversation-run__muted">{t(locale, '正在读取记住的要求…', 'Loading remembered requirements…')}</p>}
      {loadState === 'error' && <><p role="alert">{t(locale, '读取记住的要求失败，请重试。', 'Could not load remembered requirements. Try again.')}</p><button type="button" onClick={() => setRetry((value) => value + 1)}>{t(locale, '重试', 'Retry')}</button></>}
      {saveError && <p role="alert">{t(locale, '更新记住的要求失败，请重试。', 'Could not update remembered requirements. Try again.')}</p>}
      {loadState === 'ready' && entries.length === 0 && <p className="conversation-run__muted">{t(locale, '还没有记住的要求。', 'No remembered requirements yet.')}</p>}
      {entries.filter(inScope).map((entry) => <article className="conversation-run__memory-entry" key={`${scope}:${entry.id}`} aria-label={entry.text}>
        <p>{entry.text}</p>
        <small>{t(locale, ...statusLabels[entry.status])}</small>
        <p className="conversation-run__muted"><span>{t(locale, '原话：', 'Source: ')}</span><q>{entry.source.quote}</q></p>
        {editing?.id === entry.id ? <form onSubmit={(event) => { event.preventDefault(); if (editing.text.trim()) void update({ id: entry.id, action: 'update', text: editing.text.trim() }); }}>
          <label>{t(locale, '要求', 'Requirement')}<textarea rows={2} maxLength={12000} disabled={disabled} value={editing.text} onChange={(event) => setEditing({ id: entry.id, text: event.target.value })} /></label>
          <div className="conversation-run__actions"><button type="submit" disabled={disabled || !editing.text.trim()}>{t(locale, '保存要求', 'Save requirement')}</button><button type="button" disabled={busy} onClick={() => setEditing(undefined)}>{t(locale, '取消', 'Cancel')}</button></div>
        </form> : <div className="conversation-run__actions">
          <button type="button" disabled={disabled} onClick={() => setEditing({ id: entry.id, text: entry.text })}>{t(locale, '编辑', 'Edit')}</button>
          {entry.status === 'candidate' && <button type="button" disabled={disabled} onClick={() => { void update({ id: entry.id, action: 'confirm' }); }}>{t(locale, '确认', 'Confirm')}</button>}
          {entry.status === 'active' && <button type="button" disabled={disabled} onClick={() => { void update({ id: entry.id, action: 'update', status: 'inactive' }); }}>{t(locale, '停用', 'Deactivate')}</button>}
          {(entry.status === 'inactive' || entry.status === 'superseded') && <button type="button" disabled={disabled} onClick={() => { void update({ id: entry.id, action: 'update', status: 'active' }); }}>{t(locale, '重新启用', 'Reactivate')}</button>}
          <button type="button" disabled={disabled} onClick={() => { void update({ id: entry.id, action: 'delete' }); }}>{t(locale, '删除', 'Delete')}</button>
        </div>}
      </article>)}
    </div>
  </details>;
};
