import { describe, expect, it } from 'vitest';
import { resolveConversationMediaDefaults, setConversationMediaPreference } from '@/common/config/mediaConversationPreferences';

const globalImage = { providerId: 'global', modelId: 'image' };
const localImage = { providerId: 'chat-a', modelId: 'image' };
const globalVideo = { providerId: 'global', modelId: 'video' };

describe('conversation media preferences', () => {
  it('inherits app defaults except for explicitly selected modalities', () => {
    const global = { image: globalImage, video: globalVideo };
    expect(resolveConversationMediaDefaults(global, { image: localImage })).toEqual({ image: localImage, video: globalVideo });
    expect(resolveConversationMediaDefaults(global, undefined)).toEqual(global);
    expect(global.image).toEqual(globalImage);
  });
  it('removes only one override and returns to the current global default', () => {
    const overrides = { image: localImage, video: globalVideo };
    const next = setConversationMediaPreference(overrides, 'image');
    expect(next).toEqual({ video: globalVideo });
    expect(resolveConversationMediaDefaults({ image: globalImage }, next).image).toEqual(globalImage);
    expect(overrides.image).toEqual(localImage);
  });
  it('keeps separate conversations isolated without copying inherited settings', () => {
    const a = setConversationMediaPreference(undefined, 'image', localImage);
    const b = setConversationMediaPreference(undefined, 'video', globalVideo);
    expect(a).toEqual({ image: localImage });
    expect(b).toEqual({ video: globalVideo });
    expect(resolveConversationMediaDefaults({ image: globalImage }, b).image).toEqual(globalImage);
  });
  it('rejects malformed or credential-bearing references', () => {
    expect(() => resolveConversationMediaDefaults({}, { image: { ...localImage, token: 'secret' } })).toThrow();
    expect(() => resolveConversationMediaDefaults({}, { image: { providerId: 'a' } })).toThrow();
  });
});
