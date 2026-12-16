import { cache } from "react";

import { getMyMembership } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";

import { SupabaseSalesRepository } from "./supabase-sales-repository";

/**
 * T-SAL-5: the badge on "Approvals", for an owner. 0 for everybody else. The
 * menu is on every page, so a failure is logged and hides the badge; it never
 * breaks the page. Asked once per request.
 */
export const pendingApprovalsCount = cache(async (): Promise<number> => {
  const membership = await getMyMembership();
  if (!membership || !can(membership.role, "discounts.approveOver20")) return 0;
  try {
    return await new SupabaseSalesRepository(
      await createClient(),
    ).countPendingApprovals(membership.shop.id);
  } catch (error) {
    console.error("approvals badge failed", error);
    return 0;
  }
});
