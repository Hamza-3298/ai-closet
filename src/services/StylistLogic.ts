import { ClothingItem } from "../types/ClothingItem";
import { UserProfile } from "../types/User";
import {
  OutfitCombination,
  generateAllCombinations,
  scoreColorHarmony,
} from "./OutfitCombinationEngine";
import { WeatherSnapshot } from "./WeatherService";

export interface DetectedFitPiece {
  name: string;
  category: string;
  subcategory: string;
  color: string[];
  styleNotes: string;
  searchQuery: string;
  inCloset: boolean;
  matchedItem?: ClothingItem;
  matchScore: number;
  shopUrl: string;
  pinterestUrl: string;
}

export interface DeconstructedFitResult {
  overallVibe: string;
  pieces: DetectedFitPiece[];
  source: "workers-ai" | "fallback";
}

export interface PinterestOutfitIdea {
  title: string;
  description: string;
  pinterestQuery: string;
  pinterestUrl: string;
}

export interface PinterestBundleResult {
  ideas: PinterestOutfitIdea[];
  completingClosetItems: ClothingItem[];
  source: "workers-ai" | "fallback";
}

export interface PurchaseEvaluationResult {
  detected: {
    name: string;
    category: string;
    subcategory: string;
    color: string[];
    season: string[];
    occasion: string[];
    styleNotes: string;
  };
  duplicates: ClothingItem[];
  matchingItems: ClothingItem[];
  combosUnlocked: number;
  verdict: "Strong Buy" | "Nice Addition" | "Skip (Duplicate)";
  verdictReason: string;
  source: "workers-ai" | "fallback";
}

export interface RateLookSwap {
  targetCategory: string;
  suggestion: string;
  recommendedColor: string;
  closetMatch?: ClothingItem;
}

export interface RateLookResult {
  score: number;
  headline: string;
  strengths: string[];
  improvements: string[];
  swaps: RateLookSwap[];
  source: "workers-ai" | "fallback";
}

export function buildShopSearchUrl(query: string): string {
  return `https://www.google.com/search?tbm=shop&q=${encodeURIComponent(query)}`;
}

export function buildPinterestSearchUrl(query: string): string {
  return `https://www.pinterest.com/search/pins/?q=${encodeURIComponent(query)}`;
}

export function matchDetectedPieceToCloset(
  piece: {
    name: string;
    category: string;
    subcategory: string;
    color: string[];
    styleNotes: string;
    searchQuery: string;
  },
  clothingItems: ClothingItem[]
): DetectedFitPiece {
  let bestItem: ClothingItem | undefined;
  let bestScore = 0;

  for (const item of clothingItems) {
    if (item.category !== piece.category) continue;
    let score = 40;
    if (
      item.subcategory &&
      piece.subcategory &&
      item.subcategory.toLowerCase() === piece.subcategory.toLowerCase()
    ) {
      score += 35;
    }
    const pieceColors = new Set(piece.color.map((c) => c.toLowerCase()));
    const colorMatch = item.color.some((c) => pieceColors.has(c.toLowerCase()));
    if (colorMatch) {
      score += 25;
    }
    if (score > bestScore) {
      bestScore = score;
      bestItem = item;
    }
  }

  const inCloset = bestScore >= 75 && Boolean(bestItem);
  return {
    ...piece,
    inCloset,
    matchedItem: inCloset ? bestItem : undefined,
    matchScore: bestScore,
    shopUrl: buildShopSearchUrl(piece.searchQuery),
    pinterestUrl: buildPinterestSearchUrl(`${piece.searchQuery} outfit`),
  };
}

export function findCompletingClosetItems(
  selectedItems: ClothingItem[],
  allClosetItems: ClothingItem[]
): ClothingItem[] {
  const selectedIds = new Set(selectedItems.map((i) => i.id));
  const selectedCategories = new Set(selectedItems.map((i) => i.category));
  const completing: ClothingItem[] = [];
  const neededCategories = ["Tops", "Bottoms", "Footwear", "Accessories"].filter(
    (cat) => !selectedCategories.has(cat)
  );
  for (const cat of neededCategories) {
    const candidates = allClosetItems.filter((i) => i.category === cat && !selectedIds.has(i.id));
    if (candidates.length === 0) continue;
    let best = candidates[0];
    let bestHarmony = -1;
    for (const c of candidates) {
      const avg =
        selectedItems.reduce((acc, s) => acc + scoreColorHarmony(c.color, s.color), 0) /
        Math.max(1, selectedItems.length);
      if (avg > bestHarmony) {
        bestHarmony = avg;
        best = c;
      }
    }
    completing.push(best);
    if (completing.length >= 2) break;
  }
  return completing;
}

export function buildFallbackPinterestIdeas(
  selectedItems: ClothingItem[],
  aesthetic: string = "Smart Casual"
): PinterestOutfitIdea[] {
  const pieceNames = selectedItems.map(
    (i) => `${i.color[0] || ""} ${i.subcategory || i.category}`.trim()
  );
  const q1 = `${pieceNames.slice(0, 4).join(" ")} ${aesthetic} outfit`.trim();
  const q2 = `${pieceNames.slice(0, 3).join(" ")} street style layering`.trim();
  const q3 = `${pieceNames.slice(0, 2).join(" ")} editorial lookbook`.trim();

  return [
    {
      title: `${aesthetic} Core Formula`,
      description: `Style ${pieceNames.join(" + ")} together with clean proportions and minimal accessories.`,
      pinterestQuery: q1,
      pinterestUrl: buildPinterestSearchUrl(q1),
    },
    {
      title: "Layered Streetwear Spin",
      description: `Add an outer layer or textured knit around ${pieceNames.slice(0, 2).join(" and ")} for extra dimension.`,
      pinterestQuery: q2,
      pinterestUrl: buildPinterestSearchUrl(q2),
    },
    {
      title: "Editorial Tonal Look",
      description: `Keep the color story tight around ${selectedItems[0]?.color[0] || "neutrals"} for an effortless Pinterest silhouette.`,
      pinterestQuery: q3,
      pinterestUrl: buildPinterestSearchUrl(q3),
    },
  ];
}

export function evaluatePurchase(
  detected: PurchaseEvaluationResult["detected"],
  clothingItems: ClothingItem[],
  source: "workers-ai" | "fallback" = "workers-ai"
): PurchaseEvaluationResult {
  const detectedColors = new Set(detected.color.map((c) => c.toLowerCase()));

  const duplicates = clothingItems.filter((item) => {
    if (item.category !== detected.category) return false;
    const sameSub = item.subcategory.toLowerCase() === detected.subcategory.toLowerCase();
    const colorOverlap = item.color.some((c) => detectedColors.has(c.toLowerCase()));
    return sameSub && colorOverlap;
  });

  const matchingItems = clothingItems
    .filter((item) => item.category !== detected.category)
    .map((item) => ({
      item,
      harmony: scoreColorHarmony(item.color, detected.color),
    }))
    .filter((entry) => entry.harmony >= 78)
    .sort((a, b) => b.harmony - a.harmony)
    .slice(0, 6)
    .map((entry) => entry.item);

  const baselineCount = generateAllCombinations(clothingItems, { maxResults: 500 }).length;
  const simulatedItem: ClothingItem = {
    id: "__prospective_purchase__",
    imageUri: "",
    backgroundRemovedImageUri: "",
    createdAt: "",
    updatedAt: "",
    category: detected.category,
    subcategory: detected.subcategory,
    tags: [],
    color: detected.color,
    season: detected.season,
    occasion: detected.occasion,
    brand: "",
    purchaseDate: "",
    price: 0,
    processingStatus: { backgroundRemoval: "completed", categorization: "completed" },
  };
  const nextCount = generateAllCombinations([...clothingItems, simulatedItem], {
    maxResults: 500,
  }).length;
  const combosUnlocked = Math.max(0, nextCount - baselineCount);

  let verdict: PurchaseEvaluationResult["verdict"] = "Nice Addition";
  let verdictReason = `Pairs with ${matchingItems.length} pieces in your closet and unlocks +${combosUnlocked} new outfits.`;

  if (duplicates.length > 0) {
    verdict = "Skip (Duplicate)";
    verdictReason = `You already own ${duplicates.length} very similar ${detected.color[0] || ""} ${detected.subcategory} item(s).`;
  } else if (combosUnlocked >= 3 || matchingItems.length >= 3) {
    verdict = "Strong Buy";
    verdictReason = `High wardrobe multiplier: unlocks +${combosUnlocked} new outfits and harmonizes with ${matchingItems.length} pieces you own.`;
  }

  return {
    detected,
    duplicates,
    matchingItems,
    combosUnlocked,
    verdict,
    verdictReason,
    source,
  };
}

export function matchSwapsToCloset(
  swapSuggestions: Array<{ targetCategory: string; suggestion: string; recommendedColor: string }>,
  clothingItems: ClothingItem[]
): RateLookSwap[] {
  return swapSuggestions.map((s) => {
    const match =
      clothingItems.find(
        (i) =>
          i.category.toLowerCase() === s.targetCategory.toLowerCase() &&
          i.color.some((c) => c.toLowerCase() === s.recommendedColor.toLowerCase())
      ) ||
      clothingItems.find((i) => i.category.toLowerCase() === s.targetCategory.toLowerCase());
    return {
      ...s,
      closetMatch: match,
    };
  });
}

export function getDailyWeatherOutfits(
  clothingItems: ClothingItem[],
  weather: WeatherSnapshot | null,
  occasion: string,
  _profile?: UserProfile | null
): OutfitCombination[] {
  const season = weather?.seasonHint;
  const occCombos = generateAllCombinations(clothingItems, {
    occasion,
    season,
    maxResults: 6,
  });
  if (occCombos.length >= 3) {
    return occCombos.slice(0, 3);
  }
  const fallbackOcc = generateAllCombinations(clothingItems, {
    occasion,
    maxResults: 6,
  });
  if (fallbackOcc.length > 0) {
    return fallbackOcc.slice(0, 3);
  }
  return generateAllCombinations(clothingItems, {
    maxResults: 3,
  });
}
