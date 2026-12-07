import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const mocks = vi.hoisted(() => ({ read: vi.fn(), write: vi.fn(), catalog: vi.fn(), getConversation: vi.fn(), updateConversation: vi.fn() }));
vi.mock('@/common/adapter/ipcBridge', () => ({
  conversation: { get: { invoke: mocks.getConversation }, update: { invoke: mocks.updateConversation } },
  systemSettings: {
    getClientConfig: { invoke: mocks.read },
    setClientConfig: { invoke: mocks.write },
  },
}));
vi.mock('@/common/adapter/httpBridge', () => ({ getBaseUrl: () => '' }));
vi.mock('@/renderer/hooks/agent/useModelProviderList', () => ({ useProvidersQuery: mocks.catalog }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (_key: string, options: { defaultValue: string }) => options.defaultValue }),
}));
import { configService } from '@/common/config/configService';
import MediaModelDefaults from '@/renderer/pages/settings/components/media/MediaModelDefaults';
import { parseMediaDefaults } from '@/renderer/pages/settings/components/media/mediaDefaultsContract';

describe('media model defaults', () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
    configService.reset();
    Object.defineProperty(window, 'electronAPI', { configurable: true, value: {} });
    mocks.read.mockResolvedValue({});
    mocks.write.mockResolvedValue(undefined);
    mocks.catalog.mockReturnValue({
      data: [
        { id: 'a', name: 'A', platform: 'openai', models: ['shared', 'tts-1', 'whisper-1'] },
        { id: 'b', name: 'B', platform: 'openai', models: ['shared', 'tts-1', 'whisper-1'] },
        { id: 'x', name: 'xAI', platform: 'xai', models: ['grok-imagine-video-1.5', 'grok-2'] },
        { id: 'e', name: 'ElevenLabs', platform: 'elevenlabs', models: ['music_v2_5', 'eleven_multilingual_v2', 'scribe_v2'] },
        { id: 'd', name: 'Deepgram', platform: 'deepgram', models: ['nova-3'] },
      ],
      mutate: vi.fn().mockResolvedValue(undefined),
    });
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
  });

  it('persists independent modalities, reloads them and clears only the selected modality', async () => {
    let saved: unknown;
    mocks.write.mockImplementation(async ({ key, value }: { key: string; value: unknown }) => {
      expect(key).toBe('ai.mediaModelDefaults');
      saved = value;
      mocks.read.mockResolvedValue({ 'ai.mediaModelDefaults': value });
    });
    const view = render(<MediaModelDefaults />);
    const image = screen.getByLabelText('Image');
    await waitFor(() => expect(image).not.toBeDisabled());
    fireEvent.change(image, { target: { value: '["a","shared"]' } });
    await screen.findByText('Model defaults saved.');
    fireEvent.change(screen.getByLabelText('Text to speech (TTS)'), { target: { value: '["b","tts-1"]' } });
    await waitFor(() =>
      expect(saved).toEqual({
        image: { providerId: 'a', modelId: 'shared' },
        tts: { providerId: 'b', modelId: 'tts-1' },
      })
    );
    view.unmount();
    configService.reset();
    render(<MediaModelDefaults />);
    await waitFor(() => expect(screen.getByLabelText('Image')).toHaveValue('["a","shared"]'));
    expect(screen.getAllByRole('combobox')).toHaveLength(5);
    fireEvent.change(screen.getByLabelText('Image'), { target: { value: '' } });
    await waitFor(() => expect(saved).toEqual({ tts: { providerId: 'b', modelId: 'tts-1' } }));
  });

  it('filters each modality to provider/model pairs with a real broker transport', async () => {
    render(<MediaModelDefaults />);
    await waitFor(() => expect(screen.getByLabelText('Video')).not.toBeDisabled());
    const labels = (label: string) =>
      Array.from((screen.getByLabelText(label) as HTMLSelectElement).options)
        .map((option) => option.textContent)
        .filter((value): value is string => Boolean(value))
        .slice(1);

    expect(labels('Video')).toEqual(['xAI / grok-imagine-video-1.5']);
    expect(labels('Audio generation')).toEqual(['ElevenLabs / music_v2_5']);
    expect(labels('Text to speech (TTS)')).toEqual(['A / tts-1', 'B / tts-1']);
    expect(labels('Speech to text (STT)')).toEqual([
      'A / whisper-1',
      'B / whisper-1',
      'ElevenLabs / scribe_v2',
      'Deepgram / nova-3',
    ]);
  });

  it('retains acknowledged UI and cache after both native and fallback persistence fail', async () => {
    const previous = { stt: { providerId: 'a', modelId: 'whisper-1' } };
    mocks.read.mockResolvedValue({ 'ai.mediaModelDefaults': previous });
    mocks.write.mockRejectedValue(new Error('save failed'));
    render(<MediaModelDefaults />);
    await waitFor(() => expect(screen.getByLabelText('Speech to text (STT)')).not.toBeDisabled());
    fireEvent.change(screen.getByLabelText('Speech to text (STT)'), { target: { value: '["b","whisper-1"]' } });
    await screen.findByRole('alert');
    expect(screen.getByLabelText('Speech to text (STT)')).toHaveValue('["a","whisper-1"]');
    expect(configService.get('ai.mediaModelDefaults')).toEqual(previous);
  });

    it('does not report success when a write is acknowledged but readback differs', async () => {
    const previous = { image: { providerId: 'a', modelId: 'shared' } };
    mocks.read.mockResolvedValue({ 'ai.mediaModelDefaults': previous });
    render(<MediaModelDefaults />);
    await waitFor(() => expect(screen.getByLabelText('Image')).toHaveValue('["a","shared"]'));
    fireEvent.change(screen.getByLabelText('Image'), { target: { value: '["b","shared"]' } });
    await screen.findByRole('alert');
    expect(screen.queryByText('Model defaults saved.')).toBeNull();
    expect(screen.getByLabelText('Image')).toHaveValue('["a","shared"]');
    expect(configService.get('ai.mediaModelDefaults')).toEqual(previous);
    expect(screen.getByText(/fresh permission/)).toBeTruthy();
  });

  it('keeps missing saved references visible without inventing catalog options', async () => {
    mocks.read.mockResolvedValue({ 'ai.mediaModelDefaults': { video: { providerId: 'gone', modelId: 'old' } } });
    render(<MediaModelDefaults />);
    await screen.findByText('Saved model unavailable — choose another or clear');
    expect(screen.getByLabelText('Video')).toHaveValue('["gone","old"]');
    expect(mocks.write).not.toHaveBeenCalled();
  });

    it('saves chat A independently, keeps chat B inherited and promotes only on explicit click', async () => {
    const defaults = { image: { providerId: 'a', modelId: 'shared' } };
    const extras = new Map<string, Record<string, unknown>>([['chat-a', {}], ['chat-b', {}]]);
    mocks.read.mockResolvedValue({ 'ai.mediaModelDefaults': defaults });
    mocks.getConversation.mockImplementation(async ({ id }: { id: string }) => ({ id, extra: extras.get(id) }));
    mocks.updateConversation.mockImplementation(async ({ id, updates }: { id: string; updates: { extra: Record<string, unknown> } }) => {
      extras.set(id, { ...extras.get(id), ...updates.extra });
      return true;
    });
    mocks.write.mockImplementation(async ({ value }: { value: unknown }) => {
      mocks.read.mockResolvedValue({ 'ai.mediaModelDefaults': value });
    });
    const first = render(<MediaModelDefaults compact conversationId='chat-a' />);
    const image = screen.getByLabelText('Image');
    await waitFor(() => expect(image).not.toBeDisabled());
    expect(image).toHaveValue('');
    expect(screen.getByRole('option', { name: 'Use app default · A / shared' })).toBeTruthy();
    fireEvent.change(image, { target: { value: '["b","shared"]' } });
    await screen.findByText('Model defaults saved.');
    expect(extras.get('chat-a')).toEqual({ media_model_overrides: { image: { providerId: 'b', modelId: 'shared' } } });
    expect(extras.get('chat-b')).toEqual({});
    expect(mocks.write).not.toHaveBeenCalled();
    first.unmount();
    const second = render(<MediaModelDefaults compact conversationId='chat-b' />);
    await waitFor(() => expect(screen.getByLabelText('Image')).not.toBeDisabled());
    expect(screen.getByLabelText('Image')).toHaveValue('');
    second.unmount();
    render(<MediaModelDefaults compact conversationId='chat-a' />);
    await waitFor(() => expect(screen.getByLabelText('Image')).toHaveValue('["b","shared"]'));
    fireEvent.click(screen.getByRole('button', { name: 'Set as app default' }));
    await waitFor(() => expect(mocks.write).toHaveBeenCalledWith(expect.objectContaining({ key: 'ai.mediaModelDefaults', value: { image: { providerId: 'b', modelId: 'shared' } } })));
    await waitFor(() => expect(screen.getByRole('option', { name: 'Use app default · B / shared' })).toBeTruthy());
    fireEvent.change(screen.getByLabelText('Image'), { target: { value: '' } });
    await waitFor(() => expect(extras.get('chat-a')).toEqual({ media_model_overrides: {} }));
    expect(extras.get('chat-b')).toEqual({});
  });

  it('fails closed for malformed or credential-bearing persisted references', async () => {
    for (const value of [
      null,
      [],
      { image: { providerId: '', modelId: 'm' } },
      { tts: { providerId: 'a', modelId: 42 } },
      { stt: { providerId: 'a', modelId: 'm', api_key: 'secret' } },
      { unknown: {} },
    ]) {
      expect(() => parseMediaDefaults(value)).toThrow();
    }
    mocks.read.mockResolvedValue({ 'ai.mediaModelDefaults': { image: { providerId: 'a' } } });
    render(<MediaModelDefaults />);
    await screen.findByRole('alert');
    expect(screen.getByLabelText('Image')).toBeDisabled();
    expect(mocks.write).not.toHaveBeenCalled();
  });
});
