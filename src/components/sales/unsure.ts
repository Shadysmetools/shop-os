/** The answer got lost (T-SAL-3): the sale or the payment may be saved, so
 * nothing may change until we know, or trying again would be another one.
 * After that, a refusal that comes before the database is asked still doesn't
 * tell us. */
export type Unsure<State> = State & { unsure?: boolean };
export const isUnsure = (
  before: { unsure?: boolean },
  { formError = "" }: { formError?: string },
) =>
  ["noAnswer", "generic"].includes(formError) ||
  (before.unsure === true && ["notAllowed", "shopChanged"].includes(formError));
