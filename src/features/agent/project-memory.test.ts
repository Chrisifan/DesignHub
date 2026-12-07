import { expect, it } from 'vitest';
import { confirmProjectMemory, deleteProjectMemory, listActiveProjectMemory, updateProjectMemory, upsertProjectMemory } from './project-memory';

const scope = { libraryId: 'library', projectId: 'project' };
const requirement = { ...scope, key: 'headline', text: '夏日限定', kind: 'requirement' as const, explicit: true, source: { messageId: 'turn-1', quote: '标题写夏日限定' } };

it('activates explicit requirements while inferred preferences require confirmation', () => {
  let entries = upsertProjectMemory([], requirement);
  entries = upsertProjectMemory(entries, { ...requirement, key: 'palette', kind: 'preference', text: 'blue', explicit: false });
  expect(listActiveProjectMemory(entries, scope).map((entry) => entry.text)).toEqual(['夏日限定']);
  entries = confirmProjectMemory(entries, scope, entries[1]!.id);
  expect(listActiveProjectMemory(entries, scope).map((entry) => entry.text)).toEqual(['夏日限定', 'blue']);
});

it('replaces a prior decision for the same key with provenance and no cross-project inheritance', () => {
  let entries = upsertProjectMemory([], requirement);
  const old = entries[0]!;
  entries = upsertProjectMemory(entries, { ...requirement, projectId: 'other', text: 'other' });
  entries = upsertProjectMemory(entries, { ...requirement, text: '冬日限定', source: { messageId: 'turn-2', quote: '改为冬日限定' } });
  expect(listActiveProjectMemory(entries, scope)).toEqual([expect.objectContaining({ text: '冬日限定', source: { messageId: 'turn-2', quote: '改为冬日限定' }, supersedes: old.id })]);
  expect(entries.find((entry) => entry.id === old.id)?.status).toBe('superseded');
  expect(listActiveProjectMemory(entries, { ...scope, projectId: 'other' }).map((entry) => entry.text)).toEqual(['other']);
});

it('does not let an inferred preference replace a confirmed requirement', () => {
  const entries = upsertProjectMemory(upsertProjectMemory([], requirement), { ...requirement, explicit: false, text: 'inferred text' });
  expect(listActiveProjectMemory(entries, scope).map((entry) => entry.text)).toEqual(['夏日限定']);
});

it('edits and deletes scoped memory without mutating input or exposing another project', () => {
  const entries = upsertProjectMemory([], requirement);
  const id = entries[0]!.id;
  expect(() => updateProjectMemory(entries, { ...scope, projectId: 'other' }, id, { text: 'leak' })).toThrow('PROJECT_MEMORY_NOT_FOUND');
  const edited = updateProjectMemory(entries, scope, id, { text: '春日限定', status: 'inactive' });
  expect(listActiveProjectMemory(edited, scope)).toEqual([]);
  expect(entries[0]!.text).toBe('夏日限定');
  expect(deleteProjectMemory(edited, scope, id)).toEqual([]);
});

it('rejects missing provenance and unbounded memory values', () => {
  expect(() => upsertProjectMemory([], { ...requirement, source: { messageId: '', quote: '' } })).toThrow('PROJECT_MEMORY_INVALID');
  expect(() => upsertProjectMemory([], { ...requirement, text: 'a'.repeat(12001) })).toThrow('PROJECT_MEMORY_INVALID');
});
