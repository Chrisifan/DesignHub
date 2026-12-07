export type ProjectMemoryScope = { libraryId: string; projectId: string };
export type ProjectMemoryEntry = ProjectMemoryScope & {
  id: string;
  key: string;
  text: string;
  kind: 'requirement' | 'decision' | 'preference';
  status: 'active' | 'candidate' | 'inactive' | 'superseded';
  source: { messageId: string; quote: string };
  supersedes?: string;
  createdAt: string;
  updatedAt: string;
};
export type ProjectMemoryInput = ProjectMemoryScope & Pick<ProjectMemoryEntry, 'key' | 'text' | 'kind' | 'source'> & { explicit: boolean };
const text = (value: unknown, limit: number): value is string => typeof value === 'string' && value.trim().length > 0 && value.length <= limit;
const sameScope = (entry: ProjectMemoryScope, scope: ProjectMemoryScope): boolean => entry.libraryId === scope.libraryId && entry.projectId === scope.projectId;
const validScope = (scope: ProjectMemoryScope): boolean => text(scope.libraryId, 200) && text(scope.projectId, 200);
export const isProjectMemoryEntry = (value: unknown): value is ProjectMemoryEntry => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const entry = value as ProjectMemoryEntry;
  return validScope(entry) && text(entry.id, 200) && text(entry.key, 200) && text(entry.text, 12000)
    && ['requirement', 'decision', 'preference'].includes(entry.kind) && ['active', 'candidate', 'inactive', 'superseded'].includes(entry.status)
    && Boolean(entry.source && text(entry.source.messageId, 200) && text(entry.source.quote, 12000))
    && text(entry.createdAt, 40) && Number.isFinite(Date.parse(entry.createdAt)) && text(entry.updatedAt, 40) && Number.isFinite(Date.parse(entry.updatedAt))
    && (entry.supersedes === undefined || text(entry.supersedes, 200));
};
const findScoped = (entries: readonly ProjectMemoryEntry[], scope: ProjectMemoryScope, id: string): ProjectMemoryEntry => {
  if (!validScope(scope)) throw new Error('PROJECT_MEMORY_INVALID');
  const found = entries.find((entry) => entry.id === id && sameScope(entry, scope));
  if (!found) throw new Error('PROJECT_MEMORY_NOT_FOUND');
  return found;
};
export const listActiveProjectMemory = (entries: readonly ProjectMemoryEntry[], scope: ProjectMemoryScope): ProjectMemoryEntry[] => {
  if (!validScope(scope)) throw new Error('PROJECT_MEMORY_INVALID');
  return structuredClone(entries.filter((entry) => sameScope(entry, scope) && entry.status === 'active'));
};
export const upsertProjectMemory = (entries: readonly ProjectMemoryEntry[], input: ProjectMemoryInput): ProjectMemoryEntry[] => {
  const now = new Date().toISOString();
  const previous = entries.filter((entry) => sameScope(entry, input) && entry.key === input.key && entry.status === 'active').at(-1);
  const entry: ProjectMemoryEntry = { id: `memory-${crypto.randomUUID()}`, libraryId: input.libraryId, projectId: input.projectId, key: input.key, text: input.text, kind: input.kind, status: input.explicit ? 'active' : 'candidate', source: structuredClone(input.source), ...(input.explicit && previous ? { supersedes: previous.id } : {}), createdAt: now, updatedAt: now };
  if (!isProjectMemoryEntry(entry) || typeof input.explicit !== 'boolean') throw new Error('PROJECT_MEMORY_INVALID');
  if (entries.filter((candidate) => sameScope(candidate, input)).length >= 1000) throw new Error('PROJECT_MEMORY_LIMIT');
  return [...entries.map((candidate) => input.explicit && sameScope(candidate, input) && candidate.key === input.key && candidate.status === 'active' ? { ...structuredClone(candidate), status: 'superseded' as const, updatedAt: now } : structuredClone(candidate)), entry];
};
export const confirmProjectMemory = (entries: readonly ProjectMemoryEntry[], scope: ProjectMemoryScope, id: string): ProjectMemoryEntry[] => {
  const selected = findScoped(entries, scope, id);
  if (selected.status !== 'candidate') throw new Error('PROJECT_MEMORY_NOT_CANDIDATE');
  const now = new Date().toISOString();
  const previous = entries.filter((entry) => sameScope(entry, scope) && entry.key === selected.key && entry.status === 'active').at(-1);
  return entries.map((entry) => entry.id === id && sameScope(entry, scope) ? { ...structuredClone(entry), status: 'active', updatedAt: now, ...(previous ? { supersedes: previous.id } : {}) }
    : sameScope(entry, scope) && entry.key === selected.key && entry.status === 'active' ? { ...structuredClone(entry), status: 'superseded', updatedAt: now } : structuredClone(entry));
};
export const updateProjectMemory = (entries: readonly ProjectMemoryEntry[], scope: ProjectMemoryScope, id: string, patch: { text?: string; status?: 'active' | 'inactive' }): ProjectMemoryEntry[] => {
  const selected = findScoped(entries, scope, id);
  if (patch.status === 'active' && selected.status === 'candidate') throw new Error('PROJECT_MEMORY_CONFIRM_REQUIRED');
  const now = new Date().toISOString();
  const updated = { ...selected, ...patch, updatedAt: now };
  if (!isProjectMemoryEntry(updated)) throw new Error('PROJECT_MEMORY_INVALID');
  return entries.map((entry) => entry.id === id && sameScope(entry, scope) ? structuredClone(updated)
    : updated.status === 'active' && sameScope(entry, scope) && entry.key === updated.key && entry.status === 'active' ? { ...structuredClone(entry), status: 'superseded', updatedAt: now } : structuredClone(entry));
};
export const deleteProjectMemory = (entries: readonly ProjectMemoryEntry[], scope: ProjectMemoryScope, id: string): ProjectMemoryEntry[] => {
  findScoped(entries, scope, id);
  return structuredClone(entries.filter((entry) => entry.id !== id || !sameScope(entry, scope)));
};
