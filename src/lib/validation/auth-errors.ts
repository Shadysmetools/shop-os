// Turn a Supabase Auth sign-up error code into OUR message (a key under
// Auth.errors). Supabase's own text is never shown: it can be English-only
// or too detailed. T-ACC-11: found in the Dec 1 production test.

export type SignUpError = { field?: "email"; key: string };

const known: Record<string, SignUpError> = {
  // Passed our zod check, but Supabase refuses the address (for example a
  // domain it won't send to). Shown on the email field.
  email_address_invalid: { field: "email", key: "emailRejected" },
  // Too many confirmation emails this hour (Supabase's sender limit).
  over_email_send_rate_limit: { key: "tooManySignUps" },
  // Supabase uses either code for "this email is already registered".
  user_already_exists: { key: "emailTaken" },
  email_exists: { key: "emailTaken" },
};

export function signUpErrorKey(code: string | undefined): SignUpError {
  return (code && known[code]) || { key: "generic" };
}
