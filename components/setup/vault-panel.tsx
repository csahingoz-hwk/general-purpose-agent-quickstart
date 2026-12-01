"use client";

import { EyeIcon, EyeOffIcon, KeyRoundIcon, Trash2Icon } from "lucide-react";
import { useEffect, useState } from "react";
import useSWR from "swr";
import {
  ApprovalFields,
  ApprovalWarnings,
  DigestChip,
  HardFloorNote,
} from "@/components/approvals/approval-details";
import { toast } from "@/components/chat/toast";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useUiLocale } from "@/hooks/use-ui-locale";
import { copyText } from "@/lib/ai/model-picker";
import type { ClassWarning } from "@/lib/safety/action-class-table";
import { fillCopy, type UiCopy, type UiLocale } from "@/lib/ui-copy";
import { cn, fetcher } from "@/lib/utils";

/**
 * Vault page in Setup (REDESIGN_PLAN §6.2). Lists secrets by name, type, last
 * use and key version — never a value. Website logins are added on a masked
 * form that only stages the login; a credential approval card follows and
 * the login is stored on "Allow once". Reveal is owner-only, explicit,
 * auto-hides and is recorded. No field accepts provider API keys.
 * `VaultPanelView` is pure (screenshot harness); `VaultPanel` loads data.
 */

export type VaultSecretRow = {
  id: string;
  name: string;
  kind?: "oauth" | "site_login" | "connector";
  keyVersion?: string;
  lastUsedAt?: string | null;
  updatedAt: string;
};

export type VaultPendingCard = {
  id: string;
  actionDigest: string;
  preview: {
    fields: { key: string; value: string }[];
    warnings: ClassWarning[];
  };
};

export type VaultLogin = { site: string; username: string; password: string };

export const REVEAL_SECONDS = 20;
const NAME_RE = /^[A-Za-z0-9_-]{2,60}$/;

function when(iso: string | null | undefined, locale: UiLocale, copy: UiCopy) {
  if (!iso) {
    return copy.vaultNeverUsed;
  }
  try {
    return new Intl.DateTimeFormat(locale === "tr" ? "tr-TR" : "en-GB", {
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function VaultPanelView({
  status,
  secrets,
  currentKeyVersion,
  rotationPending = false,
  pendingCard,
  revealed,
  copy,
  locale,
  busy = false,
  onSubmitLogin,
  onDecidePending,
  onDelete,
  onReveal,
  onHide,
}: {
  status: "ready" | "not_configured" | "setup_required" | "loading";
  secrets: VaultSecretRow[];
  currentKeyVersion?: string | null;
  rotationPending?: boolean;
  pendingCard: VaultPendingCard | null;
  revealed: { name: string; login: VaultLogin } | null;
  copy: UiCopy;
  locale: UiLocale;
  busy?: boolean;
  onSubmitLogin: (form: {
    name: string;
    site: string;
    username: string;
    password: string;
  }) => void;
  onDecidePending: (decision: "approve" | "deny") => void;
  onDelete: (name: string) => void;
  onReveal: (name: string) => void;
  onHide: () => void;
}) {
  const [form, setForm] = useState({
    name: "",
    site: "",
    username: "",
    password: "",
  });
  const [formError, setFormError] = useState(false);
  const [showForm, setShowForm] = useState(false);

  if (status === "not_configured") {
    return (
      <section
        className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4"
        data-testid="vault-not-configured"
      >
        <p className="font-medium text-[15px]">{copy.vaultNotConfigured}</p>
        <p className="mt-1 text-sm">{copy.vaultNotConfiguredHelp}</p>
      </section>
    );
  }

  const field = (
    key: keyof typeof form,
    label: string,
    type: "text" | "password" | "url" = "text"
  ) => (
    <label className="block space-y-1">
      <span className="block font-medium text-muted-foreground text-xs">
        {label}
      </span>
      <input
        autoComplete={type === "password" ? "new-password" : "off"}
        className="w-full rounded-xl border border-[color:var(--hairline)] bg-background px-3 py-2 text-base"
        data-testid={`vault-form-${key}`}
        onChange={(e) => {
          setForm((f) => ({ ...f, [key]: e.target.value }));
          setFormError(false);
        }}
        spellCheck={false}
        type={type}
        value={form[key]}
      />
    </label>
  );

  return (
    <div className="space-y-5" data-testid="vault-panel">
      <div className="space-y-1.5 rounded-2xl border border-[color:var(--hairline)] bg-card p-4 text-[13px] text-muted-foreground">
        <p>{copy.vaultNoApiKeys}</p>
        <p>{copy.vaultConnectHint}</p>
        {rotationPending ? (
          <p
            className="text-amber-800 dark:text-amber-300"
            data-testid="vault-rotation-pending"
          >
            {copy.vaultRotationPending}
          </p>
        ) : null}
      </div>

      {pendingCard ? (
        <section
          className="rounded-2xl border border-[color:var(--hairline)] bg-card p-4"
          data-testid="vault-confirm-card"
        >
          <div className="flex items-center gap-2">
            <KeyRoundIcon className="size-4 text-primary" />
            <h3 className="font-semibold text-[15px]">
              {copy.approvalTitle_vaultStoreSiteLogin}
            </h3>
          </div>
          <ApprovalFields
            copy={copy}
            fields={pendingCard.preview.fields}
            locale={locale}
          />
          <ApprovalWarnings
            copy={copy}
            warnings={pendingCard.preview.warnings}
          />
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <DigestChip copy={copy} digest={pendingCard.actionDigest} />
            <div className="ml-auto flex gap-2">
              <button
                className="inline-flex min-h-11 items-center rounded-full border border-[color:var(--hairline)] px-4 text-[13px]"
                data-testid="vault-confirm-deny"
                disabled={busy}
                onClick={() => onDecidePending("deny")}
                type="button"
              >
                {copy.approvalDeny}
              </button>
              <button
                className="inline-flex min-h-11 items-center rounded-full bg-primary px-4 font-medium text-[13px] text-primary-foreground disabled:opacity-50"
                data-testid="vault-confirm-allow"
                disabled={busy}
                onClick={() => onDecidePending("approve")}
                type="button"
              >
                {copy.approvalAllowOnce}
              </button>
            </div>
          </div>
          <HardFloorNote copy={copy} />
        </section>
      ) : null}

      <section className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold text-lg">{copy.vaultTitle}</h2>
          {status === "ready" ? (
            <button
              className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-primary px-4 font-medium text-[13px] text-primary-foreground"
              data-testid="vault-add-login"
              onClick={() => setShowForm((v) => !v)}
              type="button"
            >
              <KeyRoundIcon className="size-3.5" />
              {copy.vaultAddLogin}
            </button>
          ) : null}
        </div>

        {showForm ? (
          <form
            className="space-y-3 rounded-2xl border border-[color:var(--hairline)] bg-card p-4"
            data-testid="vault-login-form"
            onSubmit={(e) => {
              e.preventDefault();
              const ok =
                NAME_RE.test(form.name.trim()) &&
                form.site.trim().length >= 3 &&
                form.username.trim().length > 0 &&
                form.password.length > 0;
              if (!ok) {
                setFormError(true);
                return;
              }
              onSubmitLogin(form);
              setForm({ name: "", site: "", username: "", password: "" });
              setShowForm(false);
            }}
          >
            {field("name", copy.vaultFormName)}
            {field("site", copy.vaultFormSite, "url")}
            {field("username", copy.vaultFormUsername)}
            {field("password", copy.vaultFormPassword, "password")}
            {formError ? (
              <p className="text-destructive text-xs" role="alert">
                {copy.vaultFormInvalid}
              </p>
            ) : null}
            <p className="text-[12px] text-muted-foreground">
              {copy.vaultFormNote}
            </p>
            <div className="flex justify-end">
              <button
                className="inline-flex min-h-11 items-center rounded-full bg-primary px-4 font-medium text-[13px] text-primary-foreground disabled:opacity-50"
                disabled={busy}
                type="submit"
              >
                {copy.vaultFormSubmit}
              </button>
            </div>
          </form>
        ) : null}

        {secrets.length === 0 ? (
          <p className="rounded-2xl border border-[color:var(--hairline)] border-dashed px-4 py-6 text-center text-muted-foreground text-sm">
            {copy.vaultEmpty}
          </p>
        ) : (
          <ul
            className="divide-y divide-[color:var(--hairline)] rounded-2xl border border-[color:var(--hairline)] bg-card"
            data-testid="vault-secret-list"
          >
            {secrets.map((s) => {
              const isLogin = s.kind === "site_login";
              const shown = revealed?.name === s.name ? revealed.login : null;
              const keyLabel =
                !s.keyVersion || s.keyVersion === "legacy"
                  ? copy.vaultLegacyKey
                  : s.keyVersion;
              return (
                <li
                  className="flex flex-col gap-2 px-4 py-3"
                  data-testid={`vault-secret-${s.name}`}
                  key={s.id}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="min-w-0 flex-1 break-all font-mono text-[13px]">
                      {s.name}
                    </span>
                    <span className="rounded-full border border-[color:var(--hairline)] bg-muted/40 px-2 py-0.5 text-[11px] text-muted-foreground">
                      {copyText(copy, `vaultKind_${s.kind ?? "connector"}`)}
                    </span>
                  </div>
                  <dl className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-[12px] text-muted-foreground sm:grid-cols-3">
                    <div>
                      <dt className="inline">{copy.vaultColLastUsed}: </dt>
                      <dd className="inline">
                        {when(s.lastUsedAt, locale, copy)}
                      </dd>
                    </div>
                    <div>
                      <dt className="inline">{copy.vaultColKeyVersion}: </dt>
                      <dd
                        className={cn(
                          "inline font-mono",
                          currentKeyVersion &&
                            s.keyVersion !== currentKeyVersion &&
                            "text-amber-700 dark:text-amber-300"
                        )}
                      >
                        {keyLabel}
                      </dd>
                    </div>
                  </dl>
                  {shown ? (
                    <div
                      className="rounded-xl bg-muted/40 px-3 py-2 text-[13px]"
                      data-testid="vault-revealed"
                    >
                      <p className="break-all">
                        {copy.approvalField_username}: {shown.username}
                      </p>
                      <p className="break-all font-mono">
                        {copy.approvalField_password}: {shown.password}
                      </p>
                      <p className="mt-1 text-[11px] text-muted-foreground">
                        {fillCopy(copy.vaultRevealNote, {
                          seconds: REVEAL_SECONDS,
                        })}
                      </p>
                    </div>
                  ) : null}
                  <div className="flex flex-wrap justify-end gap-2">
                    {isLogin ? (
                      <button
                        className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-[color:var(--hairline)] px-3.5 text-[13px]"
                        data-testid={`vault-reveal-${s.name}`}
                        onClick={() => (shown ? onHide() : onReveal(s.name))}
                        type="button"
                      >
                        {shown ? (
                          <EyeOffIcon className="size-3.5" />
                        ) : (
                          <EyeIcon className="size-3.5" />
                        )}
                        {shown ? copy.vaultHide : copy.vaultReveal}
                      </button>
                    ) : null}
                    {isLogin ? (
                      <button
                        className="inline-flex min-h-11 items-center rounded-full border border-[color:var(--hairline)] px-3.5 text-[13px]"
                        onClick={() => {
                          setForm((f) => ({ ...f, name: s.name }));
                          setShowForm(true);
                        }}
                        type="button"
                      >
                        {copy.vaultReplaceLogin}
                      </button>
                    ) : null}
                    <button
                      className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-destructive/40 px-3.5 text-[13px] text-destructive"
                      data-testid={`vault-delete-${s.name}`}
                      disabled={busy}
                      onClick={() => onDelete(s.name)}
                      type="button"
                    >
                      <Trash2Icon className="size-3.5" />
                      {copy.vaultDelete}
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}

type VaultResponse = {
  status: "ready" | "not_configured" | "setup_required";
  keyVersion?: string;
  rotationPending?: boolean;
  secrets: VaultSecretRow[];
};

export function VaultPanel() {
  const { copy, locale } = useUiLocale();
  const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
  const { data, error, mutate } = useSWR<VaultResponse>(
    `${basePath}/api/vault`,
    fetcher
  );
  const [busy, setBusy] = useState(false);
  const [pendingCard, setPendingCard] = useState<VaultPendingCard | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [revealed, setRevealed] = useState<{
    name: string;
    login: VaultLogin;
  } | null>(null);

  // Auto-hide a revealed login; nothing is cached or kept after.
  useEffect(() => {
    if (!revealed) {
      return;
    }
    const timer = setTimeout(() => setRevealed(null), REVEAL_SECONDS * 1000);
    return () => clearTimeout(timer);
  }, [revealed]);

  if (error) {
    return <p className="text-red-600 text-sm">{copy.vaultLoadError}</p>;
  }

  const deleteConfirmed = async () => {
    const name = confirmDelete;
    setConfirmDelete(null);
    if (!name) {
      return;
    }
    setBusy(true);
    try {
      await fetch(`${basePath}/api/vault?name=${encodeURIComponent(name)}`, {
        method: "DELETE",
      });
      toast({ type: "success", description: copy.vaultDeleted });
      await mutate();
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <AlertDialog
        onOpenChange={(open) => {
          if (!open) {
            setConfirmDelete(null);
          }
        }}
        open={confirmDelete !== null}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{copy.vaultDelete}</AlertDialogTitle>
            <AlertDialogDescription>
              {fillCopy(copy.vaultDeleteConfirm, { name: confirmDelete ?? "" })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{copy.approvalCancelEdit}</AlertDialogCancel>
            <AlertDialogAction
              data-testid="vault-delete-confirm"
              onClick={deleteConfirmed}
            >
              {copy.vaultDelete}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <VaultPanelView
        busy={busy}
        copy={copy}
        currentKeyVersion={data?.keyVersion ?? null}
        locale={locale}
        onDecidePending={async (decision) => {
          if (!pendingCard) {
            return;
          }
          setBusy(true);
          try {
            const res = await fetch(
              `${basePath}/api/approvals/${pendingCard.id}`,
              {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  decision,
                  digest: pendingCard.actionDigest,
                }),
              }
            );
            if (res.ok && decision === "approve") {
              toast({ type: "success", description: copy.vaultStored });
            } else if (res.status === 409) {
              toast({
                type: "error",
                description: copy.approvalAlreadyDecided,
              });
            }
            setPendingCard(null);
            await mutate();
          } finally {
            setBusy(false);
          }
        }}
        onDelete={(name) => setConfirmDelete(name)}
        onHide={() => setRevealed(null)}
        onReveal={async (name) => {
          const res = await fetch(`${basePath}/api/vault/reveal`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            cache: "no-store",
            body: JSON.stringify({ name }),
          });
          if (!res.ok) {
            toast({ type: "error", description: copy.vaultLoadError });
            return;
          }
          const body = (await res.json()) as { login: VaultLogin };
          setRevealed({ name, login: body.login });
          await mutate();
        }}
        onSubmitLogin={async (form) => {
          setBusy(true);
          try {
            const res = await fetch(`${basePath}/api/vault`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ kind: "site_login", ...form }),
            });
            if (!res.ok) {
              toast({ type: "error", description: copy.vaultFormInvalid });
              return;
            }
            const body = (await res.json()) as { approval: VaultPendingCard };
            setPendingCard(body.approval);
          } finally {
            setBusy(false);
          }
        }}
        pendingCard={pendingCard}
        revealed={revealed}
        rotationPending={Boolean(data?.rotationPending)}
        secrets={data?.secrets ?? []}
        status={data?.status ?? "loading"}
      />
    </>
  );
}
