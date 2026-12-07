import { z } from "zod";

// The invite form (T-ACC-6), checked in the browser and again in the Server
// Action. Messages are keys under Auth.errors / Staff.errors.
export const inviteSchema = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .pipe(z.email({ error: "emailInvalid" })),
  // Staff only: the shop's owner is whoever created it.
  role: z.enum(["manager", "cashier"], { error: "roleInvalid" }),
});

export type InviteInput = z.infer<typeof inviteSchema>;
