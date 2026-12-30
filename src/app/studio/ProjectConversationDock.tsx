import { useImperativeHandle, useLayoutEffect, useRef, useState, type ComponentProps, type Ref } from 'react';
import type { ProjectDesign } from '../../features/projects/metadata';
import { ConversationDock, maxAttachmentCount } from './ConversationDock';
import { canvasMentionToken, splitCanvasMentions } from './canvas-mentions';
import { t } from './ui';

type MentionRange = { start: number; end: number };
type Mentions = Map<string, string>;

const mentionedImages = (value: string, mentions: Mentions) => (
  splitCanvasMentions(value).flatMap((part, index) => {
    const assetId = index % 2 ? mentions.get(part) : undefined;
    return assetId ? [assetId] : [];
  })
);

export type ProjectConversationDraft = {
  value: string;
  assetIds: string[];
  missingReference: boolean;
  addReferences: (images: readonly ProjectDesign[], range?: MentionRange, focus?: boolean) => void;
  clearSubmitted: (value: string) => void;
};

type ProjectConversationDockProps = Omit<ComponentProps<typeof ConversationDock>,
  'value' | 'onValueChange' | 'attachments' | 'onAttachmentsChange' | 'onImportImages' | 'onCanvasReference' | 'textareaRef'> & {
  ref: Ref<ProjectConversationDraft>;
  canvasDesigns: readonly ProjectDesign[];
  importImages: (files: readonly File[]) => Promise<readonly ProjectDesign[]>;
};

export const ProjectConversationDock = ({ ref, importImages, canvasDesigns, ...props }: ProjectConversationDockProps) => {
  const [value, setValue] = useState('');
  const draft = useRef('');
  const mentions = useRef<Mentions>(new Map());
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const nextCaret = useRef<number | undefined>(undefined);
  const updateValue = (next: string) => {
    draft.current = next;
    setValue(next);
  };
  useLayoutEffect(() => {
    const caret = nextCaret.current;
    nextCaret.current = undefined;
    if (caret === undefined || !inputRef.current) return;
    inputRef.current.focus();
    inputRef.current.setSelectionRange(caret, caret);
  }, [value]);

  const addReferences: ProjectConversationDraft['addReferences'] = (images, range, focus) => {
    const current = draft.current;
    const before = current.slice(0, range?.start ?? current.length);
    const after = range ? current.slice(range.end) : '';
    const selected = new Set(mentionedImages(before + after, mentions.current));
    const tokens: string[] = [];
    for (const image of images) {
      if (selected.has(image.assetId) && !range) continue;
      if (!selected.has(image.assetId) && selected.size >= maxAttachmentCount) {
        props.notify(t(props.locale, '每条消息最多引用 8 张图片。', 'Each message can reference up to 8 images.'));
        break;
      }
      selected.add(image.assetId);
      tokens.push(canvasMentionToken(image.title, image.assetId, mentions.current));
    }
    if (!tokens.length) return;
    const leading = !range && before && !/\s$/u.test(before) ? ' ' : '';
    const trailing = /^\s/u.test(after) ? '' : ' ';
    const inserted = `${before}${leading}${tokens.join(' ')}${trailing}`;
    if (focus || range) nextCaret.current = inserted.length;
    updateValue(inserted + after);
  };
  const selected = mentionedImages(value, mentions.current);
  useImperativeHandle(ref, () => ({
    value,
    assetIds: [...new Set(selected)],
    missingReference: selected.some((assetId) => !canvasDesigns.some((design) => design.assetId === assetId)),
    addReferences,
    clearSubmitted: (submitted) => {
      if (draft.current !== submitted) return;
      mentions.current.clear();
      updateValue('');
    },
  }));
  return <ConversationDock
    {...props}
    textareaRef={inputRef}
    value={value}
    attachments={[]}
    onValueChange={updateValue}
    onAttachmentsChange={() => undefined}
    canvasDesigns={canvasDesigns}
    onCanvasReference={(design, range) => addReferences([design], range)}
    onImportImages={async (files) => addReferences(await importImages(files))}
  />;
};
