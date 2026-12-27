import { ClothingItem } from "../types/ClothingItem";
import { UserProfile } from "../types/User";
import { generateAllCombinations } from "./OutfitCombinationEngine";

export interface ShoppingSuggestion {
  id: string;
  title: string;
  category: string;
  subcategory: string;
  recommendedColor: string;
  whyBuy: string;
  combosUnlocked: number;
  searchQuery: string;
  priority: "Essential" | "High Impact" | "Style Upgrade";
}

export interface StyleTip {
  id: string;
  title: string;
  detail: string;
  tag: string;
}

const ESSENTIAL_CANDIDATES: Array<{
  id: string;
  title: string;
  category: string;
  subcategory: string;
  color: string;
  occasion: string[];
  season: string[];
  why: string;
  priority: ShoppingSuggestion["priority"];
}> = [
  {
    id: "rec_white_tee",
    title: "Crisp Heavyweight White T-Shirt",
    category: "Tops",
    subcategory: "T-Shirts",
    color: "White",
    occasion: ["Casual", "Work"],
    season: ["Spring/Fall", "Summer"],
    why: "The ultimate base layer. Pairs cleanly with every pair of jeans, trousers, and jackets.",
    priority: "Essential",
  },
  {
    id: "rec_dark_jeans",
    title: "Tailored Dark Indigo or Black Jeans",
    category: "Bottoms",
    subcategory: "Jeans",
    color: "Black",
    occasion: ["Casual", "Work", "Party"],
    season: ["Spring/Fall", "Winter"],
    why: "Elevates casual tees instantly and anchors smart-casual evenings.",
    priority: "Essential",
  },
  {
    id: "rec_white_sneakers",
    title: "Minimalist White Leather Sneakers",
    category: "Footwear",
    subcategory: "Sneakers",
    color: "White",
    occasion: ["Casual", "Work"],
    season: ["Spring/Fall", "Summer"],
    why: "Matches 95% of your wardrobe and keeps silhouettes clean and modern.",
    priority: "Essential",
  },
  {
    id: "rec_beige_chinos",
    title: "Relaxed Beige / Stone Chinos",
    category: "Bottoms",
    subcategory: "Trousers",
    color: "Beige",
    occasion: ["Work", "Casual"],
    season: ["Spring/Fall", "Summer"],
    why: "Breaks up dark-heavy closets and adds effortless daytime polish.",
    priority: "High Impact",
  },
  {
    id: "rec_navy_blazer",
    title: "Unstructured Navy or Charcoal Jacket",
    category: "Tops",
    subcategory: "Jackets & Coats",
    color: "Blue",
    occasion: ["Work", "Formal", "Party"],
    season: ["Spring/Fall", "Winter"],
    why: "Turns a simple tee and jeans into a sharp 10/10 dinner or office look.",
    priority: "High Impact",
  },
  {
    id: "rec_oxford_shirt",
    title: "Light Blue Oxford Button-Down",
    category: "Tops",
    subcategory: "Shirts",
    color: "Blue",
    occasion: ["Work", "Casual", "Formal"],
    season: ["Spring/Fall", "Summer"],
    why: "Works tucked for formal days or open over a white tee for weekend style.",
    priority: "High Impact",
  },
  {
    id: "rec_chelsea_boots",
    title: "Sleek Black or Brown Boots",
    category: "Footwear",
    subcategory: "Boots",
    color: "Brown",
    occasion: ["Work", "Party", "Formal"],
    season: ["Spring/Fall", "Winter"],
    why: "Adds instant structure and height to fall/winter outfits.",
    priority: "Style Upgrade",
  },
];

export function getShoppingSuggestions(
  clothingItems: ClothingItem[],
  profile?: UserProfile | null
): ShoppingSuggestion[] {
  const baselineCount = generateAllCombinations(clothingItems, { maxResults: 500 }).length;

  const suggestions: ShoppingSuggestion[] = [];
  for (const candidate of ESSENTIAL_CANDIDATES) {
    // Check if user already owns a very similar item
    const alreadyOwns = clothingItems.some(
      (item) =>
        item.category === candidate.category &&
        item.subcategory === candidate.subcategory &&
        item.color.includes(candidate.color)
    );
    if (alreadyOwns) continue;

    // Simulate adding this item to see how many new combos it unlocks
    const simulatedItem: ClothingItem = {
      id: candidate.id,
      imageUri: "",
      backgroundRemovedImageUri: "",
      createdAt: "",
      updatedAt: "",
      category: candidate.category,
      subcategory: candidate.subcategory,
      tags: [],
      color: [candidate.color],
      season: candidate.season,
      occasion: candidate.occasion,
      brand: "",
      purchaseDate: "",
      price: 0,
      processingStatus: { backgroundRemoval: "completed", categorization: "completed" },
    };

    const newCount = generateAllCombinations([...clothingItems, simulatedItem], {
      maxResults: 500,
    }).length;
    const unlocked = Math.max(0, newCount - baselineCount);

    const budgetHint =
      profile?.budgetTier === "Premium"
        ? "designer "
        : profile?.budgetTier === "Budget"
        ? "affordable "
        : "";

    suggestions.push({
      id: candidate.id,
      title: candidate.title,
      category: candidate.category,
      subcategory: candidate.subcategory,
      recommendedColor: candidate.color,
      whyBuy: candidate.why,
      combosUnlocked: unlocked,
      searchQuery: `${budgetHint}${candidate.color} ${candidate.title}`,
      priority: candidate.priority,
    });
  }

  suggestions.sort((a, b) => b.combosUnlocked - a.combosUnlocked);
  return suggestions.slice(0, 6);
}

export function getPersonalizedStyleTips(
  clothingItems: ClothingItem[],
  profile?: UserProfile | null
): StyleTip[] {
  const tips: StyleTip[] = [];
  const topsCount = clothingItems.filter((i) => i.category === "Tops").length;
  const bottomsCount = clothingItems.filter((i) => i.category === "Bottoms").length;
  const shoesCount = clothingItems.filter((i) => i.category === "Footwear").length;

  if (clothingItems.length === 0) {
    tips.push({
      id: "tip_start",
      title: "Start With 5 Core Pieces",
      detail:
        "Add 2 tops, 2 bottoms, and 1 pair of everyday shoes first. The app will automatically straighten them onto white studio backgrounds and map out your first outfits.",
      tag: "Getting Started",
    });
  } else {
    if (topsCount > bottomsCount * 2 && bottomsCount > 0) {
      tips.push({
        id: "tip_ratio",
        title: "Balance Your Top-to-Bottom Ratio",
        detail: `You have ${topsCount} tops and ${bottomsCount} bottoms. Adding 1 versatile pair of trousers or jeans will multiply your daily looks faster than buying another shirt.`,
        tag: "Wardrobe Math",
      });
    }
    if (shoesCount === 0) {
      tips.push({
        id: "tip_shoes",
        title: "Add Your Everyday Shoes",
        detail: "Shoes anchor the formality of every outfit. Snap a quick photo of your go-to sneakers or boots to unlock complete head-to-toe combinations.",
        tag: "Missing Anchor",
      });
    }
  }

  tips.push(
    {
      id: "tip_3color",
      title: "The 3-Color Rule",
      detail:
        "For an effortless 10/10 silhouette, limit each outfit to at most 3 colors: 1 base neutral, 1 secondary neutral, and 1 subtle accent.",
      tag: "Color Theory",
    },
    {
      id: "tip_thirds",
      title: "Rule of Thirds Proportion",
      detail:
        "Avoid splitting your body 50/50. A French tuck, cropped jacket, or high-waisted trouser creates a 1/3 to 2/3 visual proportion that looks intentionally styled.",
      tag: "Fit & Proportion",
    },
    {
      id: "tip_aesthetic",
      title: `${profile?.aesthetic || "Smart Casual"} Signature`,
      detail: `Match your ${profile?.preferredFit || "Regular"} fit preference with clean textures: pair matte cotton tees with structured denim or wool-blend trousers.`,
      tag: "Your Aesthetic",
    }
  );

  return tips;
}

export async function askStylistQuestion(
  question: string,
  clothingItems: ClothingItem[],
  profile?: UserProfile | null
): Promise<string> {
  const openAiKey = process.env.EXPO_PUBLIC_OPENAI_KEY;
  const combos = generateAllCombinations(clothingItems, { maxResults: 5 });
  const gaps = getShoppingSuggestions(clothingItems, profile);

  if (openAiKey) {
    try {
      const closetSummary = clothingItems
        .slice(0, 30)
        .map((i) => `${i.color.join("/")} ${i.subcategory || i.category} (${i.occasion.join(", ")})`)
        .join("; ");
      const res = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${openAiKey}`,
        },
        body: JSON.stringify({
          model: "gpt-4o-mini",
          messages: [
            {
              role: "system",
              content: `You are a sharp, friendly personal fashion stylist for an iPhone wardrobe app. User aesthetic: ${
                profile?.aesthetic || "Smart Casual"
              }, preferred fit: ${profile?.preferredFit || "Regular"}. Their current closet: ${
                closetSummary || "Empty closet so far"
              }. Keep advice concrete, concise, and actionable.`,
            },
            { role: "user", content: question },
          ],
          max_tokens: 260,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        const text = data.choices?.[0]?.message?.content;
        if (text) return text.trim();
      }
    } catch {
      // Fall back to local stylist intelligence below
    }
  }

  const q = question.toLowerCase();
  if (q.includes("buy") || q.includes("shop") || q.includes("missing") || q.includes("need")) {
    if (gaps.length === 0) {
      return "Your core wardrobe is already super well-rounded! Focus on upgrading textures (like a merino knit or structured overshirt) or adding a statement watch/belt.";
    }
    const topGap = gaps[0];
    return `Your #1 highest-impact buy right now is a ${topGap.title} (${topGap.recommendedColor}). It unlocks +${topGap.combosUnlocked} new outfit combinations with what you already own. ${topGap.whyBuy}`;
  }

  if (q.includes("wear") || q.includes("today") || q.includes("outfit") || q.includes("date") || q.includes("work")) {
    if (combos.length > 0) {
      const best = combos[0];
      const names = best.items.map((i) => `${i.color[0] || ""} ${i.subcategory || i.category}`.trim()).join(" + ");
      return `Top recommendation (${best.score}% match): Pair ${names}. Why it works: ${best.reason}. Head to Outfits -> All Combos to save or try it on!`;
    }
    return "Add at least 1 top, 1 bottom, and 1 pair of shoes to your Closet first, and I will generate your highest-scoring outfits right away.";
  }

  return `For a ${profile?.aesthetic || "Smart Casual"} look (${profile?.preferredFit || "Regular"} fit): anchor your outfit with 2 neutrals (Black, White, Beige, or Navy), keep your silhouette balanced using the 1/3-2/3 rule, and finish with clean footwear. Right now you have ${clothingItems.length} pieces and ${combos.length > 0 ? `${combos[0].score}% top outfit synergy` : "room to add core pieces"}.`;
}
