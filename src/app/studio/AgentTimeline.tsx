import type { AgentRun } from '../../features/agent/run-model';
import { ThinkingOrbCanvas } from '../../../experiments/thinking-orbs/ThinkingOrbs';
import { agentRunArtifactTitle } from './agent-run-copy';
import { ConversationRunMessage } from './ConversationRunMessage';
import { AgentOutputCard } from './AgentOutputCard';
import { orderDrawingOutputs } from './drawing-output-order';
import { useEffect, useLayoutEffect, useRef } from 'react';
import type { DesignGenerationSlotId, TaskRecord } from '../../features/tasks/state';
import type { ProjectDesign } from '../../features/projects/metadata';
import type { Locale } from '../i18n';
import { AnalysisMessageBody } from './AnalysisPanel';
import { ProjectCoverImage } from './ProjectCoverImage';
import { Icon, t } from './ui';
import { taskFailureMessage } from './task-errors';
import { DrawingQuestionHistory } from './DrawingQuestion';
import { drawingResultText, omitDrawingRequestText } from '../../features/agent/drawing-result';
import { imageToolCopy } from './image-tool-copy';
import type { ToolActivity } from '../../features/delivery/tool-activity';
import { ToolActivityMessage } from './ToolActivityMessage';
import { splitCanvasMentions } from './canvas-mentions';

const eventLabels = {
  planning: ['分析本轮意图与输出要求', 'Analyzing intent and output requirements'], checking: ['检查图片与要求是否一致', 'Checking the image against the request'], correcting: ['修正检查发现的问题', 'Correcting visible issues'], clarification: ['等待补充关键信息', 'Waiting for clarification'], discussion: ['回复问题', 'Replying'],
  context: ['整理本轮需求与图片目录', 'Preparing the request and image catalog'],
  generation: ['正在绘制图片', 'Drawing the image'],
  persistence: ['保存图片并加入画布', 'Saving images to the canvas'],
  completed: ['已完成', 'Completed'], failed: ['处理失败', 'Failed'], cancelled: ['已停止', 'Stopped'], retry: ['重试生成', 'Retrying generation'],
};

export const AgentTimeline = ({ locale, tasks, designs, libraryId, projectId, selectedDesignIds, focusedTaskId, readOnly, onFocusDesign, onCancel, onRetry, onImageContextMenu, runs = [], activities = [], notify = () => undefined, onChanged }: {
  activities?: ToolActivity[];
  runs?: AgentRun[]; notify?: (message: string) => void; onChanged?: () => void | Promise<void>;
  locale: Locale; tasks: TaskRecord[]; designs: ProjectDesign[]; libraryId?: string; projectId: string; selectedDesignIds: string[]; focusedTaskId?: string; readOnly: boolean;
  onImageContextMenu?: (design: ProjectDesign, point: { x: number; y: number }) => void;
  onFocusDesign: (design: ProjectDesign) => void; onCancel: (task: TaskRecord) => void; onRetry: (task: TaskRecord, slotId?: DesignGenerationSlotId) => void;
}) => {
  const root = useRef<HTMLDivElement>(null);
  const nearBottom = useRef(true);
  const turns = tasks.filter((task) => !task.requestId.startsWith('agent-child-') && (task.agentTurn || task.capability === 'conversation' || Boolean(task.tool) || task.capability === 'image-editing' || task.capability === 'local-transform')).sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? '') || a.id.localeCompare(b.id));
  type TimelineEntry = { id: string; at: string; task?: TaskRecord; run?: AgentRun; message?: { id: string; text: string; assetIds?: string[] }; last: boolean; activity?: ToolActivity; compactions?: AgentRun['contextCompactions'] };
  const entries: TimelineEntry[] = [
    ...turns.map((task) => ({ id: task.id, at: task.createdAt ?? '', task, run: undefined as AgentRun | undefined, message: undefined as { id: string; text: string; assetIds?: string[] } | undefined, last: false })),
    ...runs.filter((run) => run.projectId === projectId && (!libraryId || run.libraryId === libraryId)).flatMap((run) => {
      const messages = run.messages?.length ? run.messages : [{ id: `${run.id}-initial`, text: run.goal, createdAt: run.createdAt, assetIds: run.contextAssetIds }];
      const compactionsByMessage = new Map<string, NonNullable<AgentRun['contextCompactions']>>();
      const newestFirst = messages.slice().reverse();
      for (const compaction of run.contextCompactions ?? []) {
        const startedAt = Date.parse(compaction.startedAt);
        const messageId = compaction.triggerMessageId
          ?? newestFirst.find((message) => Date.parse(message.createdAt) <= startedAt)?.id
          ?? messages[0]!.id;
        const records = compactionsByMessage.get(messageId) ?? [];
        records.push(compaction);
        compactionsByMessage.set(messageId, records);
      }
      return messages.map((message, index) => ({ id: message.id, at: message.createdAt, run, message, last: index === messages.length - 1, compactions: compactionsByMessage.get(message.id) }));
    }),
    ...activities.filter((activity) => activity.projectId === projectId).map((activity) => ({ id: activity.id, at: activity.createdAt, last: false, activity })),
  ];
  entries.sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id));
  const signature = turns.map((task) => `${task.id}:${task.state}:${task.progressText?.length}:${task.agentEvents?.map((event) => `${event.kind}:${event.detail?.length ?? 0}`).join(',')}:${task.result?.assetIds?.length}:${task.result?.text ?? ''}`).join('|') + runs.map((run) => `${run.id}:${run.updatedAt}:${run.messages?.length}`).join('|') + activities.map((activity) => `${activity.id}:${activity.state}:${activity.updatedAt}`).join('|');
  useLayoutEffect(() => {
    const element = root.current;
    if (element && nearBottom.current) element.scrollTop = element.scrollHeight;
  }, [signature]);
  useEffect(() => {
    if (!focusedTaskId) return;
    const entry = [...(root.current?.querySelectorAll<HTMLElement>('[data-turn-id]') ?? [])].find((element) => element.dataset.turnId === focusedTaskId);
    entry?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
  }, [focusedTaskId]);
  return <div ref={root} className="project-chat-timeline" role="log" aria-label={t(locale, '对话记录', 'Conversation history')} onWheel={(event) => { if (event.deltaY < 0) nearBottom.current = false; }} onPointerDown={() => { nearBottom.current = false; }} onTouchStart={() => { nearBottom.current = false; }} onKeyDown={(event) => { if (['ArrowUp', 'PageUp', 'Home'].includes(event.key)) nearBottom.current = false; }} onScroll={() => {
    const element = root.current;
    if (element && element.scrollHeight - element.scrollTop - element.clientHeight < 80) nearBottom.current = true;
  }}>
    {!entries.length && <div className="project-chat-empty"><Icon name="message-square" size={26} /><h2>{t(locale, '从一个想法开始', 'Start with an idea')}</h2><p>{t(locale, '描述需求即可开始作图。每轮结果会同步到右侧画布。', 'Describe what you want to draw. Each result appears on the canvas.')}</p></div>}
    {entries.map((entry) => {
      if (entry.activity && libraryId) return <ToolActivityMessage key={entry.id} activity={entry.activity} libraryId={libraryId} locale={locale} designs={designs} onFocusDesign={onFocusDesign} />;
      if (entry.run && entry.message) {
        const { run, message, last, compactions } = entry;
        const relevantSteps = run.steps.filter((step) => step.messageId ? step.messageId === message.id : last);
        const stepIds = new Set(relevantSteps.map((step) => step.id));
        const relevantArtifacts = run.artifacts.filter((artifact) => artifact.sourceStepId ? stepIds.has(artifact.sourceStepId) : last);
        const displayRun = { ...run, steps: relevantSteps, contextCompactions: compactions, artifacts: [...run.artifacts.filter((artifact) => artifact.kind === 'image'), ...relevantArtifacts.filter((artifact) => artifact.kind !== 'image')] };
        const outputIds = new Set(relevantArtifacts.filter((artifact) => artifact.kind === 'image' && relevantSteps.some((step) => step.id === artifact.sourceStepId && step.tool !== 'inspect-image')).map((artifact) => artifact.assetId));
        const outputs = designs.filter((design) => design.kind !== 'reference' && outputIds.has(design.assetId));
        const parts = splitCanvasMentions(message.text);
        const tokens = [...new Set(parts.filter((_, index) => index % 2))];
        const inlineReferences = tokens.length > 0 && tokens.length === message.assetIds?.length;
        const referenceAssets = new Map(tokens.map((token, index) => [token, message.assetIds?.[index]]));
        return <article key={entry.id} data-turn-id={entry.id} className="project-chat-turn">
          <div className="project-chat-user">
            {inlineReferences ? parts.map((part, index) => {
              if (index % 2 === 0) return part;
              const label = `@${part.slice(2, -1)}`;
              const design = designs.find((item) => item.assetId === referenceAssets.get(part));
              return design
                ? <button type="button" className="project-chat-reference" key={index} onClick={() => onFocusDesign(design)}>{label}</button>
                : <span className="project-chat-reference" key={index}>{label}</span>;
            }) : message.text}
            {!inlineReferences && Boolean(message.assetIds?.length) && <div className="agent-turn-inputs">{message.assetIds!.map((assetId, index) => <ProjectCoverImage key={assetId} libraryId={libraryId} projectId={projectId} coverAssetId={assetId} alt={t(locale, `参考图片 ${index + 1}`, `Reference image ${index + 1}`)} />)}</div>}
          </div>
          {(last || relevantSteps.length > 0 || outputs.length > 0 || Boolean(compactions?.length)) && <div className="project-chat-assistant"><span className="project-chat-author">Formelier</span>
            <ConversationRunMessage key={`${libraryId}:${projectId}:${run.id}`} run={displayRun} historical={!last} waitingForPrevious={last && run.steps.some((step) => step.state === 'running' && !stepIds.has(step.id))} locale={locale} readOnly={readOnly} notify={notify} onChanged={onChanged} otherActive={runs.some((other) => other.id !== run.id && ['running', 'paused', 'waiting-input', 'waiting-approval'].includes(other.state))} />
            {outputs.length > 0 && <div className="agent-turn-results">{outputs.map((design) => { const artifact = relevantArtifacts.find((artifact) => artifact.assetId === design.assetId && artifact.kind === 'image'); const title = artifact ? agentRunArtifactTitle(locale, artifact, relevantSteps.find((step) => step.id === artifact.sourceStepId)) : design.title; return <AgentOutputCard key={design.id} locale={locale} design={{ ...design, title }} libraryId={libraryId} projectId={projectId} selected={selectedDesignIds.includes(design.id)} onFocus={() => onFocusDesign(design)} onContextMenu={(point) => onImageContextMenu?.(design, point)} />; })}</div>}
          </div>}
        </article>;
      }
      const task = entry.task!;
      const linkedTasks = tasks.filter((entry) => entry.parentConversationTaskId === task.id && entry.id !== task.id);
      const outputTasks = [task, ...linkedTasks];
      const outputs = orderDrawingOutputs(designs.filter((design) => design.kind !== 'reference' && (design.sourceConversationTaskId === task.id || outputTasks.some((entry) => entry.id === design.sourceTaskId))), outputTasks);
      const stopping = outputTasks.some((entry) => entry.cancelRequested && ['queued', 'running'].includes(entry.state));
      const running = outputTasks.some((entry) => entry.state === 'running');
      const active = running || outputTasks.some((entry) => entry.state === 'queued');
      const showOrb = active && !stopping;
      const currentEvent = task.agentEvents?.at(-1)?.kind;
      const orbMode = !running ? 'wait'
        : currentEvent === 'checking' ? 'analyze'
          : currentEvent === 'generation' || currentEvent === 'correcting' || currentEvent === 'retry' ? 'generate'
            : currentEvent === 'persistence' ? 'sync'
              : currentEvent === 'discussion' ? 'write' : 'reason';
      const failed = outputTasks.filter((entry) => ['failed', 'cancelled', 'unknown'].includes(entry.state) || entry.state === 'completed' && entry.generationSlots?.some((slot) => slot.state === 'failed' || slot.state === 'cancelled'));
      const highlighted = outputs.some((design) => selectedDesignIds.includes(design.id));
      const savedText = task.result?.text?.trim();
      const toolCopy = !task.agentTurn && task.tool ? imageToolCopy[task.tool] : undefined;
      const sourceDesign = toolCopy ? task.sourceDesignId
        ? designs.find((design) => design.id === task.sourceDesignId && (!task.sourceAssetId || design.assetId === task.sourceAssetId))
        : designs.find((design) => design.assetId === task.sourceAssetId) : undefined;
      const sourceAssetId = toolCopy ? task.sourceAssetId ?? sourceDesign?.assetId : undefined;
      const inputAssetIds = (task.agentTurn ? task.explicitAssetIds ?? task.designContext?.attachmentAssetIds ?? [] : task.contextAssetIds ?? []).filter((assetId) => !toolCopy || assetId !== sourceAssetId);
      const customRequest = toolCopy ? [...new Set([
        task.requestText?.trim() !== toolCopy.prompt ? task.requestText?.trim() : undefined,
        typeof task.toolParams?.prompt === 'string' ? task.toolParams.prompt.trim() : undefined,
      ].filter((text): text is string => Boolean(text)))].join('\n') : undefined;
      const toolConclusion = toolCopy && !active && failed.length === 0 && task.state === 'completed'
        ? t(locale, `${toolCopy.zh}已完成。${outputs.length ? '结果已保存在画布中。' : ''}`, `${toolCopy.en} completed.${outputs.length ? ' The result is saved on the canvas.' : ''}`) : undefined;
      const resultText = task.agentTurn ? (task.result?.assetIds?.length && savedText ? omitDrawingRequestText(savedText) : savedText) || drawingResultText(task, locale) : toolConclusion ? savedText || toolConclusion : task.progressText || savedText;
      return <article key={task.id} data-turn-id={task.id} className={`project-chat-turn${highlighted ? ' is-linked-selected' : ''}`}>
        <div className="project-chat-user">{toolCopy ? <>
          <span>{t(locale, toolCopy.zh, toolCopy.en)}</span>
          {customRequest && <div className="agent-tool-request-detail">{customRequest}</div>}
          {sourceAssetId && (sourceDesign ? <button type="button" className="agent-tool-source" aria-label={t(locale, `在画布中查看原图 ${sourceDesign.title}`, `View source image ${sourceDesign.title} on canvas`)} onClick={() => onFocusDesign(sourceDesign)}>
            <ProjectCoverImage libraryId={libraryId} projectId={projectId} coverAssetId={sourceAssetId} alt={sourceDesign.title} />
            <span><small>{t(locale, '原图', 'Source image')}</small><span>{sourceDesign.title}</span></span><Icon name="arrow-up-right" size={13} />
          </button> : <div className="agent-tool-source">
            <ProjectCoverImage libraryId={libraryId} projectId={projectId} coverAssetId={sourceAssetId} alt={t(locale, '原图', 'Source image')} />
            <span>{t(locale, '原图已不在画布中', 'Source image is no longer on the canvas')}</span>
          </div>)}
          {!sourceAssetId && <div className="agent-tool-request-detail">{t(locale, '未记录原图信息', 'Source image was not recorded')}</div>}
        </> : task.requestText}
          {Boolean(inputAssetIds.length) && <div className="agent-turn-inputs">{inputAssetIds.map((assetId, index) => <ProjectCoverImage key={assetId} libraryId={libraryId} projectId={projectId} coverAssetId={assetId} alt={t(locale, `参考图片 ${index + 1}`, `Reference image ${index + 1}`)} />)}</div>}
        </div>
        <div className="project-chat-assistant"><span className="project-chat-author">Formelier</span>
          {task.agentTurn && <details className="agent-turn-process" open={active || undefined}>
            <summary>
              {showOrb && <ThinkingOrbCanvas className="agent-process-orb" mode={orbMode} />}
              <span className={showOrb ? 'agent-progress-text' : undefined}>{active ? task.agentEvents?.some((event) => event.kind === 'generation') ? t(locale, '正在作图', 'Drawing') : t(locale, '思考中', 'Thinking') : t(locale, '处理过程', 'Process')}</span>
              {!showOrb && <Icon name="chevron-down" size={13} />}
            </summary>
            <ol>{task.agentEvents?.map((event, index, events) => {
              const current = showOrb && index === events.length - 1;
              return <li key={`${event.at}-${index}`}><Icon name={current ? 'clock' : event.kind === 'failed' ? 'circle-alert' : 'check'} size={12} /><span className={current ? 'agent-progress-text' : undefined}>{event.kind === 'checking' && (event.detail?.length ?? 0) > 64 ? eventLabels.checking[locale === 'zh-CN' ? 0 : 1] : event.detail ?? eventLabels[event.kind][locale === 'zh-CN' ? 0 : 1]}</span></li>;
            })}</ol>
          </details>}
          {resultText && <AnalysisMessageBody text={resultText} />}
          {task.agentPlan?.question && <DrawingQuestionHistory locale={locale} question={task.agentPlan.question} answer={turns.find((entry) => entry.conversationParentTaskId === task.id)?.requestText} />}
          {active && <p className="agent-turn-status" role="status">
            {showOrb && !task.agentTurn && <ThinkingOrbCanvas className="agent-process-orb" mode={orbMode} />}
            <span className={showOrb && !task.agentTurn ? 'agent-progress-text' : undefined}>{stopping ? t(locale, '正在停止…', 'Stopping…') : t(locale, '处理中…', 'Working…')}</span>
            {!readOnly && <button type="button" disabled={stopping} onClick={() => onCancel(outputTasks.find((entry) => ['running', 'queued'].includes(entry.state))!)}>{stopping ? t(locale, '正在停止…', 'Stopping…') : t(locale, '停止', 'Stop')}</button>}
          </p>}
          {outputs.length > 0 && <div className="agent-turn-results">{outputs.map((design) => {
            const source = outputTasks.find((entry) => entry.id === design.sourceTaskId);
            const titleIndex = /^图片 ([1-8])$/u.exec(design.title)?.[1];
            const indexed = titleIndex ? source?.generationSlots?.[Number(titleIndex) - 1] : undefined;
            const slot = indexed?.assetId === design.assetId ? indexed : source?.generationSlots?.find((entry) => entry.assetId === design.assetId);
            return <AgentOutputCard key={design.id} locale={locale} design={design} review={slot?.review} libraryId={libraryId} projectId={projectId} selected={selectedDesignIds.includes(design.id)} onContextMenu={(point) => onImageContextMenu?.(design, point)} onFocus={() => onFocusDesign(design)} />;
          })}</div>}
          {failed.map((entry) => {
            if (entry.agentTurn || entry.preparation?.kind === 'drawing') return <div key={entry.id} className="agent-turn-error" role="alert"><p>{t(locale, '这条旧作图任务无法继续。请在下方对话重新发送需要完成的要求。', 'This older drawing task cannot continue. Restate the remaining request in the conversation below.')}</p></div>;
            return <div key={entry.id} className="agent-turn-error" role="alert">
              <p>{entry.state === 'cancelled' ? t(locale, '已停止', 'Stopped') : entry.state === 'unknown' ? t(locale, '任务已中断，结果状态未知。可检查后重试。', 'Interrupted; result status is unknown. Review before retrying.') : taskFailureMessage(locale, entry)}</p>
              {!readOnly && (entry.generationSlots ? entry.generationSlots.filter((slot) => ['failed', 'cancelled'].includes(slot.state)).map((slot) => <button type="button" key={slot.id} onClick={() => onRetry(entry, slot.id)}>{t(locale, '重试', 'Retry')}</button>) : <button type="button" onClick={() => onRetry(entry)}>{t(locale, '重试', 'Retry')}</button>)}
            </div>;
          })}
        </div>
      </article>;
    })}
  </div>;
};
