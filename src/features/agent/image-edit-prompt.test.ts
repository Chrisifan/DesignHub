import { expect, it } from 'vitest';
import { bindImageEditPrompt, preservesImageSubject } from './image-edit-prompt';
import { parseRequest } from './request-spec';

it.each(['树更绿一点，不要改变人', '调整背景，不要修改人物。', 'Brighten the sky, do not change the person.'])('treats %s as an edit with subject protection', (goal) => {
  expect(parseRequest({ goal })).toMatchObject({ intent: 'edit', forbidsImages: false, visual: true });
});

it('keeps whole-subject protection separate from part-only restrictions and requests to skip editing', () => {
  expect(preservesImageSubject('只换服装，不要修改人物的脸。')).toBe(false);
  expect(preservesImageSubject("Do not change the person's pose.")).toBe(false);
  expect(parseRequest({ goal: '不要修改图片，只检查。' }).forbidsImages).toBe(true);
});

it('binds source-first attachments without swapping their edit roles', () => {
  expect(bindImageEditPrompt('Keep 图一 and use the face from 图二.', 'base', ['face'], ['base', 'face']))
    .toBe('Keep BASE_IMAGE and use the face from REFERENCE_IMAGE_1.');
});

it('binds multiple references in their actual request order', () => {
  expect(bindImageEditPrompt('图一提供风格，图二为底图，图三提供人脸。', 'base', ['face', 'style'], ['style', 'base', 'face']))
    .toBe('REFERENCE_IMAGE_2提供风格，BASE_IMAGE为底图，REFERENCE_IMAGE_1提供人脸。');
});

it('does not infer user numbering from the provider input order when attachments are unknown', () => {
  expect(bindImageEditPrompt('Use 图一 in 图二.', 'base', ['face'], [])).toBe('Use 图一 in 图二.');
});

it('does not partially rewrite an unbound image number or change image quantities', () => {
  expect(bindImageEditPrompt('图一提供人脸；保留两张图。图12和Image 12未提供。', 'base', ['face'], ['face', 'base']))
    .toBe('REFERENCE_IMAGE_1提供人脸；保留两张图。图12和Image 12未提供。');
});

it('does not partially rewrite an unbound Chinese image number', () => {
  expect(bindImageEditPrompt('图一百未提供，图一提供人脸，图二为底图。', 'base', ['face'], ['face', 'base']))
    .toBe('图一百未提供，REFERENCE_IMAGE_1提供人脸，BASE_IMAGE为底图。');
});

it('supports two-digit Chinese attachment numbers without renumbering unused attachments', () => {
  const attachments = [...Array.from({ length: 10 }, (_, index) => `other-${index}`), 'face', 'base'];
  expect(bindImageEditPrompt('Use 图十一 on 图十二, leaving 图十 aside.', 'base', ['face'], attachments))
    .toBe('Use REFERENCE_IMAGE_1 on BASE_IMAGE, leaving 图十 aside.');
});

it('keeps single-image edits and already-bound role names intact', () => {
  expect(bindImageEditPrompt('Edit 图一.', 'base', [], ['base'])).toBe('Edit 图一.');
  const prompt = 'Use REFERENCE_IMAGE_1 to edit BASE_IMAGE.';
  expect(bindImageEditPrompt(prompt, 'base', ['face'], ['face', 'base'])).toBe(prompt);
});


it.each(['一致', '一样', '一模一样', '一直', '一切细节', '一丝不变'])('does not swallow the first character of %s after a Chinese image label', (suffix) => {
  expect(bindImageEditPrompt(`发型必须与原图二${suffix}，妆容与图一${suffix}。`, 'base', ['face'], ['face', 'base']))
    .toBe(`发型必须与原BASE_IMAGE${suffix}，妆容与REFERENCE_IMAGE_1${suffix}。`);
});
