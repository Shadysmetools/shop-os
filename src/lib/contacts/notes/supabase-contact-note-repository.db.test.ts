import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  asAdmin,
  asUser,
  createUser,
  deleteUser,
  rowsOf,
  type TestUser,
} from "@/test/local-supabase";

import { contactNoteContract } from "./contact-note-repository.contract";
import { SupabaseContactNoteRepository } from "./supabase-contact-note-repository";

// T-CON-5: contact notes in the database: the shared rules (as the owner),
// then who may do what, called the way a hostile user could.
//   shop A: Ahmed (owner), Hoda (manager), Karim and Sara (cashiers)
//   shop B: Mona (owner)
// Needs `pnpm db:start`, then `pnpm test:db`.

const run = crypto.randomUUID().slice(0, 8);
let ahmed: TestUser, hoda: TestUser, karim: TestUser, sara: TestUser;
let mona: TestUser;
let shopA: string, shopB: string, monasContact: string;
let phones = 10000000;

async function newContact(shopId: string) {
  const res = await asAdmin("POST", "contacts", {
    shop_id: shopId,
    name: `Notes ${run}`,
    phone: `+2010${phones++}`,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return rowsOf(res)[0].id as string;
}

const repoFor = (user: TestUser) =>
  new SupabaseContactNoteRepository(
    createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
      {
        global: { headers: { Authorization: `Bearer ${user.token}` } },
        auth: { persistSession: false, autoRefreshToken: false },
      },
    ),
  );
const notesOf = async (user: TestUser, contactId: string) =>
  (await repoFor(user).list(shopA, contactId, 50)).notes;

beforeAll(async () => {
  [ahmed, hoda, karim, sara, mona] = await Promise.all(
    ["Ahmed Samy", "Hoda Adel", "Karim Nabil", "Sara Ali", "Mona Fathy"].map(
      (name) =>
        createUser(
          `notes-${run}-${name.split(" ")[0].toLowerCase()}@example.com`,
          name,
        ),
    ),
  );
  const shops = await asAdmin("POST", "shops", [
    { name: `Notes A ${run}` },
    { name: `Notes B ${run}` },
  ]);
  [shopA, shopB] = rowsOf(shops).map((s) => s.id as string);
  await asAdmin("POST", "shop_members", [
    { shop_id: shopA, user_id: ahmed.id, role: "owner" },
    { shop_id: shopA, user_id: hoda.id, role: "manager" },
    { shop_id: shopA, user_id: karim.id, role: "cashier" },
    { shop_id: shopA, user_id: sara.id, role: "cashier" },
    { shop_id: shopB, user_id: mona.id, role: "owner" },
  ]);
  monasContact = await newContact(shopB);
  expect(await repoFor(mona).add(shopB, monasContact, "Mona's secret")).toEqual(
    { ok: true },
  );
});

afterAll(async () => {
  if (shopA && shopB)
    await asAdmin("DELETE", `shops?id=in.(${shopA},${shopB})`);
  await Promise.all(
    [ahmed, hoda, karim, sara, mona]
      .filter(Boolean)
      .map((u) => deleteUser(u.id)),
  );
});

contactNoteContract("supabase", () => ({
  repo: repoFor(ahmed),
  shopId: shopA,
  newContact: () => newContact(shopA),
  otherShopContactId: monasContact,
}));

describe("contact_notes: who may do what", () => {
  it("a cashier deletes their own note, not someone else's; a manager any", async () => {
    const id = await newContact(shopA);
    await repoFor(ahmed).add(shopA, id, "from Ahmed");
    await repoFor(sara).add(shopA, id, "from Sara");
    await repoFor(karim).add(shopA, id, "from Karim");
    const [karims, saras, ahmeds] = await notesOf(karim, id);
    expect([karims, saras, ahmeds].map((n) => n.mine)).toEqual([
      true,
      false,
      false,
    ]);
    for (const note of [saras, ahmeds])
      expect(await repoFor(karim).remove(shopA, note.id)).toEqual({
        ok: false,
        error: "noteNotDeleted",
      });
    expect(await repoFor(karim).remove(shopA, karims.id)).toEqual({ ok: true });
    expect(await repoFor(hoda).remove(shopA, ahmeds.id)).toEqual({ ok: true });
    expect((await notesOf(ahmed, id)).map((n) => n.body)).toEqual([
      "from Sara",
    ]);
  });

  it("another shop reads, adds and deletes nothing", async () => {
    const id = await newContact(shopA);
    await repoFor(ahmed).add(shopA, id, "private");
    const [note] = await notesOf(ahmed, id);
    const path = `contact_notes?select=id&contact_id=eq.${id}`;
    expect(rowsOf(await asUser(ahmed, "GET", path))).toHaveLength(1);
    expect((await asUser(mona, "GET", path)).body).toEqual([]);
    expect((await asUser(null, "GET", path)).status).toBe(401);
    expect(await notesOf(mona, id)).toEqual([]);
    const list = { p_shop_id: shopA, p_contact_id: id };
    const anon = await asUser(null, "POST", "rpc/contact_notes_list", list);
    expect(anon.status).toBe(401);
    const add = { shop_id: shopA, contact_id: id, body: "x" };
    expect(
      (await asUser(mona, "POST", "contact_notes", add, "return=minimal"))
        .status,
    ).toBe(403);
    // Her own shop's name on my contact: no such contact there.
    expect(await repoFor(mona).add(shopB, id, "x")).toEqual({
      ok: false,
      error: "notFound",
    });
    expect((await repoFor(mona).remove(shopA, note.id)).ok).toBe(false);
    expect(await notesOf(ahmed, id)).toHaveLength(1);
  });

  it("nobody writes as someone else, changes the time, or edits a note", async () => {
    const id = await newContact(shopA);
    const add = { shop_id: shopA, contact_id: id, body: "x" };
    for (const forged of [
      { created_by: ahmed.id },
      { created_by_name: "Ahmed Samy" },
      { created_at: "2020-01-01T00:00:00Z" },
    ])
      expect(
        // return=minimal: asking for the row back is refused for another
        // reason (created_by_name can't be read).
        (
          await asUser(
            karim,
            "POST",
            "contact_notes",
            { ...add, ...forged },
            "return=minimal",
          )
        ).status,
      ).toBe(403);
    await repoFor(karim).add(shopA, id, "mine");
    for (const user of [karim, ahmed])
      expect(
        (
          await asUser(
            user,
            "PATCH",
            `contact_notes?contact_id=eq.${id}`,
            { body: "changed" },
            "return=minimal",
          )
        ).status,
      ).toBe(403);
    expect((await notesOf(ahmed, id)).map((n) => n.body)).toEqual(["mine"]);
  });

  it("an empty, untrimmed or very long note is refused", async () => {
    const id = await newContact(shopA);
    const add = (body: string) =>
      asUser(
        karim,
        "POST",
        "contact_notes",
        { shop_id: shopA, contact_id: id, body },
        "return=minimal",
      );
    for (const body of ["", "  ", " x", "x".repeat(301)])
      expect((await add(body)).status, body).toBe(400);
    expect((await add("x".repeat(300))).status).toBe(201);
  });

  it("a cashier sees first names only; an owner, names and emails", async () => {
    const id = await newContact(shopA);
    await repoFor(hoda).add(shopA, id, "hello");
    expect((await notesOf(karim, id))[0]).toMatchObject({
      userName: "Hoda",
      userEmail: null,
    });
    expect((await notesOf(ahmed, id))[0]).toMatchObject({
      userName: "Hoda Adel",
      userEmail: hoda.email,
      userDeleted: false,
    });
    const direct = await asUser(
      karim,
      "GET",
      "contact_notes?select=created_by_name",
    );
    expect(direct.status).toBe(403);
  });

  it("someone removed from the shop can't reach their notes; the notes stay", async () => {
    const left = await createUser(`notes-${run}-left@example.com`, "Nour Ali");
    await asAdmin("POST", "shop_members", {
      shop_id: shopA,
      user_id: left.id,
      role: "cashier",
    });
    const id = await newContact(shopA);
    await repoFor(left).add(shopA, id, "old note");
    const [note] = await notesOf(ahmed, id);
    await asAdmin("DELETE", `shop_members?user_id=eq.${left.id}`);
    expect(await notesOf(left, id)).toEqual([]);
    expect((await repoFor(left).remove(shopA, note.id)).ok).toBe(false);
    await deleteUser(left.id);
    expect((await notesOf(ahmed, id))[0]).toMatchObject({
      body: "old note",
      userName: "Nour Ali",
      userDeleted: true,
    });
    // Nobody's note any more: still not a cashier's to delete.
    expect((await repoFor(karim).remove(shopA, note.id)).ok).toBe(false);
    expect((await repoFor(ahmed).remove(shopA, note.id)).ok).toBe(true);
  });
});
