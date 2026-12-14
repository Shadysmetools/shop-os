import { beforeEach, describe, expect, it, vi } from "vitest";

// T-CON-2: the Server Action's own checks, without a database or Next.
const membership = vi.hoisted(() => ({ current: vi.fn() }));
const requireUser = vi.hoisted(() => vi.fn());
const saveContact = vi.hoisted(() => vi.fn());
const saveOpening = vi.hoisted(() => vi.fn());
const notes = vi.hoisted(() => ({ add: vi.fn(), remove: vi.fn() }));
const redirect = vi.hoisted(() =>
  vi.fn(() => {
    throw new Error("NEXT_REDIRECT");
  }),
);
vi.mock("@/lib/auth", () => ({
  getMyMembership: membership.current,
  requireUser,
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({}) }));
vi.mock("@/lib/contacts/contact-form", async (original) => ({
  ...(await original<object>()),
  saveContact,
}));
vi.mock("@/lib/contacts/ledger/opening-form", () => ({ saveOpening }));
vi.mock("@/lib/contacts/notes/supabase-contact-note-repository", () => ({
  SupabaseContactNoteRepository: class {
    add = notes.add;
    remove = notes.remove;
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect }));

const {
  addNoteAction,
  deleteNoteAction,
  saveContactAction,
  saveOpeningBalanceAction,
} = await import("./contact-actions");

const form = (fields: Record<string, string> = {}) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
};

beforeEach(() => {
  vi.clearAllMocks();
  membership.current.mockResolvedValue({
    role: "cashier",
    shop: { id: "shop-a", currency: "KWD" },
  });
});

describe("saveContactAction", () => {
  it("saves in the open shop, with its currency's decimals, then opens the contact", async () => {
    saveContact.mockResolvedValue({ ok: true, contact: { id: "c-1" } });
    const data = form({ id: "c-1", shopId: "shop-a" });
    await expect(saveContactAction({}, data)).rejects.toThrow("NEXT_REDIRECT");
    expect(saveContact).toHaveBeenCalledWith(
      expect.anything(),
      "shop-a",
      data,
      3,
      "c-1",
    );
    expect(redirect).toHaveBeenCalledWith("/app/contacts/c-1");
  });

  // Logged out, or the email not confirmed: the same check as the pages,
  // before anything else.
  it("not logged in: goes to log in, nothing is read or saved", async () => {
    requireUser.mockRejectedValueOnce(new Error("NEXT_REDIRECT /login"));
    await expect(saveContactAction({}, form())).rejects.toThrow("/login");
    expect(membership.current).not.toHaveBeenCalled();
    expect(saveContact).not.toHaveBeenCalled();
  });

  it("no open shop, another shop's page, or an outage: nothing is saved", async () => {
    expect(
      await saveContactAction({}, form({ shopId: "shop-b" })),
    ).toMatchObject({
      formError: "shopChanged",
    });
    membership.current.mockResolvedValueOnce(null);
    expect(await saveContactAction({}, form())).toMatchObject({
      formError: "notAllowed",
    });
    membership.current.mockRejectedValueOnce(new Error("down"));
    expect(await saveContactAction({}, form())).toMatchObject({
      formError: "generic",
    });
    expect(saveContact).not.toHaveBeenCalled();
  });

  it("field errors stay on their fields; 'form' is for the whole form", async () => {
    saveContact.mockResolvedValueOnce({
      ok: false,
      errors: { phone: "phoneTaken" },
    });
    expect(await saveContactAction({}, form())).toMatchObject({
      errors: { phone: "phoneTaken" },
    });
    saveContact.mockResolvedValueOnce({
      ok: false,
      errors: { form: "notAllowed" },
    });
    expect(await saveContactAction({}, form())).toMatchObject({
      formError: "notAllowed",
    });
  });

  // T-ACC-17: before the page is ready, only the server can put back what was
  // typed.
  it("every error answers with what was typed", async () => {
    saveContact.mockResolvedValueOnce({
      ok: false,
      errors: { phone: "phoneTaken" },
    });
    const typed = form({ name: "Mona", phone: "0100", "before.name": "M" });
    expect(await saveContactAction({}, typed)).toEqual({
      errors: { phone: "phoneTaken" },
      values: { name: "Mona", phone: "0100", "before.name": "M" },
    });
    membership.current.mockRejectedValueOnce(new Error("down"));
    expect(await saveContactAction({}, typed)).toMatchObject({
      formError: "generic",
      values: { name: "Mona" },
    });
  });

  it("an unexpected error is logged and says 'try again'", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    saveContact.mockRejectedValueOnce(new Error("down"));
    expect(await saveContactAction({}, form())).toMatchObject({
      formError: "generic",
    });
    expect(log).toHaveBeenCalled();
  });
});

// T-CON-4.
describe("saveOpeningBalanceAction", () => {
  const id = "0b9c2f7e-8a51-4c8e-9d0f-1d2c3b4a5e6f";
  const typed = { direction: "weOwe", amount: "10", before: "" };
  const save = (fields: Record<string, string> = {}) =>
    saveOpeningBalanceAction({}, form({ id, ...typed, ...fields }));
  const as = (role: string) =>
    membership.current.mockResolvedValue({
      role,
      shop: { id: "shop-a", currency: "KWD" },
    });

  it("a manager saves in the open shop, then sees the contact", async () => {
    as("manager");
    saveOpening.mockResolvedValue({ ok: true });
    await expect(save({ shopId: "shop-a" })).rejects.toThrow("NEXT_REDIRECT");
    expect(saveOpening).toHaveBeenCalledWith(
      expect.anything(),
      "shop-a",
      id,
      expect.any(FormData),
      3,
    );
    expect(redirect).toHaveBeenCalledWith(`/app/contacts/${id}`);
  });

  it("a cashier, another shop's page or a made-up id: nothing is saved", async () => {
    expect(await save()).toEqual({ formError: "notAllowed", values: typed });
    as("owner");
    expect(await save({ shopId: "shop-b" })).toEqual({
      formError: "shopChanged",
      values: typed,
    });
    expect(await save({ id: "1" })).toEqual({
      formError: "notFound",
      values: typed,
    });
    expect(saveOpening).not.toHaveBeenCalled();
  });

  it("refused, or the database is down: what was typed comes back", async () => {
    as("owner");
    saveOpening.mockResolvedValueOnce({
      ok: false,
      errors: { amount: "openingInvalid" },
    });
    expect(await save()).toEqual({
      errors: { amount: "openingInvalid" },
      values: typed,
    });
    vi.spyOn(console, "error").mockImplementationOnce(() => {});
    saveOpening.mockRejectedValueOnce(new Error("down"));
    expect(await save()).toEqual({ formError: "generic", values: typed });
  });
});

// T-CON-5.
describe("notes", () => {
  const id = "0b9c2f7e-8a51-4c8e-9d0f-1d2c3b4a5e6f";
  const add = (fields: Record<string, string> = {}) =>
    addNoteAction(
      {},
      form({ contactId: id, body: "Pays on Thursdays", ...fields }),
    );
  const remove = (fields: Record<string, string> = {}) =>
    deleteNoteAction({}, form({ contactId: id, noteId: id, ...fields }));

  it("a cashier adds a note in the open shop, cleaned up", async () => {
    notes.add.mockResolvedValue({ ok: true });
    expect(await add({ body: "  Pays on\u200b Thursdays " })).toEqual({
      saved: true,
    });
    expect(notes.add).toHaveBeenCalledWith("shop-a", id, "Pays on Thursdays");
  });

  it.each([
    ["", "noteRequired"],
    ["   ", "noteRequired"],
    ["x".repeat(301), "noteTooLong"],
  ])("refuses %j", async (body, error) => {
    expect(await add({ body })).toEqual({ errors: { body: error } });
    expect(notes.add).not.toHaveBeenCalled();
  });

  it("another shop's page, a made-up id, no shop or an outage: nothing happens", async () => {
    for (const act of [add, remove]) {
      expect(await act({ shopId: "shop-b" })).toEqual({
        formError: "shopChanged",
      });
      expect(await act({ contactId: "1" })).toEqual({ formError: "notFound" });
      membership.current.mockResolvedValueOnce(null);
      expect(await act()).toEqual({ formError: "notAllowed" });
      membership.current.mockRejectedValueOnce(new Error("down"));
      expect(await act()).toEqual({ formError: "generic" });
    }
    expect(await remove({ noteId: "1" })).toEqual({ formError: "notFound" });
    expect(notes.add).not.toHaveBeenCalled();
    expect(notes.remove).not.toHaveBeenCalled();
  });

  it("deletes; a note that isn't mine or is gone says so", async () => {
    notes.remove.mockResolvedValueOnce({ ok: true });
    expect(await remove()).toEqual({ saved: true });
    expect(notes.remove).toHaveBeenCalledWith("shop-a", id);
    notes.remove.mockResolvedValueOnce({ ok: false, error: "noteNotDeleted" });
    expect(await remove()).toEqual({ formError: "noteNotDeleted" });
    vi.spyOn(console, "error").mockImplementation(() => {});
    notes.remove.mockRejectedValueOnce(new Error("down"));
    expect(await remove()).toEqual({ formError: "generic" });
    notes.add.mockRejectedValueOnce(new Error("down"));
    expect(await add()).toEqual({ formError: "generic" });
  });
});
