import { ClothingItem } from "../types/ClothingItem";

export interface CombinationFilter {
  occasion?: string; // "All" or specific occasion
  season?: string; // "All" or specific season
  lockedItemId?: string;
  includeOuterwear?: boolean;
  maxResults?: number;
}

export interface OutfitCombination {
  id: string;
  items: ClothingItem[];
  score: number; // 0 - 100
  matchLabel: "10/10 Look" | "Great Match" | "Solid Combo" | "Experimental";
  reason: string;
  occasions: string[];
  seasons: string[];
}

const NEUTRALS = new Set(["Black", "White", "Gray", "Beige", "Brown"]);

const HARMONY_PAIRS: Record<string, string[]> = {
  Black: ["White", "Gray", "Beige", "Blue", "Red", "Orange", "Pink", "Yellow", "Green", "Purple", "Brown"],
  White: ["Black", "Blue", "Beige", "Gray", "Brown", "Green", "Red", "Pink", "Orange", "Yellow", "Purple"],
  Gray: ["Black", "White", "Blue", "Pink", "Red", "Purple", "Beige"],
  Beige: ["White", "Brown", "Black", "Blue", "Green", "Orange", "Red"],
  Brown: ["Beige", "White", "Black", "Blue", "Green", "Orange", "Yellow"],
  Blue: ["White", "Beige", "Gray", "Black", "Brown", "Orange", "Yellow"],
  Green: ["White", "Beige", "Black", "Brown", "Gray", "Yellow"],
  Red: ["Black", "White", "Gray", "Blue", "Beige"],
  Pink: ["White", "Gray", "Black", "Blue", "Beige"],
  Orange: ["White", "Black", "Beige", "Blue", "Brown"],
  Yellow: ["Black", "White", "Blue", "Gray", "Green", "Brown"],
  Purple: ["White", "Black", "Gray", "Beige", "Pink"],
};

const isOuterwear = (item: ClothingItem): boolean =>
  item.category === "Tops" && (item.subcategory === "Jackets & Coats" || item.subcategory === "Suits");

const isBaseTop = (item: ClothingItem): boolean =>
  item.category === "Tops" && !isOuterwear(item);

const isBottom = (item: ClothingItem): boolean => item.category === "Bottoms";
const isDress = (item: ClothingItem): boolean => item.category === "Dresses";
const isFootwear = (item: ClothingItem): boolean => item.category === "Footwear";

export function scoreColorHarmony(colorsA: string[], colorsB: string[]): number {
  const cA = colorsA[0];
  const cB = colorsB[0];
  if (!cA || !cB) return 72;
  if (cA === cB) return NEUTRALS.has(cA) ? 90 : 84; // monochromatic
  if (NEUTRALS.has(cA) && NEUTRALS.has(cB)) return 95;
  if (NEUTRALS.has(cA) || NEUTRALS.has(cB)) return 90;
  if (HARMONY_PAIRS[cA]?.includes(cB) || HARMONY_PAIRS[cB]?.includes(cA)) return 86;
  return 62;
}

function intersectTags(lists: string[][]): string[] {
  const nonEmpty = lists.filter((l) => l.length > 0);
  if (nonEmpty.length === 0) return [];
  return nonEmpty.reduce((acc, curr) => acc.filter((x) => curr.includes(x)));
}

function scoreCombination(items: ClothingItem[]): {
  score: number;
  reason: string;
  occasions: string[];
  seasons: string[];
} {
  let colorTotal = 0;
  let colorPairs = 0;
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      colorTotal += scoreColorHarmony(items[i].color, items[j].color);
      colorPairs++;
    }
  }
  const colorScore = colorPairs > 0 ? colorTotal / colorPairs : 80;

  const sharedOccasions = intersectTags(items.map((i) => i.occasion));
  const sharedSeasons = intersectTags(items.map((i) => i.season));

  let bonus = 0;
  if (sharedOccasions.length > 0) bonus += 6;
  if (sharedSeasons.length > 0) bonus += 4;
  if (items.length >= 4) bonus += 2; // layered look

  const finalScore = Math.min(99, Math.max(45, Math.round(colorScore * 0.9 + bonus)));

  const primaryColors = Array.from(
    new Set(items.map((i) => i.color[0]).filter(Boolean))
  ).slice(0, 3);
  const colorSummary =
    primaryColors.length > 0 ? `${primaryColors.join(" + ")} palette` : "Balanced palette";
  const occasionSummary = sharedOccasions[0] ? `${sharedOccasions[0]} ready` : "Versatile styling";

  return {
    score: finalScore,
    reason: `${colorSummary}, ${occasionSummary}`,
    occasions: sharedOccasions,
    seasons: sharedSeasons,
  };
}

function getMatchLabel(score: number): OutfitCombination["matchLabel"] {
  if (score >= 92) return "10/10 Look";
  if (score >= 83) return "Great Match";
  if (score >= 70) return "Solid Combo";
  return "Experimental";
}

function matchesFilter(item: ClothingItem, filter: CombinationFilter): boolean {
  if (filter.occasion && filter.occasion !== "All") {
    if (item.occasion.length > 0 && !item.occasion.includes(filter.occasion)) {
      return false;
    }
  }
  if (filter.season && filter.season !== "All") {
    if (item.season.length > 0 && !item.season.includes(filter.season)) {
      return false;
    }
  }
  return true;
}

export function generateAllCombinations(
  clothingItems: ClothingItem[],
  filter: CombinationFilter = {}
): OutfitCombination[] {
  const maxResults = filter.maxResults ?? 60;
  const eligible = clothingItems.filter((item) => matchesFilter(item, filter));

  const tops = eligible.filter(isBaseTop);
  const bottoms = eligible.filter(isBottom);
  const dresses = eligible.filter(isDress);
  const footwear = eligible.filter(isFootwear);
  const outerwear = filter.includeOuterwear === false ? [] : eligible.filter(isOuterwear);

  // Fallback if user categorized jackets as Tops without base tops
  const effectiveTops = tops.length > 0 ? tops : eligible.filter((i) => i.category === "Tops");

  const rawCombos: ClothingItem[][] = [];

  // 1. Top + Bottom (+ optional Footwear, + optional Outerwear)
  for (const top of effectiveTops) {
    for (const bottom of bottoms) {
      if (footwear.length > 0) {
        for (const shoe of footwear) {
          rawCombos.push([top, bottom, shoe]);
          for (const outer of outerwear) {
            if (outer.id !== top.id) {
              rawCombos.push([outer, top, bottom, shoe]);
            }
          }
        }
      } else {
        rawCombos.push([top, bottom]);
        for (const outer of outerwear) {
          if (outer.id !== top.id) {
            rawCombos.push([outer, top, bottom]);
          }
        }
      }
    }
  }

  // 2. Dress (+ optional Footwear, + optional Outerwear)
  for (const dress of dresses) {
    if (footwear.length > 0) {
      for (const shoe of footwear) {
        rawCombos.push([dress, shoe]);
        for (const outer of outerwear) {
          rawCombos.push([outer, dress, shoe]);
        }
      }
    } else {
      rawCombos.push([dress]);
    }
  }

  // Apply lockedItemId filter if requested
  const filteredCombos = filter.lockedItemId
    ? rawCombos.filter((combo) => combo.some((item) => item.id === filter.lockedItemId))
    : rawCombos;

  // Deduplicate by sorted item IDs
  const seen = new Set<string>();
  const scored: OutfitCombination[] = [];

  for (const combo of filteredCombos) {
    const key = combo
      .map((i) => i.id)
      .sort()
      .join("|");
    if (seen.has(key)) continue;
    seen.add(key);

    const { score, reason, occasions, seasons } = scoreCombination(combo);
    scored.push({
      id: `combo_${key}`,
      items: combo,
      score,
      matchLabel: getMatchLabel(score),
      reason,
      occasions,
      seasons,
    });
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, maxResults);
}
