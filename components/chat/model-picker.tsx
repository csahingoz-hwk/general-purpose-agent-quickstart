"use client";

import type { UIMessage } from "ai";
import { CheckIcon, ChevronDownIcon } from "lucide-react";
import Link from "next/link";
import { memo, useState } from "react";
import useSWR from "swr";
import {
  ModelSelector,
  ModelSelectorContent,
  ModelSelectorGroup,
  ModelSelectorItem,
  ModelSelectorList,
  ModelSelectorName,
  ModelSelectorNote,
  ModelSelectorSeparator,
  ModelSelectorTrigger,
} from "@/components/ai-elements/model-selector";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { useUiLocale } from "@/hooks/use-ui-locale";
import {
  type Effort,
  type ModelSurface,
  normalizeEffort,
} from "@/lib/ai/catalog";
import type { ModelAvailabilityEntry } from "@/lib/ai/catalog/availability";
import {
  buildModelPickerGroups,
  copyText,
  type PickerRow,
  pickerTriggerLabel,
} from "@/lib/ai/model-picker";
import { cn } from "@/lib/utils";
import { Button } from "../ui/button";

type ModelsResponse = { entries?: ModelAvailabilityEntry[] };

async function fetchModels(url: string): Promise<ModelsResponse> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error("Model check failed");
  }
  return response.json();
}

export function useModelEntries() {
  const { data } = useSWR(
    `${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/api/models`,
    fetchModels,
    { revalidateOnFocus: true, dedupingInterval: 60_000 }
  );
  return data?.entries ?? null;
}

function PickerItem({
  row,
  selected,
  onSelect,
}: {
  row: PickerRow;
  selected: boolean;
  onSelect: (id: string) => void;
}) {
  const { copy } = useUiLocale();
  const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
  return (
    <ModelSelectorItem
      aria-disabled={!row.available}
      className={cn(
        "min-h-11 items-start gap-2 md:min-h-0",
        !row.available && "opacity-100"
      )}
      data-available={row.available ? "true" : "false"}
      data-testid={`model-option-${row.id}`}
      disabled={!row.available}
      keywords={[row.name, row.payer]}
      onSelect={() => onSelect(row.id)}
      value={row.id}
    >
      <div
        className={cn("min-w-0 flex-1", !row.available && "text-foreground/55")}
      >
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <ModelSelectorName>{row.name}</ModelSelectorName>
          {row.reasonText && (
            <span
              className="rounded-full bg-muted px-2 py-0.5 font-medium text-[11px] text-muted-foreground"
              data-testid={`model-reason-${row.id}`}
            >
              {row.reasonText}
            </span>
          )}
        </div>
        <p className="text-[12.5px] text-muted-foreground leading-snug">
          {row.payer}
          {row.tasksOnly ? ` · ${copy.modelTasksOnly}` : ""}
        </p>
        {row.description && (
          <p className="text-[12.5px] text-muted-foreground/90 leading-snug">
            {row.description}
          </p>
        )}
      </div>
      {!row.available && row.connectHref ? (
        <Link
          className="pointer-events-auto mt-0.5 inline-flex min-h-8 shrink-0 items-center rounded-full border border-[color:var(--hairline)] bg-background px-3 font-medium text-[12px] text-foreground hover:bg-muted"
          data-testid={`model-connect-${row.id}`}
          href={`${basePath}${row.connectHref}`}
          onClick={(event) => event.stopPropagation()}
          onPointerDown={(event) => event.stopPropagation()}
        >
          {copy.modelConnect}
        </Link>
      ) : null}
      {selected && (
        <CheckIcon aria-label="Selected" className="mt-0.5 size-4 shrink-0" />
      )}
    </ModelSelectorItem>
  );
}

function PureModelPicker({
  messages,
  selectedModelId,
  selectedEffort,
  onChange,
  surface = "chat",
  entries: entriesProp,
}: {
  messages?: UIMessage[];
  selectedModelId: string;
  selectedEffort: Effort | null;
  onChange?: (modelId: string, effort: Effort | null) => void;
  surface?: ModelSurface;
  /** Optional: pass entries (tests / screenshots); otherwise fetched. */
  entries?: ModelAvailabilityEntry[] | null;
}) {
  const { locale, copy } = useUiLocale();
  const [open, setOpen] = useState(false);
  const [effortOpen, setEffortOpen] = useState(false);
  const fetched = useModelEntries();
  const entries = entriesProp ?? fetched;
  if (!entries) {
    return (
      <span className="px-2 text-muted-foreground text-sm">
        {copy.checkingChatAvailability}
      </span>
    );
  }
  const groups = buildModelPickerGroups(entries, locale, surface);
  const trigger = pickerTriggerLabel({
    selectedModelId,
    entries,
    messages,
    locale,
  });
  const selectedEntry = entries.find((e) => e.id === selectedModelId);
  const efforts = selectedEntry?.efforts ?? [];
  const effort =
    efforts.length > 0
      ? normalizeEffort(selectedModelId, selectedEffort)
      : null;
  const effortLabel = effort
    ? copyText(copy, `effort_${effort}`)
    : copy.modelEffortAuto;

  const select = (id: string) => {
    onChange?.(id, normalizeEffort(id, null));
    setOpen(false);
  };

  return (
    <div className="flex min-w-0 items-center gap-0.5">
      <ModelSelector onOpenChange={setOpen} open={open}>
        <ModelSelectorTrigger asChild>
          <Button
            aria-label={trigger.ariaLabel}
            className="h-11 min-w-0 max-w-[9.5rem] gap-1 rounded-full px-3 font-medium text-[14px] text-muted-foreground hover:bg-control sm:max-w-[13.5rem] md:h-11"
            data-available={trigger.available ? "true" : "false"}
            data-testid="model-selector"
            variant="ghost"
          >
            {!trigger.available && (
              <span
                aria-hidden="true"
                className="size-1.5 shrink-0 rounded-full bg-amber-500"
              />
            )}
            <ModelSelectorName>{trigger.label}</ModelSelectorName>
            <ChevronDownIcon aria-hidden="true" className="size-3.5 shrink-0" />
          </Button>
        </ModelSelectorTrigger>
        <ModelSelectorContent>
          <ModelSelectorList>
            <ModelSelectorGroup
              data-testid="model-group-cloud"
              heading={copy.modelGroupCloud}
            >
              {groups.cloud.map((row) => (
                <PickerItem
                  key={row.id}
                  onSelect={select}
                  row={row}
                  selected={row.id === selectedModelId}
                />
              ))}
            </ModelSelectorGroup>
            {groups.mac.length > 0 && (
              <>
                <ModelSelectorSeparator />
                <ModelSelectorGroup
                  data-testid="model-group-mac"
                  heading={copy.modelGroupMac}
                >
                  {groups.mac.map((row) => (
                    <PickerItem
                      key={row.id}
                      onSelect={select}
                      row={row}
                      selected={row.id === selectedModelId}
                    />
                  ))}
                </ModelSelectorGroup>
              </>
            )}
          </ModelSelectorList>
          {groups.fallbackNote && (
            <ModelSelectorNote data-testid="model-fallback-note">
              {groups.fallbackNote}
            </ModelSelectorNote>
          )}
        </ModelSelectorContent>
      </ModelSelector>

      <Popover onOpenChange={setEffortOpen} open={effortOpen}>
        <PopoverTrigger asChild>
          <Button
            aria-label={`${copy.modelEffortMenuLabel}: ${effortLabel}`}
            className="h-11 shrink-0 gap-1 rounded-full px-2.5 font-medium text-[13px] text-muted-foreground hover:bg-control disabled:opacity-60 md:h-11"
            data-testid="effort-selector"
            disabled={efforts.length === 0}
            title={efforts.length === 0 ? copy.modelEffortAutoHint : undefined}
            variant="ghost"
          >
            <span className="hidden sm:inline">{copy.modelEffortLabel}:</span>
            <span>{effortLabel}</span>
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          className="w-48 rounded-xl p-1"
          side="top"
          sideOffset={8}
        >
          <p className="px-2.5 pt-1.5 pb-1 font-medium text-[12px] text-muted-foreground">
            {copy.modelEffortMenuLabel}
          </p>
          <div>
            {efforts.map((option) => (
              <button
                aria-pressed={option === effort}
                className={cn(
                  "flex min-h-10 w-full items-center justify-between rounded-lg px-2.5 text-left text-sm hover:bg-muted",
                  option === effort && "font-medium"
                )}
                data-testid={`effort-option-${option}`}
                key={option}
                onClick={() => {
                  onChange?.(selectedModelId, option);
                  setEffortOpen(false);
                }}
                type="button"
              >
                {copyText(copy, `effort_${option}`)}
                {option === effort && <CheckIcon className="size-4" />}
              </button>
            ))}
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}

export const ModelPicker = memo(PureModelPicker);
