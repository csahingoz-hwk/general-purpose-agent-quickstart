/**
 * "Can you use Claude?" / "Claude kullanabilir misin?" (A3.3).
 *
 * Finds a catalogue model the owner asks about by name when that model can't
 * run right now, so the chat can show a Connect card next to the assistant's
 * honest "no". Pure and bilingual.
 */
import type { ModelAvailabilityEntry } from "./availability";

const FAMILY_PATTERNS: ReadonlyArray<{ pattern: RegExp; ids: string[] }> = [
  {
    pattern: /(?<![\p{L}\p{N}])opus(?![\p{L}\p{N}])/iu,
    ids: ["claude-opus-5.5"],
  },
  {
    pattern: /(?<![\p{L}\p{N}])sonnet(?![\p{L}\p{N}])/iu,
    ids: ["claude-sonnet-5.5"],
  },
  {
    pattern: /(?<![\p{L}\p{N}])claude(?:'?\p{L}*)?(?![\p{L}\p{N}])/iu,
    ids: ["claude-opus-5.5", "claude-sonnet-5.5"],
  },
  {
    pattern: /(?<![\p{L}\p{N}])(?:gpt|chatgpt|codex|openai)(?:'?\p{L}*)?/iu,
    ids: ["gpt-6.2-sol", "gpt-6.1-terra"],
  },
];

const ASKING_PATTERN =
  /\?|(?<![\p{L}\p{N}])(?:can|could|do|does|are|is|use|using|switch|available|access|kullan\p{L}*|erişe?\p{L}*|geç\p{L}*|var\s+m[ıi]|mümkün)(?![\p{L}\p{N}])/iu;

export function detectAskedUnavailableModel(
  text: string,
  entries: readonly ModelAvailabilityEntry[]
): ModelAvailabilityEntry | null {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > 400 || !ASKING_PATTERN.test(trimmed)) {
    return null;
  }
  for (const family of FAMILY_PATTERNS) {
    if (!family.pattern.test(trimmed)) {
      continue;
    }
    for (const id of family.ids) {
      const entry = entries.find((e) => e.id === id);
      if (entry && !entry.available && entry.reason !== "fallback_only") {
        return entry;
      }
    }
    return null;
  }
  return null;
}
