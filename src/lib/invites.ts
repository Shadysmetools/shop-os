import { createHash, randomBytes } from "node:crypto";

// Invite tokens (T-ACC-6). Server code only (node:crypto).
// The token travels only in the email link; the database stores its SHA-256
// hash, like a password, and public.accept_invite hashes again to find it.

export {
  acceptInviteSchema,
  cancelInviteSchema,
  inviteSchema,
} from "@/lib/validation/invites";

/** 32 random bytes as base64url: 43 URL-safe characters, unguessable. */
export function newInviteToken() {
  return randomBytes(32).toString("base64url");
}

/** What the database stores: hex SHA-256, same as the SQL side. */
export function hashInviteToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}
