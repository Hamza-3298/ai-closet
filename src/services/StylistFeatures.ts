import { ClothingItem } from "../types/ClothingItem";
import { UserProfile } from "../types/User";
import {
  cloudAnalyzePurchase,
  cloudDeconstructOutfit,
  cloudGetPinterestIdeas,
  cloudRateLook,
} from "./CloudSync";
import {
  buildFallbackPinterestIdeas,
  buildPinterestSearchUrl,
  DeconstructedFitResult,
  evaluatePurchase,
  findCompletingClosetItems,
  matchDetectedPieceToCloset,
  matchSwapsToCloset,
  PinterestBundleResult,
  PurchaseEvaluationResult,
  RateLookResult,
} from "./StylistLogic";

export * from "./StylistLogic";

export interface CloudAiCredentials {
  cloudApiUrl?: string;
  authToken?: string | null;
}

export async function deconstructOutfit(
  imageUri: string,
  clothingItems: ClothingItem[],
  creds: CloudAiCredentials
): Promise<DeconstructedFitResult> {
  if (creds.cloudApiUrl && creds.authToken) {
    const res = await cloudDeconstructOutfit(creds.cloudApiUrl, creds.authToken, imageUri);
    if (res.ok && res.data?.pieces) {
      return {
        overallVibe: res.data.overallVibe || "Styled Outfit Breakdown",
        pieces: res.data.pieces.map((p) => matchDetectedPieceToCloset(p, clothingItems)),
        source: res.data.source || "workers-ai",
      };
    }
  }

  const fallbackPieces = [
    {
      name: "Heavyweight Crewneck Top",
      category: "Tops",
      subcategory: "T-Shirts",
      color: ["White"],
      styleNotes: "Clean neutral base layer",
      searchQuery: "heavyweight white crewneck t-shirt",
    },
    {
      name: "Relaxed Tailored Trousers",
      category: "Bottoms",
      subcategory: "Trousers",
      color: ["Black"],
      styleNotes: "Full-length drape",
      searchQuery: "black relaxed tailored trousers",
    },
    {
      name: "Minimalist Low-Top Sneakers",
      category: "Footwear",
      subcategory: "Sneakers",
      color: ["White"],
      styleNotes: "Clean leather finish",
      searchQuery: "minimalist white leather sneakers",
    },
  ];

  return {
    overallVibe: "Smart Casual Layered Fit (Offline Preview)",
    pieces: fallbackPieces.map((p) => matchDetectedPieceToCloset(p, clothingItems)),
    source: "fallback",
  };
}

export async function buildPinterestOutfitBundle(
  selectedItems: ClothingItem[],
  allClosetItems: ClothingItem[],
  profile: UserProfile | null | undefined,
  creds: CloudAiCredentials
): Promise<PinterestBundleResult> {
  const aesthetic = profile?.aesthetic || "Smart Casual";
  const completingClosetItems = findCompletingClosetItems(selectedItems, allClosetItems);

  if (creds.cloudApiUrl && creds.authToken) {
    const res = await cloudGetPinterestIdeas(
      creds.cloudApiUrl,
      creds.authToken,
      selectedItems.map((i) => ({
        category: i.category,
        subcategory: i.subcategory,
        color: i.color,
      })),
      aesthetic
    );
    if (res.ok && res.data?.ideas?.length) {
      return {
        ideas: res.data.ideas.map((idea) => ({
          ...idea,
          pinterestUrl: buildPinterestSearchUrl(idea.pinterestQuery),
        })),
        completingClosetItems,
        source: res.data.source || "workers-ai",
      };
    }
  }

  return {
    ideas: buildFallbackPinterestIdeas(selectedItems, aesthetic),
    completingClosetItems,
    source: "fallback",
  };
}

export async function analyzeAndEvaluatePurchase(
  imageUri: string,
  clothingItems: ClothingItem[],
  creds: CloudAiCredentials
): Promise<PurchaseEvaluationResult> {
  if (creds.cloudApiUrl && creds.authToken) {
    const res = await cloudAnalyzePurchase(creds.cloudApiUrl, creds.authToken, imageUri);
    if (res.ok && res.data?.category) {
      return evaluatePurchase(
        {
          name: res.data.name,
          category: res.data.category,
          subcategory: res.data.subcategory,
          color: res.data.color,
          season: res.data.season,
          occasion: res.data.occasion,
          styleNotes: res.data.styleNotes,
        },
        clothingItems,
        res.data.source || "workers-ai"
      );
    }
  }

  return evaluatePurchase(
    {
      name: "Neutral Knit / Top",
      category: "Tops",
      subcategory: "Sweaters/Knits",
      color: ["Beige"],
      season: ["Spring/Fall", "Winter"],
      occasion: ["Casual", "Work"],
      styleNotes: "Offline fallback estimate",
    },
    clothingItems,
    "fallback"
  );
}

export async function rateMyLook(
  imageUri: string,
  clothingItems: ClothingItem[],
  context: { occasion?: string; aesthetic?: string; weatherSummary?: string },
  creds: CloudAiCredentials
): Promise<RateLookResult> {
  let raw: {
    score: number;
    headline: string;
    strengths: string[];
    improvements: string[];
    swapSuggestions: Array<{
      targetCategory: string;
      suggestion: string;
      recommendedColor: string;
    }>;
    source: "workers-ai" | "fallback";
  } | null = null;

  if (creds.cloudApiUrl && creds.authToken) {
    const res = await cloudRateLook(creds.cloudApiUrl, creds.authToken, imageUri, context);
    if (res.ok && res.data) {
      raw = res.data;
    }
  }

  if (!raw) {
    raw = {
      score: 7.8,
      headline: "Solid silhouette with easy upgrade potential",
      strengths: [
        "Clean proportions suited to your daily plan.",
        "Balanced neutral base makes layering effortless.",
      ],
      improvements: [
        "Add a contrasting outer layer or sharper footwear to elevate the finish.",
      ],
      swapSuggestions: [
        {
          targetCategory: "Footwear",
          suggestion: "Swap in crisp sneakers or leather boots from your closet.",
          recommendedColor: "White",
        },
        {
          targetCategory: "Tops",
          suggestion: "Layer a structured jacket or overshirt.",
          recommendedColor: "Black",
        },
      ],
      source: "fallback",
    };
  }

  return {
    score: raw.score,
    headline: raw.headline,
    strengths: raw.strengths,
    improvements: raw.improvements,
    swaps: matchSwapsToCloset(raw.swapSuggestions, clothingItems),
    source: raw.source,
  };
}
