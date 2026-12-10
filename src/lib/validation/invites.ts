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

// Cancel button on the Staff page: the invite's id. RLS still decides who
// may delete it; this only stops junk before it reaches the database.
export const cancelInviteSchema = z.object({ id: z.uuid() });

// The token from the email link: 32 random bytes as base64url (43 chars).
export const acceptInviteSchema = z.object({
  token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
});
