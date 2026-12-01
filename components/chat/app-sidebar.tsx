"use client";

import {
  BookOpenIcon,
  PanelLeftIcon,
  PenSquareIcon,
  ShieldCheckIcon,
  XIcon,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { User } from "next-auth";
import { useState } from "react";
import { toast } from "sonner";
import useSWR, { useSWRConfig } from "swr";
import { unstable_serialize } from "swr/infinite";
import {
  getChatHistoryPaginationKey,
  SidebarHistory,
} from "@/components/chat/sidebar-history";
import { SidebarUserNav } from "@/components/chat/sidebar-user-nav";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import { useUiLocale } from "@/hooks/use-ui-locale";
import { fillCopy } from "@/lib/ui-copy";
import { fetcher } from "@/lib/utils";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "../ui/alert-dialog";

export function AppSidebar({ user }: { user: User | undefined }) {
  const router = useRouter();
  const { copy } = useUiLocale();
  const { setOpenMobile, toggleSidebar } = useSidebar();
  const { mutate } = useSWRConfig();
  const [showDeleteAllDialog, setShowDeleteAllDialog] = useState(false);
  // Phase 4: pending approvals from every surface, linking to the inbox.
  const { data: approvalCount } = useSWR<{ pendingCount?: number }>(
    user
      ? `${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/api/approvals?count=1`
      : null,
    fetcher,
    { refreshInterval: 30_000 }
  );
  const pendingApprovals = approvalCount?.pendingCount ?? 0;

  const handleDeleteAll = () => {
    setShowDeleteAllDialog(false);
    router.replace("/");
    mutate(unstable_serialize(getChatHistoryPaginationKey), [], {
      revalidate: false,
    });

    fetch(`${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/api/history`, {
      method: "DELETE",
    });

    toast.success("All chats deleted");
  };

  return (
    <>
      <Sidebar collapsible="icon">
        <SidebarHeader className="sticky top-0 z-10 border-[color:var(--hairline)] border-b bg-background/95 px-4 pt-3 pb-2.5 backdrop-blur-sm md:static md:border-b-0 md:bg-transparent md:pt-4 md:pb-1 md:backdrop-blur-none group-data-[collapsible=icon]:px-2">
          <div className="flex items-center justify-between gap-3 group-data-[collapsible=icon]:justify-center">
            <Link
              className="min-w-0 truncate font-semibold text-[17px] text-foreground group-data-[collapsible=icon]:hidden"
              href="/"
              onClick={() => setOpenMobile(false)}
            >
              {copy.assistant}
            </Link>
            <SidebarMenuButton
              className="hidden size-8 group-data-[collapsible=icon]:inline-flex"
              onClick={() => toggleSidebar()}
              tooltip="Open sidebar"
            >
              <PanelLeftIcon className="size-4" />
            </SidebarMenuButton>
            <button
              aria-label="Close History"
              className="inline-flex size-11 items-center justify-center rounded-full bg-card text-foreground shadow-[var(--shadow-card)] md:hidden"
              onClick={() => setOpenMobile(false)}
              type="button"
            >
              <XIcon className="size-4" />
            </button>
            <SidebarTrigger className="hidden size-8 rounded-full text-foreground group-data-[collapsible=icon]:hidden md:inline-flex" />
          </div>
        </SidebarHeader>
        <SidebarContent>
          <SidebarGroup className="px-4 pt-2 group-data-[collapsible=icon]:px-2">
            <SidebarGroupContent>
              <div className="overflow-hidden rounded-[20px] bg-card group-data-[collapsible=icon]:overflow-visible group-data-[collapsible=icon]:rounded-none group-data-[collapsible=icon]:bg-transparent">
                <SidebarMenu className="divide-y divide-[color:var(--hairline)] group-data-[collapsible=icon]:divide-y-0">
                  <SidebarMenuItem>
                    <SidebarMenuButton
                      className="h-auto min-h-[54px] rounded-none px-5 text-[16px] text-foreground hover:bg-foreground/5 group-data-[collapsible=icon]:size-8! group-data-[collapsible=icon]:min-h-8! group-data-[collapsible=icon]:rounded-lg group-data-[collapsible=icon]:px-2!"
                      onClick={() => {
                        setOpenMobile(false);
                        router.push("/");
                      }}
                      tooltip={copy.newChat}
                    >
                      <PenSquareIcon className="size-4" />
                      <span>{copy.newChat}</span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                  {user && (
                    <SidebarMenuItem>
                      <SidebarMenuButton
                        aria-label={
                          pendingApprovals > 0
                            ? fillCopy(copy.approvalsNavBadge, {
                                count: pendingApprovals,
                              })
                            : copy.approvalsNavLabel
                        }
                        className="h-auto min-h-[52px] rounded-none px-5 text-[16px] text-foreground hover:bg-foreground/5 group-data-[collapsible=icon]:size-8! group-data-[collapsible=icon]:min-h-8! group-data-[collapsible=icon]:rounded-lg group-data-[collapsible=icon]:px-2!"
                        data-testid="sidebar-approvals-link"
                        onClick={() => {
                          setOpenMobile(false);
                          router.push("/approvals");
                        }}
                        tooltip={copy.approvalsNavLabel}
                      >
                        <ShieldCheckIcon className="size-4" />
                        <span>{copy.approvalsNavLabel}</span>
                        {pendingApprovals > 0 ? (
                          <span
                            className="ml-auto inline-flex min-w-6 items-center justify-center rounded-full bg-primary px-1.5 py-0.5 font-semibold text-[12px] text-primary-foreground tabular-nums group-data-[collapsible=icon]:absolute group-data-[collapsible=icon]:-top-1 group-data-[collapsible=icon]:-right-1 group-data-[collapsible=icon]:min-w-4 group-data-[collapsible=icon]:px-1 group-data-[collapsible=icon]:text-[10px]"
                            data-testid="sidebar-approvals-badge"
                          >
                            {pendingApprovals}
                          </span>
                        ) : null}
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  )}
                  {user && (
                    <SidebarMenuItem>
                      <SidebarMenuButton
                        className="h-auto min-h-[52px] rounded-none px-5 text-[16px] text-foreground hover:bg-foreground/5 group-data-[collapsible=icon]:size-8! group-data-[collapsible=icon]:min-h-8! group-data-[collapsible=icon]:rounded-lg group-data-[collapsible=icon]:px-2!"
                        data-testid="sidebar-memory-link"
                        onClick={() => {
                          setOpenMobile(false);
                          router.push("/memory");
                        }}
                        tooltip={copy.memory}
                      >
                        <BookOpenIcon className="size-4" />
                        <span>{copy.memory}</span>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  )}
                </SidebarMenu>
              </div>
            </SidebarGroupContent>
          </SidebarGroup>
          <SidebarHistory user={user} />
        </SidebarContent>
        <SidebarFooter className="border-0 px-4 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] group-data-[collapsible=icon]:px-2">
          {user && (
            <SidebarUserNav
              onRequestDeleteAll={() => setShowDeleteAllDialog(true)}
              user={user}
            />
          )}
        </SidebarFooter>
        <SidebarRail />
      </Sidebar>

      <AlertDialog
        onOpenChange={setShowDeleteAllDialog}
        open={showDeleteAllDialog}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete all chats?</AlertDialogTitle>
            <AlertDialogDescription>
              This action cannot be undone. This will permanently delete all
              your chats and remove them from our servers.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleDeleteAll}>
              Delete All
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
