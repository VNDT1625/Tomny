import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NativeConversationRepository } from '@process/services/database/nativeConversation/repository';
import {
  NativeConversationService,
  type NativeConversationRuntime,
} from '@process/services/database/nativeConversation/service';
import { ProcessConfig } from '@process/utils/initStorage';
import { delegateExternalImage } from '@process/services/agentChat/externalImageDelegation';

vi.mock('@process/services/agentChat/externalImageDelegation', async (original) => ({
  ...(await original<typeof import('@process/services/agentChat/externalImageDelegation')>()),
  delegateExternalImage: vi.fn(),
}));

const folders: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  vi.mocked(delegateExternalImage).mockReset();
  await Promise.all(folders.splice(0).map((folder) => rm(folder, { recursive: true, force: true })));
});

const create = async () => {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'tomni-external-image-journey-'));
  folders.push(folder);
  const starts: Parameters<NativeConversationRuntime['start']>[] = [];
  const runtime = {
    start: (...args: Parameters<NativeConversationRuntime['start']>) => {
      starts.push(args);
      return { requestId: args[0], sessionId: args[6] };
    },
    cancel: async () => true,
    getSession: async () => undefined,
    updateSessionConfig: async () => undefined,
    listModels: async () => [],
    resolvePermission: async () => true,
    resolveOrchestrationProposal: async () => true,
    inspectContext: async () => ({ system: '', tools: [], messages: [] }),
  } as NativeConversationRuntime;
  const repository = new NativeConversationRepository(path.join(folder, 'chats.json'));
  const service = new NativeConversationService(repository, runtime, {
    response: () => {},
    turnCompleted: () => {},
    listChanged: () => {},
  });
  await service.initialize();
  const conversation = await service.create({
    type: 'tomnyagentic',
    name: 'Image handoff',
    extra: { workspace: folder, tomny_core_target_id: 'tomny' },
  });
  return { folder, starts, service, conversation };
};

describe('Tomni CLI external image handoff', () => {
  it('sends a Main-verified external CLI result to Tomni while keeping the user text', async () => {
    const h = await create();
    const image = path.join(h.folder, 'render.png');
    vi.spyOn(ProcessConfig, 'get').mockImplementation(async key => key === 'tools.externalImageAgent' ? ({
      provider: 'external-cli',
      agentId: 'opencode',
      autoReturn: true,
      fallback: true,
        } as never) : undefined as never);

    vi.mocked(delegateExternalImage).mockResolvedValue({ imagePath: image, agentId: 'opencode', usedFallback: false });
    await h.service.send({ conversation_id: h.conversation.id, input: '/image a mountain' });
    expect(delegateExternalImage).toHaveBeenCalledWith(
      '/image a mountain',
      h.folder,
      expect.any(String),
      expect.any(AbortSignal),
      expect.objectContaining({ agentId: 'opencode' })
    );
    expect(h.starts).toHaveLength(1);
    expect(h.starts[0][2]).toContain('[Verified external CLI image handoff]');
    expect(h.starts[0][2]).toContain(JSON.stringify(image));
    expect(h.starts[0][2]).toContain('/image a mountain');
  });

    it('reads the current media model preference into the actual runtime start', async () => {
    const h = await create();
    vi.spyOn(ProcessConfig, 'get').mockImplementation(async key =>
      (key === 'ai.mediaModelDefaults' ? { image: { providerId: 'fixture-provider', modelId: 'fixture-image' } } : undefined) as never);
    await h.service.send({ conversation_id: h.conversation.id, input: '/image a tree' });
    expect(h.starts).toHaveLength(1);
    expect(h.starts[0][2]).toContain('"modelId":"fixture-image"');
        expect(h.starts[0][2]).toContain('does not grant tool or network access');
    expect(h.starts[0][8]?.directImage).toEqual({providerId:'fixture-provider',modelId:'fixture-image',prompt:'a tree'});
    expect(delegateExternalImage).not.toHaveBeenCalled();
  });

    it('routes a persisted chat override into the native runtime without altering another chat or the app default', async () => {
    const h = await create();
    const second = await h.service.create({ type: 'tomnyagentic', name: 'Second chat', extra: { workspace: h.folder, tomny_core_target_id: 'tomny' } });
    const global = { image: { providerId: 'global', modelId: 'global-image' } };
    vi.spyOn(ProcessConfig, 'get').mockImplementation(async key => (key === 'ai.mediaModelDefaults' ? global : undefined) as never);
    const overrides = { image: { providerId: 'chat-a', modelId: 'chat-image' } };
    const saved = await h.service.update(h.conversation.id, { extra: { media_model_overrides: overrides } } as never, true);
    expect(saved).toBe(true);
    await h.service.send({ conversation_id: h.conversation.id, input: '/image tree' });
    await h.service.send({ conversation_id: second.id, input: '/image lake' });
    expect(h.starts[0][8]?.directImage).toEqual({ ...overrides.image, prompt: 'tree' });
    expect(h.starts[1][8]?.directImage).toEqual({ ...global.image, prompt: 'lake' });
    expect(delegateExternalImage).not.toHaveBeenCalled();
  });

  it('does not delegate an ordinary Tomni chat turn even when enabled', async () => {
    const h = await create();
    vi.spyOn(ProcessConfig, 'get').mockImplementation(async key => key === 'tools.externalImageAgent' ? ({
      provider: 'external-cli',
      agentId: 'auto',
      autoReturn: true,
      fallback: true,
        } as never) : undefined as never);

    await h.service.send({ conversation_id: h.conversation.id, input: 'Describe the project' });
    expect(delegateExternalImage).not.toHaveBeenCalled();
    expect(h.starts[0][2]).toBe('Describe the project');
  });

  it('fails closed to a truthful Tomni prompt if no delegate can produce an image', async () => {
    const h = await create();
    vi.spyOn(ProcessConfig, 'get').mockImplementation(async key => key === 'tools.externalImageAgent' ? ({
      provider: 'external-cli',
      agentId: 'auto',
      autoReturn: true,
      fallback: true,
        } as never) : undefined as never);

    vi.mocked(delegateExternalImage).mockResolvedValue(undefined);
    await h.service.send({ conversation_id: h.conversation.id, input: '/image mountains' });
    expect(h.starts[0][2]).toContain('No supervised external CLI returned a valid local image');
    expect(h.starts[0][2]).not.toContain('[Verified external CLI image handoff]');
  });
});
