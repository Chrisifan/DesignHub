// Adapted from OneLoop DiscoveryQuestion; see THIRD_PARTY_NOTICES.md.
import type { DrawingQuestion } from '../../features/agent/drawing-quality';
import type { Locale } from '../i18n';
import { t } from './ui';
export const DrawingQuestionHistory = ({ question, answer, locale }: { question: DrawingQuestion; answer?: string; locale: Locale }) => <div className="drawing-question-history"><ol aria-label={t(locale, '问题选项', 'Question choices')}>{question.options.map((option, index) => <li key={option} data-answered={answer === option || undefined}><span className="drawing-question-number">{index + 1}</span><span>{option}{question.recommendedOption === option && <small>{t(locale, '推荐', 'Recommended')}</small>}{answer === option && <small>{t(locale, '你的回答', 'Your answer')}</small>}</span></li>)}</ol></div>;
