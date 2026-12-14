import { expect, it } from 'vitest';
import { configurationModels, modelPurposeProfile, updateModelProfile } from './model-configuration';
import type { ProviderConfig } from './config';

const saved: ProviderConfig = {
  conversation: { baseUrl: 'https://chat.example/v1', models: { conversation: 'chat', 'vision-analysis': 'vision' } },
  image: { baseUrl: 'https://image.example/v1', imageTransport: 'responses', models: { 'image-generation': 'image', 'image-editing': 'image' } },
  nativeSearch: { model: 'chat', status: 'supported', testedAt: '2026-12-12T00:00:00Z' },
};

it('includes legacy vision and image assignments in the unified model lists', () => {
  expect(configurationModels(saved, 'conversation')).toEqual(['chat', 'vision']);
  expect(configurationModels(saved, 'image')).toEqual(['image']);
  expect(modelPurposeProfile('vision-analysis')).toBe('conversation');
  expect(modelPurposeProfile('image-editing')).toBe('image');
});

it('updates image purposes without changing chat, vision, or search verification', () => {
  const next = updateModelProfile(saved, 'image', { baseUrl: 'https://new-image.example/v1', imageTransport: 'images', catalog: ['generate', 'edit'], assignments: { 'image-generation': 'generate', 'image-editing': 'edit' } });
  expect(next.conversation).toEqual(saved.conversation);
  expect(next.nativeSearch).toEqual(saved.nativeSearch);
  expect(next.image).toEqual({ baseUrl: 'https://new-image.example/v1', imageTransport: 'images', availableModels: ['generate', 'edit'], models: { 'image-generation': 'generate', 'image-editing': 'edit' } });
});

it('accepts a vision-only configuration and keeps the separate image profile', () => {
  const next = updateModelProfile(saved, 'conversation', { baseUrl: 'https://vision.example/v1', catalog: ['vision-new'], assignments: { 'vision-analysis': 'vision-new' } });
  expect(next.conversation.models).toEqual({ 'vision-analysis': 'vision-new' });
  expect(next.image).toEqual(saved.image);
  expect(next.nativeSearch).toBeUndefined();
});

it('offers exactly planning, vision, and image purposes while retaining both image actions', async () => {
  const { modelPurposes, profilePurposes } = await import('./model-configuration');
  expect(modelPurposes.map(({ id }) => id)).toEqual(['conversation', 'vision-analysis', 'image-generation']);
  expect(profilePurposes('image').map(({ id }) => id)).toEqual(['image-generation', 'image-editing']);
});

it('edits and removes a vision assignment without changing the planning model', async () => {
  const { updateModelPurpose, removeModelPurpose } = await import('./model-configuration');
  const next = updateModelPurpose(saved, 'vision-analysis', { baseUrl: saved.conversation.baseUrl, catalog: ['chat', 'vision-new'], assignments: { 'vision-analysis': 'vision-new' } });
  expect(next.conversation.models).toEqual({ conversation: 'chat', 'vision-analysis': 'vision-new' });
  expect(next.nativeSearch).toEqual(saved.nativeSearch);
  const removed = removeModelPurpose(next, 'vision-analysis');
  expect(removed.conversation.models).toEqual({ conversation: 'chat' });
  expect(removed.conversation.baseUrl).toBe(saved.conversation.baseUrl);
  expect(removed.image).toEqual(saved.image);
});

it('removes planning while retaining the vision model and shared endpoint', async () => {
  const { removeModelPurpose } = await import('./model-configuration');
  const next = removeModelPurpose(saved, 'conversation');
  expect(next.conversation.models).toEqual({ 'vision-analysis': 'vision' });
  expect(next.conversation.baseUrl).toBe(saved.conversation.baseUrl);
  expect(next.image).toEqual(saved.image);
  expect(next.nativeSearch).toBeUndefined();
});
