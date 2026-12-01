"use client";

import { CopyIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";
import useSWR from "swr";
import { SubpageHeader } from "@/components/chat/subpage-header";
import { toast } from "@/components/chat/toast";
import { useUiLocale } from "@/hooks/use-ui-locale";
import type { SkillItem } from "@/lib/skills/library";
import { fillCopy } from "@/lib/ui-copy";
import { fetcher } from "@/lib/utils";

export default function SkillsPage() {
  const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [instructions, setInstructions] = useState("");
  const [saving, setSaving] = useState(false);
  const { copy } = useUiLocale();
  const [subtitleBefore, subtitleAfter] = copy.skills_subtitle.split("{code}");

  const { data, mutate } = useSWR<{ skills: SkillItem[] }>(
    `${basePath}/api/skills`,
    fetcher
  );

  async function handleSave(event: React.FormEvent) {
    event.preventDefault();
    const autoSlug = name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 64);
    if (autoSlug.length < 2) {
      return;
    }
    setSaving(true);
    try {
      const response = await fetch(`${basePath}/api/skills`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slug: autoSlug,
          name,
          description,
          instructions,
        }),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error ?? copy.skills_saveFailed);
      }
      setName("");
      setDescription("");
      setInstructions("");
      await mutate();
      toast({ type: "success", description: copy.skills_saved });
    } catch (err) {
      toast({
        type: "error",
        description:
          err instanceof Error ? err.message : copy.skills_saveFailed,
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(targetSlug: string) {
    const response = await fetch(
      `${basePath}/api/skills?slug=${encodeURIComponent(targetSlug)}`,
      { method: "DELETE" }
    );
    if (response.ok) {
      await mutate();
    }
  }

  return (
    <main className="h-dvh w-full overflow-x-hidden overflow-y-auto bg-background">
      <div className="mx-auto w-full min-w-0 max-w-2xl space-y-6 px-4 pb-[max(2.5rem,env(safe-area-inset-bottom))] md:px-6 md:pb-10">
        <SubpageHeader />

        <div>
          <h1 className="font-semibold text-2xl tracking-tight">
            {copy.skillsLibrary}
          </h1>
          <p className="mt-1 text-muted-foreground text-sm">
            {subtitleBefore}
            <code className="font-mono text-xs">@skill:name</code>
            {subtitleAfter}
          </p>
        </div>

        {(data?.skills ?? []).length > 0 && (
          <div className="divide-y divide-[color:var(--hairline)] rounded-2xl border border-[color:var(--hairline)] bg-card">
            {(data?.skills ?? []).map((skill) => (
              <article className="space-y-2.5 p-4" key={skill.id}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-semibold text-[15px]">{skill.name}</h2>
                    <code className="rounded-full bg-muted px-2.5 py-0.5 font-mono text-xs">
                      @skill:{skill.slug}
                    </code>
                    {skill.builtIn && (
                      <span className="rounded-full border border-[color:var(--hairline)] px-2 py-0.5 text-muted-foreground text-xs">
                        {copy.skills_builtIn}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-[color:var(--hairline)] px-3.5 text-xs hover:bg-muted"
                      onClick={() => {
                        navigator.clipboard?.writeText(`@skill:${skill.slug} `);
                        toast({
                          type: "success",
                          description: fillCopy(copy.skills_copied, {
                            mention: `@skill:${skill.slug}`,
                          }),
                        });
                      }}
                      type="button"
                    >
                      <CopyIcon className="size-3.5" />
                      {copy.skills_copy}
                    </button>
                    {!skill.builtIn && (
                      <button
                        aria-label={fillCopy(copy.skills_deleteAria, {
                          name: skill.name,
                        })}
                        className="inline-flex size-11 items-center justify-center rounded-full text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                        onClick={() => handleDelete(skill.slug)}
                        type="button"
                      >
                        <Trash2Icon className="size-4" />
                      </button>
                    )}
                  </div>
                </div>
                <p className="text-[14px] text-muted-foreground">
                  {skill.description}
                </p>
                <details className="pt-0.5 text-xs">
                  <summary className="cursor-pointer font-medium text-muted-foreground hover:text-foreground">
                    {copy.skills_showInstructions}
                  </summary>
                  <p className="mt-2 whitespace-pre-wrap rounded-xl bg-muted/40 p-3 text-foreground">
                    {skill.instructions}
                  </p>
                </details>
              </article>
            ))}
          </div>
        )}

        <form
          className="space-y-4 rounded-2xl border border-[color:var(--hairline)] bg-card p-4"
          onSubmit={handleSave}
        >
          <h2 className="font-semibold text-[15px]">
            {copy.skills_newHeading}
          </h2>
          <label className="block space-y-1.5 text-sm">
            <span className="text-muted-foreground text-xs">
              {copy.skills_nameLabel}
            </span>
            <input
              className="min-h-11 w-full rounded-xl border border-[color:var(--hairline)] bg-background px-3 text-[16px] text-foreground"
              onChange={(e) => setName(e.target.value)}
              placeholder={copy.skills_namePlaceholder}
              required
              value={name}
            />
          </label>
          <label className="block space-y-1.5 text-sm">
            <span className="text-muted-foreground text-xs">
              {copy.skills_summaryLabel}
            </span>
            <input
              className="min-h-11 w-full rounded-xl border border-[color:var(--hairline)] bg-background px-3 text-[16px] text-foreground"
              onChange={(e) => setDescription(e.target.value)}
              placeholder={copy.skills_summaryPlaceholder}
              required
              value={description}
            />
          </label>
          <label className="block space-y-1.5 text-sm">
            <span className="text-muted-foreground text-xs">
              {copy.skills_instructionsLabel}
            </span>
            <textarea
              className="min-h-24 w-full rounded-xl border border-[color:var(--hairline)] bg-background p-3 text-[16px] text-foreground"
              onChange={(e) => setInstructions(e.target.value)}
              placeholder={copy.skills_instructionsPlaceholder}
              required
              value={instructions}
            />
          </label>
          <div className="flex justify-end">
            <button
              className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-primary px-5 font-medium text-primary-foreground text-sm disabled:opacity-50"
              disabled={saving}
              type="submit"
            >
              <PlusIcon className="size-4" />
              {copy.skills_saveButton}
            </button>
          </div>
        </form>
      </div>
    </main>
  );
}
