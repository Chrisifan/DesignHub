import { expect, it } from 'vitest';
import { imageTools } from '../../src/features/image-tools/target';

import {
  AGENT_TOOL_ALLOWLIST,
  validateAgentToolRequest,
} from '../../src/features/agent/tool-contracts';

it('exposes the production Design Agent tools', () => {
  expect(AGENT_TOOL_ALLOWLIST).toEqual([
    'read-project', 'read-canvas', 'generate-image', 'edit-image', ...imageTools, 'inspect-image', 'export-image',
    'remember-requirement', 'discuss', 'search-web', 'read-web',
  ]);
  expect(validateAgentToolRequest({ tool: 'run-shell', target: {}, params: {} })).toEqual({
    ok: false,
    reason: 'TOOL_NOT_ALLOWED',
  });
});
it('requires a project target and object parameters for an allowed tool', () => {
  expect(validateAgentToolRequest({ tool: 'inspect-image', target: {}, params: {} })).toEqual({
    ok: false,
    reason: 'TARGET_REQUIRED',
  });
  expect(validateAgentToolRequest({ tool: 'inspect-image', target: { projectId: 'p1' }, params: null })).toEqual({
    ok: false,
    reason: 'PARAMS_REQUIRED',
  });
  expect(validateAgentToolRequest({ tool: 'inspect-image', target: { projectId: 'p1' }, params: {} })).toEqual({ ok: true });
});

it('rejects target identifiers that attempt to escape the project boundary', () => {
  expect(validateAgentToolRequest({
    tool: 'resize',
    target: { projectId: 'p1', layerId: '../other-project' },
    params: { operation: 'resize' },
  })).toEqual({ ok: false, reason: 'INVALID_TARGET' });
});

it('uses the shared bounded JSON validation and accepts a design prompt', () => {
  const request = { tool: 'generate-image', target: { projectId: 'project.1' } };
  expect(validateAgentToolRequest({ ...request, params: { prompt: 'A poster with shell illustrations' } })).toEqual({ ok: true });
  expect(validateAgentToolRequest({ ...request, params: JSON.parse('{"nested":{"__proto__":{"polluted":true}}}') })).toEqual({ ok: false, reason: 'UNSAFE_PARAMS' });
  expect(validateAgentToolRequest({ ...request, params: { width: Infinity } })).toEqual({ ok: false, reason: 'UNSAFE_PARAMS' });
});
