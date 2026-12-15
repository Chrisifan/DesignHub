import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ProviderModelManager } from './ProviderModelManager';
import type { ProviderConfig } from './config';

const legacy: ProviderConfig = {
  conversation: { baseUrl: 'https://relay.example/v1', models: { conversation: 'chat-old', 'vision-analysis': 'vision-old' } },
  image: { baseUrl: 'https://images.example/v1', imageTransport: 'responses', models: { 'image-generation': 'image-old' } },
};
const connections = [
  { id: 'openai-compatible', label: 'OpenAI compatible', status: 'connected' as const, capabilities: ['conversation' as const] },
  { id: 'openai', label: 'OpenAI', status: 'not-configured' as const, capabilities: ['conversation' as const] },
  { id: 'anthropic', label: 'Anthropic', status: 'not-configured' as const, capabilities: ['conversation' as const] },
  { id: 'gemini', label: 'Google Gemini', status: 'not-configured' as const, capabilities: ['conversation' as const] },
];
const props = () => ({ locale: 'en' as const, connections, configs: { 'openai-compatible': legacy }, defaultProviderId: 'openai-compatible', onCheckCredential: vi.fn(async (account: string) => account === 'openai-compatible:conversation'), onStoreCredential: vi.fn(async () => true), onDeleteCredential: vi.fn(async () => true), onSaveProviderConfig: vi.fn(async () => true) });

const openAddEditor = async () => {
  const button = await screen.findByRole('button', { name: 'Add model configuration' });
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
};

it('does not invent a planning model from a saved credential when only an image model is configured', async () => {
  const config: ProviderConfig = { ...legacy, conversation: { baseUrl: '', models: {} } };
  render(<ProviderModelManager {...props()} configs={{ 'openai-compatible': config }} onCheckCredential={async (account) => account.startsWith('openai-compatible:')} />);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Add model configuration' })).toBeEnabled());
  const list = screen.getByLabelText('Configured providers');
  expect(within(list).getAllByRole('region')).toHaveLength(1);
  expect(within(list).getByRole('region', { name: 'OpenAI compatible · Image generation & editing' })).toHaveTextContent('image-old');
  expect(within(list).queryByRole('region', { name: /Planning/ })).not.toBeInTheDocument();
});

it.each([
  ['credentials alone', {}, true],
  ['endpoints and unassigned model catalogs', { 'openai-compatible': {
    conversation: { baseUrl: 'https://relay.example/v1', models: {}, availableModels: ['chat-unassigned'] },
    image: { baseUrl: 'https://images.example/v1', imageTransport: 'images' as const, models: {}, availableModels: ['image-unassigned'] },
  } }, false],
])('does not show model configurations for %s', async (_name, configs, hasKey) => {
  render(<ProviderModelManager {...props()} configs={configs} onCheckCredential={async () => hasKey} />);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Add model configuration' })).toBeEnabled());
  expect(within(screen.getByLabelText('Configured providers')).queryAllByRole('region')).toHaveLength(0);
});

it('keeps assigned models visible and editable when their credential is missing', async () => {
  render(<ProviderModelManager {...props()} onCheckCredential={async () => false} />);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Add model configuration' })).toBeEnabled());
  const row = screen.getByRole('region', { name: 'OpenAI compatible · Planning' });
  expect(within(row).getByText('chat-old')).toBeVisible();
  expect(within(row).getByRole('img', { name: 'Missing key' })).toBeVisible();
  fireEvent.click(within(row).getByRole('button', { name: 'Edit' }));
  expect(screen.getByRole('radio', { name: /chat-old/ })).toBeChecked();
});

it.each([
  ['no-search-call', 'completed native search'], ['no-sources', 'usable sources'],
  ['invalid-json', 'valid JSON'], ['unexpected-response', 'API protocol'],
] as const)('explains and saves the %s search diagnosis', async (reason, feedback) => {
  const p = props();
  const config: ProviderConfig = { conversation: { baseUrl: 'https://api.openai.com/v1', models: { conversation: 'test-model' } }, image: { baseUrl: '', imageTransport: 'images', models: {} } };
  render(<ProviderModelManager {...p} configs={{ openai: config }} defaultProviderId="openai" onCheckCredential={async (account) => account === 'openai:conversation'} onTestNativeSearch={async () => ({ status: 'unverified', sourceCount: 0, reason })} />);
  fireEvent.click(within(await screen.findByRole('region', { name: 'OpenAI · Planning' })).getByRole('button', { name: 'Edit' }));
  const probe = screen.getByRole('button', { name: 'Test web search' });
  await waitFor(() => expect(probe).toBeEnabled());
  fireEvent.click(probe);
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(feedback));
  expect(p.onSaveProviderConfig).toHaveBeenCalledWith('openai', expect.objectContaining({ nativeSearch: expect.objectContaining({ status: 'unverified', reason }) }));
});

it('shows the saved service name visibly alongside its model purpose and actual model ID', async () => {
  render(<ProviderModelManager {...props()} configs={{ 'openai-compatible': { ...legacy, displayName: 'My relay service' } }} />);
  const row = await screen.findByRole('region', { name: 'My relay service · Planning' });
  expect(within(row).getByText('My relay service')).toBeVisible();
  expect(within(row).getByText('Planning')).toBeVisible();
  expect(within(row).getByText('chat-old')).toBeVisible();
});

it('switches add methods with the keyboard and labels the active settings panel', async () => {
  render(<ProviderModelManager {...props()} />);
  await openAddEditor();
  const [catalog, custom] = within(screen.getByRole('tablist')).getAllByRole('tab');
  catalog!.focus();
  fireEvent.keyDown(catalog!, { key: 'ArrowRight' });
  expect(custom).toHaveFocus();
  expect(custom).toHaveAttribute('aria-selected', 'true');
  expect(catalog).toHaveAttribute('tabindex', '-1');
  expect(screen.getByRole('tabpanel')).toHaveAttribute('aria-labelledby', custom!.id);
  expect(screen.getByRole('tabpanel')).toHaveAttribute('id', custom!.getAttribute('aria-controls'));
  expect(screen.getByLabelText('API protocol')).toBeVisible();
  fireEvent.keyDown(custom!, { key: 'Home' });
  expect(catalog).toHaveFocus();
  expect(catalog).toHaveAttribute('aria-selected', 'true');
  expect(screen.getByRole('combobox', { name: 'Provider' })).toBeVisible();
  expect(screen.queryByLabelText('Display name')).not.toBeInTheDocument();
});

it('preserves separate connection drafts when switching methods or clicking the selected tab', async () => {
  const p = props();
  render(<ProviderModelManager {...p} configs={{}} />);
  await openAddEditor();
  const [catalog, custom] = within(screen.getByRole('tablist')).getAllByRole('tab');
  fireEvent.change(screen.getByLabelText('API key'), { target: { value: 'preset-draft-key' } });
  fireEvent.change(screen.getByRole('combobox', { name: 'Enter a model ID' }), { target: { value: 'preset-model' } });
  fireEvent.keyDown(screen.getByRole('combobox', { name: 'Enter a model ID' }), { key: 'Enter' });
  fireEvent.click(custom!);
  fireEvent.change(screen.getByLabelText('Display name'), { target: { value: 'Private endpoint' } });
  fireEvent.change(screen.getByLabelText('API address'), { target: { value: 'https://private.example/v1' } });
  fireEvent.change(screen.getByLabelText('API key'), { target: { value: 'custom-draft-key' } });
  fireEvent.change(screen.getByRole('combobox', { name: 'Enter a model ID' }), { target: { value: 'custom-model' } });
  fireEvent.keyDown(screen.getByRole('combobox', { name: 'Enter a model ID' }), { key: 'Enter' });
  fireEvent.click(custom!);
  expect(screen.getByLabelText('API address')).toHaveValue('https://private.example/v1');
  fireEvent.click(catalog!);
  expect(screen.getByLabelText('API key')).toHaveValue('preset-draft-key');
  expect(screen.getByRole('radio', { name: /preset-model/ })).toBeChecked();
  expect(screen.queryByRole('radio', { name: /custom-model/ })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('combobox', { name: 'Provider' }));
  fireEvent.click(screen.getByRole('option', { name: 'OpenAI' }));
  expect(screen.getByLabelText('API key')).toHaveValue('preset-draft-key');
  expect(screen.getByRole('radio', { name: /preset-model/ })).toBeChecked();
  fireEvent.click(custom!);
  expect(screen.getByLabelText('Display name')).toHaveValue('Private endpoint');
  expect(screen.getByLabelText('API key')).toHaveValue('custom-draft-key');
  expect(screen.getByRole('radio', { name: /custom-model/ })).toBeChecked();
  expect(p.onStoreCredential).not.toHaveBeenCalled();
  expect(p.onSaveProviderConfig).not.toHaveBeenCalled();
});

it('keeps the configured provider list above the editor and leaves the saved key blank', async () => {
  render(<ProviderModelManager {...props()} />);
  const row = await screen.findByRole('region', { name: 'OpenAI compatible · Planning' });
  expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
  expect(screen.queryByRole('region', { name: 'Anthropic' })).not.toBeInTheDocument();
  fireEvent.click(within(row).getByRole('button', { name: 'Edit' }));
  expect(row).toBeInTheDocument();
  expect(screen.getByLabelText('API key')).toHaveValue('');
  expect(screen.getByRole('button', { name: 'Add model configuration' })).toBeDisabled();
  expect(screen.getByRole('radio', { name: /chat-old/ })).toBeChecked();
});

it('fetches unsaved connection drafts without saving, filters models, and prevents duplicates', async () => {
  const p = props();
  const discover = vi.fn(async () => ['model-alpha', 'model-beta']);
  render(<ProviderModelManager {...p} onDiscoverModels={discover} />);
  await openAddEditor();
  fireEvent.change(screen.getByLabelText('API key'), { target: { value: 'draft-key' } });
  fireEvent.click(screen.getByRole('button', { name: 'Fetch available models' }));
  await screen.findByRole('option', { name: 'model-alpha' });
  expect(p.onStoreCredential).not.toHaveBeenCalled();
  expect(p.onSaveProviderConfig).not.toHaveBeenCalled();
  expect(discover).toHaveBeenCalledWith('openai', { baseUrl: 'https://api.openai.com/v1', apiKey: 'draft-key' });
  fireEvent.change(screen.getByRole('combobox', { name: 'Enter a model ID' }), { target: { value: 'alpha' } });
  expect(screen.queryByRole('option', { name: 'model-beta' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('option', { name: 'model-alpha' }));
  expect(screen.getByRole('radio', { name: /model-alpha/ })).toBeChecked();
  fireEvent.change(screen.getByRole('combobox', { name: 'Enter a model ID' }), { target: { value: 'model-alpha' } });
  expect(screen.getByRole('button', { name: 'Add model' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(p.onStoreCredential).not.toHaveBeenCalled();
});

it('preserves image configuration and legacy vision assignments when saving edited models', async () => {
  const p = props();
  render(<ProviderModelManager {...p} />);
  fireEvent.click(within(await screen.findByRole('region', { name: 'OpenAI compatible · Planning' })).getByRole('button', { name: 'Edit' }));
  const input = screen.getByRole('combobox', { name: 'Enter a model ID' });
  fireEvent.change(input, { target: { value: 'chat-new' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  fireEvent.click(screen.getByRole('radio', { name: /chat-new/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(p.onSaveProviderConfig).toHaveBeenCalledWith('openai-compatible', expect.objectContaining({
    conversation: expect.objectContaining({ models: { conversation: 'chat-new', 'vision-analysis': 'vision-old' }, availableModels: expect.arrayContaining(['chat-old', 'chat-new']) }), image: legacy.image,
  })));
  expect(p.onStoreCredential).not.toHaveBeenCalled();
  await waitFor(() => expect(screen.queryByRole('region', { name: 'Edit model configuration' })).not.toBeInTheDocument());
});

it('ignores stale discovery results when the connection changes', async () => {
  let resolve!: (models: string[]) => void;
  render(<ProviderModelManager {...props()} onDiscoverModels={() => new Promise<string[]>((done) => { resolve = done; })} />);
  await openAddEditor();
  fireEvent.change(screen.getByLabelText('API key'), { target: { value: 'key-a' } });
  fireEvent.click(screen.getByRole('button', { name: 'Fetch available models' }));
  fireEvent.change(screen.getByLabelText('API key'), { target: { value: 'key-b' } });
  await act(async () => resolve(['stale-model']));
  expect(screen.queryByRole('option', { name: 'stale-model' })).not.toBeInTheDocument();
});


it('uses the selected provider credential scope and prevents replacing an existing protocol from Add', async () => {
  render(<ProviderModelManager {...props()} />);
  await openAddEditor();
  expect(screen.getByLabelText('API key')).toHaveAttribute('placeholder', 'Enter your API key');
  fireEvent.click(screen.getByRole('tab', { name: 'Custom API' }));
  expect(screen.getByLabelText('API key')).toHaveAttribute('placeholder', 'Leave blank to keep the saved key');
  expect(screen.getByRole('alert')).toHaveTextContent('already configured');
  expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
});

it('does not replace the saved credential when the configuration write fails', async () => {
  const p = props();
  p.onSaveProviderConfig.mockResolvedValue(false);
  render(<ProviderModelManager {...p} />);
  fireEvent.click(within(await screen.findByRole('region', { name: 'OpenAI compatible · Planning' })).getByRole('button', { name: 'Edit' }));
  fireEvent.change(screen.getByLabelText('API key'), { target: { value: 'replacement' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await screen.findByRole('alert');
  expect(p.onStoreCredential).not.toHaveBeenCalled();
  expect(screen.getByLabelText('API key')).toHaveValue('replacement');
});

it('restores previous settings if secure credential storage rejects the new key', async () => {
  const p = props();
  p.onStoreCredential.mockRejectedValue(new Error('LOCKED'));
  render(<ProviderModelManager {...p} />);
  fireEvent.click(within(await screen.findByRole('region', { name: 'OpenAI compatible · Planning' })).getByRole('button', { name: 'Edit' }));
  fireEvent.change(screen.getByLabelText('API address'), { target: { value: 'https://new.example/v1' } });
  fireEvent.change(screen.getByLabelText('API key'), { target: { value: 'replacement' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await screen.findByRole('alert');
  expect(p.onSaveProviderConfig).toHaveBeenLastCalledWith('openai-compatible', legacy);
  expect(screen.getByLabelText('API key')).toHaveValue('replacement');
});

it('selects the first saved provider as default when there is no configured default', async () => {
  const p = props();
  const setDefault = vi.fn(async () => true);
  render(<ProviderModelManager {...p} configs={{}} onCheckCredential={async () => false} onSetDefaultProvider={setDefault} />);
  await openAddEditor();
  fireEvent.change(screen.getByLabelText('API key'), { target: { value: 'test-key' } });
  const input = screen.getByRole('combobox', { name: 'Enter a model ID' });
  fireEvent.change(input, { target: { value: 'new-model' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(setDefault).toHaveBeenCalledWith('openai'));
});


it('shows image and vision assignments together and uses only the image credential for an image edit', async () => {
  const p = props();
  render(<ProviderModelManager {...p} onCheckCredential={async () => true} />);
  const images = await screen.findByRole('region', { name: 'OpenAI compatible · Image generation & editing' });
  expect(within(images).getByText('image-old')).toBeInTheDocument();
  expect(within(await screen.findByRole('region', { name: 'OpenAI compatible · Vision analysis' })).getByText('Vision analysis')).toBeInTheDocument();
  fireEvent.click(within(images).getByRole('button', { name: 'Edit' }));
  expect(screen.getByLabelText('API address')).toHaveValue(legacy.image.baseUrl);
  fireEvent.change(screen.getByLabelText('API key'), { target: { value: 'image-replacement' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(p.onStoreCredential).toHaveBeenCalledWith('openai-compatible:image', 'image-replacement'));
  expect(p.onSaveProviderConfig).toHaveBeenCalledWith('openai-compatible', expect.objectContaining({ conversation: legacy.conversation, image: expect.objectContaining({ models: legacy.image.models }) }));
});

it('creates an image model for both generation and editing without overwriting the chat model', async () => {
  const p = props();
  const config = { ...legacy, image: { baseUrl: '', imageTransport: 'images' as const, models: {} } };
  render(<ProviderModelManager {...p} configs={{ 'openai-compatible': config }} />);
  await openAddEditor();
  fireEvent.change(screen.getByRole('combobox', { name: 'Model purpose' }), { target: { value: 'image-generation' } });
  expect(screen.getByLabelText('API key')).toHaveAttribute('placeholder', 'Enter your API key');
  fireEvent.change(screen.getByLabelText('API address'), { target: { value: 'https://image-new.example/v1' } });
  fireEvent.change(screen.getByLabelText('API key'), { target: { value: 'image-key' } });
  const input = screen.getByRole('combobox', { name: 'Enter a model ID' });
  fireEvent.change(input, { target: { value: 'image-editor' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(screen.getByRole('checkbox', { name: 'Use image-editor for image editing' })).toBeChecked();
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(p.onSaveProviderConfig).toHaveBeenCalledWith('openai-compatible', expect.objectContaining({ conversation: legacy.conversation, image: expect.objectContaining({ models: { 'image-generation': 'image-editor', 'image-editing': 'image-editor' } }) })));
  expect(p.onStoreCredential).toHaveBeenCalledWith('openai-compatible:image', 'image-key');
});


it('shows the saved vision-only purpose when reopening a model configuration', async () => {
  const p = props();
  const config = { ...legacy, conversation: { baseUrl: legacy.conversation.baseUrl, models: { 'vision-analysis': 'vision-old' } } };
  render(<ProviderModelManager {...p} configs={{ 'openai-compatible': config }} />);
  fireEvent.click(within(await screen.findByRole('region', { name: 'OpenAI compatible · Vision analysis' })).getByRole('button', { name: 'Edit' }));
  expect(screen.queryByRole('combobox', { name: 'Model purpose' })).not.toBeInTheDocument();
  expect(screen.getByRole('radio', { name: /vision-old/ })).toBeChecked();
});

it('places an existing editor immediately after the edited card', async () => {
  render(<ProviderModelManager {...props()} />);
  const planning = await screen.findByRole('region', { name: /OpenAI compatible.*Planning/ });
  fireEvent.click(within(planning).getByRole('button', { name: 'Edit' }));
  expect(planning.nextElementSibling).toBe(screen.getByRole('region', { name: 'Edit model configuration' }));
  expect(screen.getByRole('region', { name: /OpenAI compatible.*Vision/ })).toBeInTheDocument();
});
