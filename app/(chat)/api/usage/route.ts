import { auth } from "@/app/(auth)/auth";
import { summarizeCallsByModel, usageSummary } from "@/lib/ai/routing/ledger";
import { isOwnerSession } from "@/lib/auth/require-owner";
import {
  buildBillingConsoleUrl,
  getVertexCloudBillingStatus,
  missingBillingExportEnvVars,
} from "@/lib/billing/vertex-cloud-usage";

export async function GET() {
  const session = await auth();
  if (!isOwnerSession(session)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const [summary, gcpBilling] = await Promise.all([
    usageSummary(session.user.id).catch(() => ({
      timezone: "UTC",
      totalInputTokens: 0,
      totalOutputTokens: 0,
      invocations: 0,
      requests: 0,
      fallbackInvocations: 0,
      byModel: summarizeCallsByModel([]),
      calls: [],
    })),
    Promise.race([
      getVertexCloudBillingStatus(),
      new Promise<Awaited<ReturnType<typeof getVertexCloudBillingStatus>>>(
        (resolve) =>
          setTimeout(
            () =>
              resolve({
                reachable: false,
                source: "app_token_logs",
                projectId: process.env.GOOGLE_VERTEX_PROJECT_ID?.trim() || null,
                billingAccountId:
                  process.env.GOOGLE_CLOUD_BILLING_ACCOUNT_ID?.trim() || null,
                budgetAlertConfigured: null,
                exportVarsMissing: missingBillingExportEnvVars(),
                currency: "USD",
                monthlyCreditLimitUsd: null,
                mtdGrossCostUsd: null,
                mtdCreditsUsedUsd: null,
                creditsRemainingUsd: null,
                missingReason:
                  "Google Cloud Billing sorgusu zaman aşımına uğradı; uygulama içi token kayıtları gösteriliyor.",
                missingCode: "timeout",
                missingDetail: null,
                billingConsoleUrl: buildBillingConsoleUrl(
                  process.env.GOOGLE_CLOUD_BILLING_ACCOUNT_ID?.trim() || null
                ),
                setupActionUrl:
                  "https://console.cloud.google.com/flows/enableapi?apiid=cloudbilling.googleapis.com,billingbudgets.googleapis.com,bigquery.googleapis.com",
                setupActionLabel: "Enable Billing APIs",
                checkedAt: new Date().toISOString(),
              }),
            4500
          )
      ),
    ]),
  ]);

  return Response.json(
    {
      ...summary,
      gcpBilling,
    },
    { headers: { "Cache-Control": "private, no-store" } }
  );
}
