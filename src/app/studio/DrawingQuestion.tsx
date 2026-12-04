// Adapted from OneLoop DiscoveryQuestion; see THIRD_PARTY_NOTICES.md.
import { useId, useRef, useState } from 'react';
import type { DrawingQuestion } from '../../features/agent/drawing-quality';
import type { Locale } from '../i18n';
import { Icon, t } from './ui';
export const DrawingQuestionHistory = ({ question, answer, locale }: { question: DrawingQuestion; answer?: string; locale: Locale }) => <div className="drawing-question-history"><ol aria-label={t(locale, '问题选项', 'Question choices')}>{question.options.map((option, index) => <li key={option} data-answered={answer === option || undefined}><span className="drawing-question-number">{index + 1}</span><span>{option}{question.recommendedOption === option && <small>{t(locale, '推荐', 'Recommended')}</small>}{answer === option && <small>{t(locale, '你的回答', 'Your answer')}</small>}</span></li>)}</ol></div>;
export const DrawingQuestionCard = ({ question, content, locale, disabled, open = true, onClose, onAnswer }: { question: DrawingQuestion; content: string; locale: Locale; disabled: boolean; open?: boolean; onClose: () => void; onAnswer: (answer: string) => Promise<boolean> }) => {
  const titleId = useId();
  const [selected, setSelected] = useState<string>();
  const [custom, setCustom] = useState('');
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const answer = custom.trim() || selected;
  const submit = async (skip = false) => {
    if (disabled || submitting.current || !skip && !answer) return;
    submitting.current = true; setBusy(true);
    try { await onAnswer(skip ? t(locale, '暂时跳过这个问题，请按合理默认继续。', 'Skip this question and continue with reasonable defaults.') : answer!); }
    catch { /* Preserve the selected answer for retry; the caller reports submission errors. */ }
    finally { submitting.current = false; setBusy(false); }
  };
  return <section className="drawing-question" aria-labelledby={titleId} hidden={!open}>
    <header><span id={titleId}><Icon name="message-square" size={16} />{t(locale, '问题', 'Question')}</span><button type="button" aria-label={t(locale, '收起问题', 'Dismiss question')} onClick={onClose}><Icon name="x" size={15} /></button></header>
    <div className="drawing-question-body" tabIndex={0} role="region" aria-label={t(locale, '问题内容', 'Question content')}><p>{content}</p><div role="group" aria-label={t(locale, '选择回答', 'Choose an answer')}>{question.options.map((option, index) => <button type="button" key={option} className="drawing-question-option" disabled={disabled || busy} aria-label={option} aria-pressed={selected === option} onClick={() => { setSelected(option); setCustom(''); }}><span className="drawing-question-number">{index + 1}</span><span>{option}{question.recommendedOption === option && <small>{t(locale, '推荐', 'Recommended')}</small>}</span><Icon name="arrow-right" size={15} /></button>)}</div></div>
    <footer><label><Icon name="pencil" size={15} /><textarea aria-label={t(locale, '自行撰写回复', 'Write your own reply')} placeholder={t(locale, '或自行撰写回复', 'Or write your own reply')} value={custom} disabled={disabled || busy} rows={Math.min(3, custom.split('\n').length)} onChange={(event) => { setCustom(event.target.value); setSelected(undefined); }} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) { event.preventDefault(); void submit(); } }} /></label><div><button type="button" disabled={disabled || busy} onClick={() => void submit(true)}>{t(locale, '跳过', 'Skip')}</button><button type="button" className="drawing-question-send" aria-label={t(locale, '发送回答', 'Send answer')} disabled={disabled || busy || !answer} onClick={() => void submit()}>{busy ? t(locale, '发送中', 'Sending') : t(locale, '发送', 'Send')}</button></div></footer>
  </section>;
};
