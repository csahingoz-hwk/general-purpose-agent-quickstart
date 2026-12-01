import { auth } from "@/app/(auth)/auth";
import { isOwnerSession } from "@/lib/auth/require-owner";
import { handleCloudComputerFileGet } from "@/lib/cloud-computer/file-route-handler";

export function GET(request: Request) {
  return handleCloudComputerFileGet(request, {
    getSession: async () => {
      const session = await auth();
      return isOwnerSession(session) ? session : null;
    },
  });
}
