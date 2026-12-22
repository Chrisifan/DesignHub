import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { AgentSettings } from '../../platform/agent-contracts';
import type { ProviderConfigMap } from '../../features/providers/config';
import { ConversationSettings } from './ConversationSettings';
import { LibraryPages } from './LibraryPages';

const originalApi = window.designhub;
afterEach(() => { window.designhub = originalApi; });
const settings: AgentSettings = { enabled: false, toolMode: 'native', providerId: 'openai-compatible', context: { maxInputTokens: 24000, modelContextTokens: 32768, reservedOutputTokens: 8000 }, search: { enabled: true, baseUrl: 'https://search.example.com' } };
const setup = () => {
  const api = {
    loadAgentSettings: vi.fn(async (): Promise<AgentSettings | null> => structuredClone(settings)),
    loadProviderConfigs: vi.fn(async (): Promise<ProviderConfigMap | null> => ({})),
    saveAgentSettings: vi.fn<(input: AgentSettings) => Promise<boolean>>(async () => true),
    storeCredential: vi.fn<(account: string, secret: string) => Promise<boolean>>(async () => true),
  };
  window.designhub = api;
  return api;
};
const ready = async () => { await waitFor(() => expect(screen.getByRole('button', { name: 'Save settings' })).toBeEnabled()); };

it('automatically recognizes model aliases and displays a source-backed capacity and input budget', async () => {
  const api = setup();
  api.loadAgentSettings.mockResolvedValue({ ...settings, contextMode: 'auto', context: { maxInputTokens: 16000, modelContextTokens: 20096, reservedOutputTokens: 4096 } });
  api.loadProviderConfigs.mockResolvedValue({ 'openai-compatible': { conversation: { baseUrl: 'https://proxy.example/v1', models: { conversation: 'gpt-6.1-sol' } }, image: { baseUrl: '', imageTransport: 'images', models: {} } } });
  render(<ConversationSettings locale="en" />); await ready();
  expect(screen.getByRole('combobox', { name: 'Context sizing' })).toHaveValue('auto');
  expect(screen.getByText('ChatGPT 6.1 Sol', { selector: 'strong' })).toBeInTheDocument();
  expect(screen.getByRole('spinbutton', { name: 'Input context limit' })).toHaveValue(64000);
  expect(screen.getByRole('spinbutton', { name: 'Model context window' })).toHaveValue(1050000);
  expect(screen.getByRole('spinbutton', { name: 'Model context window' })).toBeDisabled();
  expect(screen.getByText(/Official model catalog/u)).toBeInTheDocument();
  fireEvent.change(screen.getByRole('combobox', { name: 'Context sizing' }), { target: { value: 'manual' } });
  expect(screen.getByRole('spinbutton', { name: 'Input context limit' })).toBeEnabled();
});

it('marks an unrecognized model capacity unverified instead of claiming that the fallback is its true window', async () => {
  const api = setup();
  api.loadAgentSettings.mockResolvedValue({ ...settings, contextMode: 'auto' });
  api.loadProviderConfigs.mockResolvedValue({ 'openai-compatible': { conversation: { baseUrl: 'https://proxy.example/v1', models: { conversation: 'unknown-local-model' } }, image: { baseUrl: '', imageTransport: 'images', models: {} } } });
  render(<ConversationSettings locale="en" />); await ready();
  expect(screen.getByText(/Capacity unverified/u)).toBeInTheDocument();
});

it('refreshes a changed default provider without discarding unsaved conversation edits', async () => {
  const api = setup();
  api.loadAgentSettings.mockResolvedValue({ ...settings, contextMode: 'auto' });
  api.loadProviderConfigs.mockResolvedValue({
    'openai-compatible': { conversation: { baseUrl: 'https://first.example/v1', models: { conversation: 'gpt-6.1-sol' } }, image: { baseUrl: '', imageTransport: 'images', models: {} } },
    openai: { conversation: { baseUrl: 'https://second.example/v1', models: { conversation: 'gpt-4.1' } }, image: { baseUrl: '', imageTransport: 'images', models: {} } },
  });
  render(<ConversationSettings locale="en" />); await ready();
  expect(screen.getByText('ChatGPT 6.1 Sol', { selector: 'strong' })).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Tavily service URL'), { target: { value: 'https://unsaved.example' } });
  api.loadAgentSettings.mockResolvedValue({ ...settings, providerId: 'openai', contextMode: 'auto' });
  fireEvent(window, new Event('designhub:provider-config-changed'));
  await waitFor(() => expect(screen.getByText('GPT-4.1', { selector: 'strong' })).toBeInTheDocument());
  expect(screen.getByRole('spinbutton', { name: 'Model context window' })).toHaveValue(1047576);
  expect(screen.getByLabelText('Tavily service URL')).toHaveValue('https://unsaved.example');
});

it('loads conversation configuration without exposing an agent opt-in or a task form', async () => {
  setup();
  render(<ConversationSettings locale="en" libraryId="library" />);
  expect(screen.getByRole('button', { name: 'Save settings' })).toBeDisabled();
  await ready();
  expect(screen.getByRole('combobox', { name: 'Model tool protocol' })).toHaveValue('native');
  expect(screen.getByRole('spinbutton', { name: 'Input context limit' })).toHaveValue(24000);
  expect(screen.getByRole('spinbutton', { name: 'Model context window' })).toHaveValue(32768);
  expect(screen.getByRole('spinbutton', { name: 'Reserved output tokens' })).toHaveValue(8000);
  expect(screen.getByRole('checkbox', { name: 'Enable web search' })).toBeChecked();
  expect(screen.getByLabelText('Tavily service URL')).toHaveValue('https://search.example.com');
  expect(screen.getByLabelText('Tavily API key')).toHaveValue('');
  expect(screen.queryByRole('checkbox', { name: /Agent/ })).not.toBeInTheDocument();
  expect(screen.queryByRole('textbox', { name: 'Task goal' })).not.toBeInTheDocument();
});

it('saves edited settings with conversation enabled and keeps secrets only in the credential store', async () => {
  const api = setup();
  render(<ConversationSettings locale="en" libraryId="library" />);
  await ready();
  fireEvent.change(screen.getByRole('combobox', { name: 'Model tool protocol' }), { target: { value: 'structured' } });
  fireEvent.change(screen.getByRole('spinbutton', { name: 'Input context limit' }), { target: { value: '20000' } });
  fireEvent.click(screen.getByRole('checkbox', { name: 'Enable web search' }));
  fireEvent.change(screen.getByLabelText('Tavily service URL'), { target: { value: 'https://search.new.example' } });
  fireEvent.change(screen.getByLabelText('Tavily API key'), { target: { value: ' secret-value ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
  expect(await screen.findByText('Saved')).toBeInTheDocument();
  expect(api.storeCredential).toHaveBeenCalledWith('tavily:search', 'secret-value');
  expect(api.saveAgentSettings).toHaveBeenCalledWith({ enabled: true, toolMode: 'structured', providerId: 'openai-compatible', contextMode: 'manual', context: { maxInputTokens: 20000, modelContextTokens: 32768, reservedOutputTokens: 8000 }, search: { enabled: false, baseUrl: 'https://search.new.example' } });
  expect(screen.getByLabelText('Tavily API key')).toHaveValue('');
});

it('preserves saved credentials when the secret input is blank and fills legacy context defaults', async () => {
  const api = setup();
  api.loadAgentSettings.mockResolvedValue({ enabled: false, toolMode: 'structured', providerId: 'openai-compatible', search: { enabled: false, baseUrl: 'https://api.tavily.com' } });
  render(<ConversationSettings locale="en" />);
  await ready();
  fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
  expect(await screen.findByText('Saved')).toBeInTheDocument();
  expect(api.storeCredential).not.toHaveBeenCalled();
  expect(api.saveAgentSettings).toHaveBeenCalledWith({ enabled: true, toolMode: 'structured', providerId: 'openai-compatible', contextMode: 'auto', context: { maxInputTokens: 16000, modelContextTokens: 20096, reservedOutputTokens: 4096 }, search: { enabled: false, baseUrl: 'https://api.tavily.com' } });
});

it('saves optional duration and pricing ceilings in seconds and USD millionths', async () => {
  const api = setup();
  render(<ConversationSettings locale="en" />);
  await ready();
  fireEvent.click(screen.getByText('Per-request limits'));
  fireEvent.change(screen.getByLabelText('Time limit (seconds)'), { target: { value: '180' } });
  fireEvent.change(screen.getByLabelText('Cost cap (USD)'), { target: { value: '1.25' } });
  fireEvent.change(screen.getByLabelText('Per reasoning call ceiling (USD)'), { target: { value: '0' } });
  fireEvent.change(screen.getByLabelText('Per image task ceiling (USD)'), { target: { value: '0.375' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
  await waitFor(() => expect(api.saveAgentSettings).toHaveBeenCalledWith(expect.objectContaining({
    executionLimits: { maxDurationSeconds: 180, maxCostMicros: 1_250_000, ratesMicros: { reasoningCalls: 0, imageCalls: 375_000 } },
  })));
});

it('blocks writes after a failed load and lets the user retry loading', async () => {
  const api = setup();
  api.loadAgentSettings.mockRejectedValueOnce(new Error('private diagnostic'));
  render(<ConversationSettings locale="en" />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not load conversation settings. Try again.');
  expect(screen.getByRole('button', { name: 'Save settings' })).toBeDisabled();
  expect(screen.queryByText('private diagnostic')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await ready();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(api.saveAgentSettings).not.toHaveBeenCalled();
});

it('does not replace unavailable settings with defaults', async () => {
  const api = setup();
  api.loadAgentSettings.mockResolvedValueOnce(null);
  render(<ConversationSettings locale="en" />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not load conversation settings. Try again.');
  expect(screen.getByRole('button', { name: 'Save settings' })).toBeDisabled();
});

it('shows the saved conversation configuration on the Connections page', async () => {
  setup();
  render(<LibraryPages view="connections" locale="en" theme="system" notify={vi.fn()} navigate={vi.fn()} onThemeChange={vi.fn()} onLocaleChange={vi.fn()} libraryId="library" />);
  expect(screen.getByRole('region', { name: 'Conversation and search' })).toBeInTheDocument();
  await ready();
  expect(screen.getByRole('combobox', { name: 'Model tool protocol' })).toHaveValue('native');
});

it('keeps edits available after a save failure and retries without rewriting a stored secret', async () => {
  const api = setup();
  api.saveAgentSettings.mockResolvedValueOnce(false);
  render(<ConversationSettings locale="en" />);
  await ready();
  fireEvent.change(screen.getByLabelText('Tavily API key'), { target: { value: 'new-secret' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not save conversation settings. Try again.');
  expect(screen.getByLabelText('Tavily API key')).toHaveValue('');
  expect(screen.getByRole('combobox', { name: 'Model tool protocol' })).toHaveValue('native');
  fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
  expect(await screen.findByText('Saved')).toBeInTheDocument();
  expect(api.storeCredential).toHaveBeenCalledTimes(1);
});

it('does not save configuration when credential storage fails', async () => {
  const api = setup();
  api.storeCredential.mockRejectedValueOnce(new Error('secret-value'));
  render(<ConversationSettings locale="en" />);
  await ready();
  fireEvent.change(screen.getByLabelText('Tavily API key'), { target: { value: 'secret-value' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not save conversation settings. Try again.');
  expect(screen.getByRole('alert')).not.toHaveTextContent('secret-value');
  expect(api.saveAgentSettings).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Save settings' })).toBeEnabled();
});

it('discards a stale load when Connections changes library scope', async () => {
  const api = setup();
  let resolveLoad!: (value: AgentSettings) => void;
  api.loadAgentSettings.mockImplementationOnce(() => new Promise((resolve) => { resolveLoad = resolve; }));
  const view = render(<ConversationSettings locale="en" libraryId="first" />);
  view.rerender(<ConversationSettings locale="en" libraryId="second" />);
  await ready();
  await act(async () => { resolveLoad({ ...settings, toolMode: 'structured' }); });
  expect(screen.getByRole('combobox', { name: 'Model tool protocol' })).toHaveValue('native');
});

it.each(['scope', 'unmount'] as const)('stops a pending credential save from starting settings writes after %s', async (change) => {
  const api = setup();
  let resolveCredential!: (value: boolean) => void;
  api.storeCredential.mockImplementationOnce(() => new Promise((resolve) => { resolveCredential = resolve; }));
  const view = render(<ConversationSettings locale="en" libraryId="first" />);
  await ready();
  fireEvent.change(screen.getByLabelText('Tavily API key'), { target: { value: 'secret-value' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
  if (change === 'scope') view.rerender(<ConversationSettings locale="en" libraryId="second" />);
  else view.unmount();
  await act(async () => { resolveCredential(true); });
  expect(api.saveAgentSettings).not.toHaveBeenCalled();
  if (change === 'scope') {
    await ready();
    expect(screen.getByLabelText('Tavily API key')).toHaveValue('');
    expect(screen.queryByText('Saved')).not.toBeInTheDocument();
  }
});

it('makes conversation configuration reachable in the connection drawer opened from a project', async () => {
  setup();
  render(<LibraryPages view="connections" locale="en" theme="system" notify={vi.fn()} navigate={vi.fn()} onThemeChange={vi.fn()} onLocaleChange={vi.fn()} libraryId="library" connectionsDialogOpen onConnectionsDialogClose={vi.fn()} />);
  const dialog = await screen.findByRole('dialog', { name: 'Connection configuration' });
  await waitFor(() => expect(dialog.querySelector('[aria-label="Conversation and search"]')).not.toBeNull());
});
