import { MEDIA_MODALITIES, parseMediaDefaults, type MediaDefaults, type MediaModality, type MediaReference } from './mediaDefaultsContract';

/** Only model references are stored; this metadata is never an execution grant. */
export type ConversationMediaPreferences = MediaDefaults;

export function resolveConversationMediaDefaults(global: unknown, conversation: unknown): MediaDefaults {
  const defaults = parseMediaDefaults(global);
  const overrides = parseMediaDefaults(conversation);
  return { ...defaults, ...overrides };
}

export function setConversationMediaPreference(
  current: unknown, modality: MediaModality, reference?: MediaReference,
): ConversationMediaPreferences {
  if (!MEDIA_MODALITIES.includes(modality)) throw new Error('INVALID_MEDIA_MODALITY');
  const next = parseMediaDefaults(current);
  if (reference) next[modality] = reference;
  else delete next[modality];
  return parseMediaDefaults(next);
}
