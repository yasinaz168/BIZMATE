import { describe, expect, it } from "vitest";
import { buildItemsNote, NOTES_MAX, needsReview, usableValue } from "./draft-view";
import { needsReviewField, readField, unreadField, type ReceiptItem } from "./types";

function item(name: string | null, qty: number | null, total: number | null): ReceiptItem {
  return {
    name: name === null ? unreadField() : readField(name),
    quantity: qty === null ? unreadField() : readField(qty),
    unit_price: unreadField(),
    total: total === null ? unreadField() : needsReviewField(total),
  };
}

describe("draft-view", () => {
  it("usableValue/needsReview mengikuti status field", () => {
    expect(usableValue(readField(5))).toBe(5);
    expect(usableValue(needsReviewField(5))).toBe(5);
    expect(usableValue(unreadField<number>())).toBeNull();
    expect(needsReview(needsReviewField(1))).toBe(true);
    expect(needsReview(readField(1))).toBe(false);
  });

  it("buildItemsNote meringkas item dan melewati item tanpa nama", () => {
    const note = buildItemsNote([item("Gula", 2, 30000), item("Minyak", 1, null), item(null, 1, 5000)]);
    expect(note.startsWith("Rincian nota: 2x Gula (")).toBe(true);
    expect(note).toContain("; Minyak");
    expect(note).not.toContain("5.000");
  });

  it("tanpa item bernama → string kosong", () => {
    expect(buildItemsNote([])).toBe("");
    expect(buildItemsNote([item(null, 1, 1000)])).toBe("");
  });

  it("dipotong ≤ NOTES_MAX dengan penanda item lain", () => {
    const many = Array.from({ length: 80 }, (_, i) => item(`Barang nomor ${i}`, 3, 12345));
    const note = buildItemsNote(many);
    expect(note.length).toBeLessThanOrEqual(NOTES_MAX);
    expect(note).toMatch(/\+\d+ item lain$/);
  });
});
