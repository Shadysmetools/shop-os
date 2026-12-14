import { describe, expect, it } from "vitest";

import type { ContactNoteRepository } from "./contact-note-repository";

// The rules EVERY ContactNoteRepository must follow: the fake (pnpm test)
// and the real database (pnpm test:db) run these same tests.

export type NoteContractSetup = {
  repo: ContactNoteRepository; // acts as an owner of one shop
  shopId: string; // that shop
  /** Adds a new contact (no notes yet) to that shop; returns its id. */
  newContact(): Promise<string>;
  /** A contact of ANOTHER shop that already has one note. */
  otherShopContactId: string;
};

export function contactNoteContract(
  name: string,
  setup: () => NoteContractSetup,
) {
  describe(`${name}: ContactNoteRepository rules`, () => {
    it("adds notes and lists them newest first, as mine", async () => {
      const { repo, shopId, newContact } = setup();
      const id = await newContact();
      expect(await repo.list(shopId, id, 50)).toEqual({
        notes: [],
        more: false,
      });
      expect(await repo.add(shopId, id, "Pays on Thursdays")).toEqual({
        ok: true,
      });
      await repo.add(shopId, id, "بيحب التوصيل يوم الحد");
      const { notes } = await repo.list(shopId, id, 50);
      expect(notes.map((n) => [n.body, n.mine])).toEqual([
        ["بيحب التوصيل يوم الحد", true],
        ["Pays on Thursdays", true],
      ]);
    });

    it("gives the newest `limit` notes, and says if there are more", async () => {
      const { repo, shopId, newContact } = setup();
      const id = await newContact();
      for (const body of ["1", "2", "3"]) await repo.add(shopId, id, body);
      const two = await repo.list(shopId, id, 2);
      expect(two.notes.map((n) => n.body)).toEqual(["3", "2"]);
      expect(two.more).toBe(true);
      const three = await repo.list(shopId, id, 3);
      expect(three.notes).toHaveLength(3);
      expect(three.more).toBe(false);
    });

    it("deletes one note; a second time says it's not there", async () => {
      const { repo, shopId, newContact } = setup();
      const id = await newContact();
      await repo.add(shopId, id, "keep");
      await repo.add(shopId, id, "delete");
      const [note] = (await repo.list(shopId, id, 50)).notes;
      expect(await repo.remove(shopId, note.id)).toEqual({ ok: true });
      expect(await repo.remove(shopId, note.id)).toEqual({
        ok: false,
        error: "noteNotDeleted",
      });
      const { notes } = await repo.list(shopId, id, 50);
      expect(notes.map((n) => n.body)).toEqual(["keep"]);
    });

    it("another shop's contact: no notes, and none can be added", async () => {
      const { repo, shopId, otherShopContactId } = setup();
      for (const id of [otherShopContactId, crypto.randomUUID()]) {
        expect((await repo.list(shopId, id, 50)).notes).toEqual([]);
        expect(await repo.add(shopId, id, "hi")).toEqual({
          ok: false,
          error: "notFound",
        });
      }
    });
  });
}
