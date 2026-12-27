import test from "node:test";
import assert from "node:assert/strict";
import { generateAllCombinations, scoreColorHarmony } from "./OutfitCombinationEngine";
import { getShoppingSuggestions, getPersonalizedStyleTips, askStylistQuestion } from "./StyleAdvisor";
import { mergeWithTombstones } from "./SyncMerge";
import { ClothingItem } from "../types/ClothingItem";

const makeItem = (
  id: string,
  category: string,
  subcategory: string,
  color: string[],
  occasion: string[] = ["Casual"],
  season: string[] = ["Spring/Fall"]
): ClothingItem => ({
  id,
  imageUri: "",
  backgroundRemovedImageUri: "",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  category,
  subcategory,
  tags: [],
  color,
  season,
  occasion,
  brand: "",
  purchaseDate: "",
  price: 0,
  processingStatus: { backgroundRemoval: "completed", categorization: "completed" },
});

test("empty wardrobe returns 0 combinations and starter style tip", () => {
  const combos = generateAllCombinations([]);
  assert.equal(combos.length, 0);

  const tips = getPersonalizedStyleTips([]);
  assert.ok(tips.some((t) => t.id === "tip_start"));
});

test("generates all valid Top+Bottom+Footwear and Outerwear combinations", () => {
  const items = [
    makeItem("t1", "Tops", "T-Shirts", ["White"], ["Casual", "Work"]),
    makeItem("t2", "Tops", "Shirts", ["Blue"], ["Work"]),
    makeItem("j1", "Tops", "Jackets & Coats", ["Black"], ["Casual", "Work"]),
    makeItem("b1", "Bottoms", "Jeans", ["Black"], ["Casual", "Work"]),
    makeItem("s1", "Footwear", "Sneakers", ["White"], ["Casual", "Work"]),
  ];

  const all = generateAllCombinations(items);
  // 2 base tops * 1 bottom * 1 shoe = 2 base combos + 2 layered combos with jacket = 4
  assert.equal(all.length, 4);
  assert.ok(all[0].score >= all[all.length - 1].score);
});

test("lockedItemId filters combinations to only include that item", () => {
  const items = [
    makeItem("t1", "Tops", "T-Shirts", ["White"]),
    makeItem("t2", "Tops", "Shirts", ["Blue"]),
    makeItem("b1", "Bottoms", "Jeans", ["Black"]),
    makeItem("s1", "Footwear", "Sneakers", ["White"]),
  ];

  const locked = generateAllCombinations(items, { lockedItemId: "t2" });
  assert.equal(locked.length, 1);
  assert.ok(locked[0].items.some((i) => i.id === "t2"));
});

test("neutral color harmony scores higher than clashing colors", () => {
  const neutralScore = scoreColorHarmony(["Black"], ["White"]);
  const clashScore = scoreColorHarmony(["Red"], ["Green"]);
  assert.ok(neutralScore > clashScore);
});

test("shopping suggestions exclude owned items and compute unlocked combos", () => {
  const items = [
    makeItem("t1", "Tops", "T-Shirts", ["White"]),
    makeItem("b1", "Bottoms", "Jeans", ["Black"]),
    makeItem("s1", "Footwear", "Sneakers", ["White"]),
  ];

  const suggestions = getShoppingSuggestions(items);
  assert.ok(suggestions.length > 0);
  // Should not suggest White T-Shirt or Black Jeans or White Sneakers since user already owns them
  assert.ok(!suggestions.some((s) => s.id === "rec_white_tee"));
  assert.ok(!suggestions.some((s) => s.id === "rec_dark_jeans"));
  assert.ok(!suggestions.some((s) => s.id === "rec_white_sneakers"));
  assert.ok(suggestions.every((s) => s.combosUnlocked >= 1));
});

test("generates outerwear layered combos even when no footwear is added yet", () => {
  const items = [
    makeItem("t1", "Tops", "T-Shirts", ["White"]),
    makeItem("j1", "Tops", "Jackets & Coats", ["Black"]),
    makeItem("b1", "Bottoms", "Jeans", ["Blue"]),
  ];

  const all = generateAllCombinations(items);
  // [t1, b1] and [j1, t1, b1]
  assert.equal(all.length, 2);
});

test("askStylistQuestion works offline without OpenAI key", async () => {
  const items = [
    makeItem("t1", "Tops", "T-Shirts", ["White"]),
    makeItem("b1", "Bottoms", "Jeans", ["Black"]),
    makeItem("s1", "Footwear", "Sneakers", ["White"]),
  ];

  const wearAns = await askStylistQuestion("What should I wear today?", items);
  assert.match(wearAns, /match/i);

  const buyAns = await askStylistQuestion("What should I buy next?", items);
  assert.match(buyAns, /unlocks/i);
});

test("mergeWithTombstones prevents remote-deleted items from being resurrected by another device", () => {
  const local = [
    { ...makeItem("keep", "Tops", "T-Shirts", ["White"]), updatedAt: "2026-01-02T00:00:00.000Z" },
    { ...makeItem("deleted-on-other-phone", "Bottoms", "Jeans", ["Blue"]), updatedAt: "2026-01-01T00:00:00.000Z" },
  ];
  const remote = [
    { ...makeItem("keep", "Tops", "T-Shirts", ["White"]), updatedAt: "2026-01-01T00:00:00.000Z" },
  ];
  const remoteDeleted = [{ id: "deleted-on-other-phone", deletedAt: "2026-01-03T00:00:00.000Z" }];

  const result = mergeWithTombstones(local, remote, remoteDeleted, {});
  assert.deepEqual(result.merged.map((i) => i.id), ["keep"]);
  assert.deepEqual(result.toPush.map((i) => i.id), ["keep"]);
});

test("mergeWithTombstones respects pending offline deletes and schedules flush", () => {
  const local: ClothingItem[] = [];
  const remote = [
    { ...makeItem("offline-deleted", "Tops", "Shirts", ["Black"]), updatedAt: "2026-01-01T00:00:00.000Z" },
    { ...makeItem("other", "Bottoms", "Trousers", ["Beige"]), updatedAt: "2026-01-01T00:00:00.000Z" },
  ];
  const pendingDeletes = { "offline-deleted": "2026-01-02T00:00:00.000Z" };

  const result = mergeWithTombstones(local, remote, [], pendingDeletes);
  assert.deepEqual(result.merged.map((i) => i.id), ["other"]);
  assert.deepEqual(result.toPush, []);
  assert.deepEqual(result.pendingDeleteIdsToFlush, ["offline-deleted"]);
});
