import { UnrecognizedActionError } from "next/dist/client/components/unrecognized-action-error";
import { expect, it, vi } from "vitest";

import { orNoAnswer } from "./or-no-answer";

type State = { formError?: string };
const lost: State = { formError: "noAnswer" };
const send = (action: () => Promise<State>) =>
  orNoAnswer<State>(action, lost)({}, new FormData());

it("gives the action's own answer", async () => {
  expect(await send(async () => ({ formError: "locked" }))).toEqual({
    formError: "locked",
  });
});

it("a dropped connection: a new answer each time", async () => {
  const save = orNoAnswer<State>(
    vi.fn().mockRejectedValue(new TypeError("Failed to fetch")),
    lost,
  );
  const first = await save({}, new FormData());
  const second = await save(first, new FormData());
  expect(second).toEqual(lost);
  // useSendOnce waits for a NEW state: the same object would keep Save off.
  expect(second).not.toBe(first);
});

it("a dropped connection: can keep parts of the last answer", async () => {
  type Typed = { formError?: string; values?: { name: string } };
  const save = orNoAnswer<Typed>(
    () => Promise.reject(new TypeError("Failed to fetch")),
    ({ values }) => ({ formError: "noAnswer", values }),
  );
  expect(
    await save({ formError: "old", values: { name: "Mona" } }, new FormData()),
  ).toEqual({ formError: "noAnswer", values: { name: "Mona" } });
});

it("a page older than the server: the error page, whose reload helps", async () => {
  const old = new UnrecognizedActionError("Server Action was not found");
  await expect(send(() => Promise.reject(old))).rejects.toBe(old);
});

it("lets a redirect through", async () => {
  const redirect = Object.assign(new Error("NEXT_REDIRECT"), {
    digest: "NEXT_REDIRECT;push;/login;307;",
  });
  await expect(send(() => Promise.reject(redirect))).rejects.toBe(redirect);
});
