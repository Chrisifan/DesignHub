import { useEffect, useRef, useState } from 'react';

import { type Locale } from '../../app/i18n';
import { t } from '../../app/studio/ui';
import { LoadingIndicator } from '../../app/studio/overlay';
import { isRegionInside, normalizeRegion, type Region } from './selection';

export type MaskEditorProps = {
  image: { width: number; height: number };
  imageUrl?: string;
  className?: string;
  hideActions?: boolean;
  locale?: Locale;
  regions?: readonly Region[];
  readOnly?: boolean;
  onChange?: (regions: Region[]) => void;
  onApply?: (regions: Region[]) => void;
  onCancel?: () => void;
  onClear?: () => void;
};

export const MaskEditor = ({ image, imageUrl, className = '', hideActions = false, locale = 'en', regions = [], readOnly = false, onChange, onApply, onCancel, onClear }: MaskEditorProps) => {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<{ x: number; y: number }>();
  const [pointer, setPointer] = useState<{ x: number; y: number }>();
  const stageRef = useRef<HTMLDivElement>(null);
  useEffect(() => { setDraft(undefined); setPointer(undefined); }, [open, imageUrl]);
  const labels = {
    title: t(locale, '区域选择', 'Region selection'),
    select: t(locale, '框选区域', 'Select regions'),
    hint: t(locale, '在图片上拖动框选，可添加多个区域。', 'Drag on the image to add multiple regions.'),
    apply: t(locale, '应用并运行', 'Apply and run'),
    cancel: t(locale, '取消', 'Cancel'),
    clear: t(locale, '清除区域', 'Clear regions'),
    remove: (index: number) => t(locale, `删除区域 ${index + 1}`, `Remove region ${index + 1}`),
  };
  const pointAt = (clientX: number, clientY: number): { x: number; y: number } | undefined => {
    const bounds = stageRef.current?.getBoundingClientRect();
    if (!bounds || bounds.width <= 0 || bounds.height <= 0) return undefined;
    return {
      x: Math.min(image.width, Math.max(0, (clientX - bounds.left) / bounds.width * image.width)),
      y: Math.min(image.height, Math.max(0, (clientY - bounds.top) / bounds.height * image.height)),
    };
  };
  const finish = (clientX: number, clientY: number): void => {
    const end = pointAt(clientX, clientY);
    if (draft && end) {
      const next = normalizeRegion(draft, end);
      if (isRegionInside(next, image)) onChange?.([...regions, next]);
    }
    setDraft(undefined);
    setPointer(undefined);
  };
  const previewRegion = draft && pointer ? normalizeRegion(draft, pointer) : undefined;
  return <section className={`canvas-mask-editor ${className}`.trim()} aria-label={labels.title} role="form">
    <button type="button" className="canvas-mask-editor__open" onClick={() => setOpen((value) => !value)} disabled={readOnly} aria-expanded={open}>{labels.select}</button>
    {open && <div className="canvas-mask-editor__selector">
      <p>{labels.hint}</p>
      {open && <div ref={stageRef} className="canvas-mask-editor__stage" onMouseDown={(event) => { if (!readOnly) { const point = pointAt(event.clientX, event.clientY); setDraft(point); setPointer(point); } }} onMouseMove={(event) => { if (draft) setPointer(pointAt(event.clientX, event.clientY)); }} onMouseUp={(event) => finish(event.clientX, event.clientY)} onMouseLeave={(event) => { if (draft && event.buttons === 0) finish(event.clientX, event.clientY); }}>
        {imageUrl ? <img src={imageUrl} alt={t(locale, '用于框选区域的原图', 'Source image for region selection')} draggable={false} /> : <div className="canvas-mask-editor__empty"><LoadingIndicator>{t(locale, '原图加载中…', 'Loading source image…')}</LoadingIndicator></div>}
        <svg viewBox={`0 0 ${image.width} ${image.height}`} preserveAspectRatio="none" aria-hidden="true">
          {regions.map((region, index) => <rect key={`${region.x}-${region.y}-${index}`} x={region.x} y={region.y} width={region.width} height={region.height} />)}
          {previewRegion && <rect className="is-drawing" x={previewRegion.x} y={previewRegion.y} width={previewRegion.width} height={previewRegion.height} />}
        </svg>
      </div>}
      {regions.map((region, index) => <div className="canvas-mask-editor__region" key={`${region.x}-${region.y}-${index}`}><span>{t(locale, `区域 ${index + 1}`, `Region ${index + 1}`)} · {Math.round(region.x)}, {Math.round(region.y)} · {Math.round(region.width)} × {Math.round(region.height)}</span><button type="button" aria-label={labels.remove(index)} disabled={readOnly} onClick={() => onChange?.(regions.filter((_, regionIndex) => regionIndex !== index))}>×</button></div>)}
      {!hideActions && <div className="canvas-mask-editor__actions"><button type="button" onClick={() => onApply?.([...regions])} disabled={readOnly || regions.length === 0}>{labels.apply}</button><button type="button" onClick={onCancel}>{labels.cancel}</button><button type="button" onClick={() => { onChange?.([]); onClear?.(); }} disabled={readOnly || regions.length === 0}>{labels.clear}</button></div>}
    </div>}
  </section>;
};
