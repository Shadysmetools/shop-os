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

it("lets a redirect through", async () => {
  const redirect = Object.assign(new Error("NEXT_REDIRECT"), {
    digest: "NEXT_REDIRECT;push;/login;307;",
  });
  await expect(send(() => Promise.reject(redirect))).rejects.toBe(redirect);
});
