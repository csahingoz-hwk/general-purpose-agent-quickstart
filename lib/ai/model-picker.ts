import type { UIMessage } from "ai";
import type { Effort, ModelSurface } from "@/lib/ai/catalog";
import type { ModelAvailabilityEntry } from "@/lib/ai/catalog/availability";
import {
  type ChatModel,
  DEFAULT_CHAT_MODEL,
  ESCALATED_RESEARCH_MODEL,
  FALLBACK_CHAT_MODEL,
  getModelDisplayName,
} from "@/lib/ai/models";
import { getCopy, type UiCopy, type UiLocale } from "@/lib/ui-copy";

export const AUTO_ROUTING_MODEL_ID = "auto" as const;

export type ModelPickerOption = {
  id: string;
  name: string;
  description: string;
  isAuto: boolean;
};

export type RoutedModelSummary = {
  modelId: string;
  modelName: string;
  shortName: string;
};

export function isVertexAutoRoutingPair(models: readonly ChatModel[]): boolean {
  return (
    models.some((model) => model.id === DEFAULT_CHAT_MODEL) &&
    models.some((model) => model.id === ESCALATED_RESEARCH_MODEL)
  );
}

export function isAutoRoutingSelection(
  selectedModelId: string,
  models: readonly ChatModel[]
): boolean {
  if (selectedModelId === AUTO_ROUTING_MODEL_ID) {
    return true;
  }
  return (
    isVertexAutoRoutingPair(models) && selectedModelId === DEFAULT_CHAT_MODEL
  );
}

export function getShortRoutedModelName(modelId: string): string {
  if (modelId === ESCALATED_RESEARCH_MODEL) {
    return "Neon";
  }
  if (modelId === DEFAULT_CHAT_MODEL) {
    return "Hydrogen";
  }
  if (modelId === FALLBACK_CHAT_MODEL) {
    return "Haiku";
  }
  return getModelDisplayName(modelId);
}

export function getLatestRoutedModelFromMessages(
  messages: readonly UIMessage[] | undefined
): RoutedModelSummary | null {
  if (!messages || messages.length === 0) {
    return null;
  }
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i];
    if (msg?.role !== "assistant" || !Array.isArray(msg.parts)) {
      continue;
    }
    for (let j = msg.parts.length - 1; j >= 0; j -= 1) {
      const part = msg.parts[j] as {
        type?: string;
        data?: { modelId?: string; modelName?: string };
      };
      if (part?.type === "data-model-used" && part.data?.modelId) {
        const modelId = part.data.modelId;
        const modelName = part.data.modelName || getModelDisplayName(modelId);
        return {
          modelId,
          modelName,
          shortName: getShortRoutedModelName(modelId),
        };
      }
    }
  }
  return null;
}

export function resolveModelPickerOptions(
  models: readonly ChatModel[],
  locale: UiLocale = "en"
): ModelPickerOption[] {
  const copy = getCopy(locale);
  if (!isVertexAutoRoutingPair(models)) {
    return models.map((model) => ({
      id: model.id,
      name: model.name,
      description: model.description,
      isAuto: false,
    }));
  }

  return models.map((model) => {
    if (model.id === DEFAULT_CHAT_MODEL) {
      return {
        id: model.id,
        name: copy.modelAutoName,
        description: copy.modelAutoDescription,
        isAuto: true,
      };
    }
    if (model.id === ESCALATED_RESEARCH_MODEL) {
      return {
        id: model.id,
        name: model.name,
        description: copy.modelNeonDescription,
        isAuto: false,
      };
    }
    return {
      id: model.id,
      name: model.name,
      description: model.description,
      isAuto: false,
    };
  });
}

export function resolveModelPickerTriggerState(opts: {
  selectedModelId: string;
  models: readonly ChatModel[];
  messages?: readonly UIMessage[];
  locale?: UiLocale;
}): {
  label: string;
  ariaLabel: string;
  isAuto: boolean;
  routed: RoutedModelSummary | null;
} | null {
  const locale = opts.locale ?? "en";
  const copy = getCopy(locale);
  const options = resolveModelPickerOptions(opts.models, locale);
  const effectiveId =
    opts.selectedModelId === AUTO_ROUTING_MODEL_ID
      ? DEFAULT_CHAT_MODEL
      : opts.selectedModelId;
  const selected = options.find((opt) => opt.id === effectiveId);
  if (!selected) {
    return null;
  }

  const routed = selected.isAuto
    ? getLatestRoutedModelFromMessages(opts.messages)
    : null;
  const label =
    selected.isAuto && routed
      ? `${copy.modelAutoName} · ${routed.shortName}`
      : selected.name;

  return {
    label,
    ariaLabel: `${copy.modelMenuLabel}: ${label}`,
    isAuto: selected.isAuto,
    routed,
  };
}

// ---------------------------------------------------------------------------
// Phase 3: grouped picker (D7). Pure so the groups, labels and greyed reasons
// can be unit-tested in both languages.
// ---------------------------------------------------------------------------

export type PickerRow = {
  id: string;
  name: string;
  /** Who pays, in plain words. */
  payer: string;
  description: string | null;
  available: boolean;
  /** Why it is greyed out (null when available). */
  reasonText: string | null;
  connectHref: string | null;
  efforts: readonly Effort[];
  defaultEffort: Effort | null;
  tasksOnly: boolean;
};

export type PickerGroups = {
  cloud: PickerRow[];
  mac: PickerRow[];
  /** The Copilot fallback, shown as a note (never selectable). */
  fallbackNote: string | null;
};

export function copyText(copy: UiCopy, key: string): string {
  const value = (copy as unknown as Record<string, unknown>)[key];
  return typeof value === "string" ? value : "";
}

function describe(id: string, copy: UiCopy): string | null {
  if (id === AUTO_ROUTING_MODEL_ID) {
    return copy.modelAutoPickedDescription;
  }
  if (id === DEFAULT_CHAT_MODEL) {
    return copy.modelHydrogenDescription;
  }
  if (id === ESCALATED_RESEARCH_MODEL) {
    return copy.modelNeonDescription;
  }
  return null;
}

export function buildModelPickerGroups(
  entries: readonly ModelAvailabilityEntry[],
  locale: UiLocale = "en",
  surface: ModelSurface = "chat"
): PickerGroups {
  const copy = getCopy(locale);
  const groups: PickerGroups = { cloud: [], mac: [], fallbackNote: null };
  for (const entry of entries) {
    if (entry.lane === "copilot") {
      groups.fallbackNote =
        entry.reason === "fallback_only" ? copy.modelFallbackFootnote : null;
      continue;
    }
    if (!entry.surfaces.includes(surface)) {
      continue;
    }
    const row: PickerRow = {
      id: entry.id,
      name: entry.label[locale] ?? entry.label.en,
      payer: copyText(copy, `modelPayer_${entry.payer}`),
      description: describe(entry.id, copy),
      available: entry.available,
      reasonText: entry.reason
        ? copyText(copy, `modelReason_${entry.reason}`)
        : null,
      connectHref: entry.connectHref,
      efforts: entry.efforts,
      defaultEffort: entry.defaultEffort,
      tasksOnly:
        entry.surfaces.includes("task") && !entry.surfaces.includes("chat"),
    };
    (entry.runsOn === "mac" ? groups.mac : groups.cloud).push(row);
  }
  return groups;
}

/** Trigger label for the chosen entry ("Auto · Neon" after a routed turn). */
export function pickerTriggerLabel(opts: {
  selectedModelId: string;
  entries: readonly ModelAvailabilityEntry[];
  messages?: readonly UIMessage[];
  locale?: UiLocale;
}): { label: string; ariaLabel: string; available: boolean } {
  const locale = opts.locale ?? "en";
  const copy = getCopy(locale);
  const entry =
    opts.entries.find((e) => e.id === opts.selectedModelId) ??
    opts.entries.find((e) => e.id === AUTO_ROUTING_MODEL_ID);
  const base = entry
    ? (entry.label[locale] ?? entry.label.en)
    : copy.modelAutoName;
  const routed =
    entry?.id === AUTO_ROUTING_MODEL_ID
      ? getLatestRoutedModelFromMessages(opts.messages)
      : null;
  const label = routed ? `${base} · ${routed.shortName}` : base;
  return {
    label,
    ariaLabel: `${copy.modelMenuLabel}: ${label}`,
    available: entry?.available ?? false,
  };
}
