"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { getMyMembership, requireUser } from "@/lib/auth";
import type { MemberResult } from "@/lib/members/member-repository";
import { SupabaseMemberRepository } from "@/lib/members/supabase-member-repository";
import { can } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";

// Server Actions for the members list on the Staff page (T-ACC-14). They
// run with the owner's own session: RLS (owner only) and the keep_one_owner
// trigger are the real checks; can() just gives a clear message first.
// Errors come back as keys under Staff.members.errors.

export type MemberFormState = {
  formError?: "notAllowed" | "notFound" | "lastOwner" | "generic";
  saved?: boolean;
  removed?: boolean;
};

// The form sends the row id in a hidden field: anyone can change it, so it
// must look like an id. Only manager or cashier can be given here.
const changeRoleSchema = z.object({
  memberId: z.uuid(),
  role: z.enum(["manager", "cashier"]),
});
const removeSchema = z.object({ memberId: z.uuid() });

async function run(
  name: string,
  action: (
    repo: SupabaseMemberRepository,
    shopId: string,
  ) => Promise<MemberResult>,
): Promise<MemberResult | { ok: false; error: "notAllowed" | "generic" }> {
  const membership = await getMyMembership().catch(() => "failed" as const);
  // My shops can't be read (an outage): say "try again", keep the form.
  if (membership === "failed") return { ok: false, error: "generic" };
  if (!membership || !can(membership.role, "staff.manage"))
    return { ok: false, error: "notAllowed" };
  try {
    return await action(
      new SupabaseMemberRepository(await createClient()),
      membership.shop.id,
    );
  } catch (error) {
    console.error(`${name} failed`, error);
    return { ok: false, error: "generic" };
  }
}

export async function changeRoleAction(
  _prev: MemberFormState,
  formData: FormData,
): Promise<MemberFormState> {
  await requireUser();
  const input = changeRoleSchema.safeParse({
    memberId: formData.get("memberId"),
    role: formData.get("role"),
  });
  if (!input.success) return { formError: "generic" };

  const result = await run("changeRoleAction", (repo, shopId) =>
    repo.changeRole(shopId, input.data.memberId, input.data.role),
  );
  if (!result.ok) return { formError: result.error };
  revalidatePath("/app/staff");
  return { saved: true };
}

export async function removeMemberAction(
  _prev: MemberFormState,
  formData: FormData,
): Promise<MemberFormState> {
  await requireUser();
  const input = removeSchema.safeParse({ memberId: formData.get("memberId") });
  if (!input.success) return { formError: "generic" };

  const result = await run("removeMemberAction", (repo, shopId) =>
    repo.remove(shopId, input.data.memberId),
  );
  if (!result.ok) return { formError: result.error };
  revalidatePath("/app/staff");
  return { removed: true };
}
