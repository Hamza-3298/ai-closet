import { isPngBytes, processPngToWhiteStudio, refineBytesToWhiteStudio } from "./studio";

export interface WorkersAiBinding {
  run(model: string, input: Record<string, unknown>): Promise<unknown>;
}

const VISION_MODEL = "@cf/meta/llama-4-scout-17b-16e-instruct";
const TEXT_MODEL = "@cf/meta/llama-3.1-8b-instruct";

const VALID_CATEGORIES: Record<string, string[]> = {
  Tops: [
    "T-Shirts",
    "Polo Shirts",
    "Shirts",
    "Sweaters/Knits",
    "Sweatshirts",
    "Jackets & Coats",
    "Sleeveless Tops",
    "Suits",
    "Other Tops",
  ],
  Bottoms: ["Jeans", "Trousers", "Leggings", "Sweatpants", "Shorts", "Skirts", "Other Bottoms"],
  Dresses: ["Casual Dresses", "Formal Dresses", "Sundresses", "Other Dresses"],
  Footwear: ["Sneakers", "Boots", "Heels", "Flats", "Other Shoes"],
  Bags: ["Handbags", "Totes", "Backpacks", "Crossbody Bags", "Other Bags"],
  Accessories: [
    "Hats",
    "Watches",
    "Undergarments",
    "Socks",
    "Belts",
    "Ties/Bowties",
    "Glasses",
    "Hair Accessories",
    "Other Accessories",
  ],
  Jewelry: ["Bracelets/Bangles", "Rings", "Necklaces", "Earrings", "Other Jewelry"],
};

const VALID_COLORS = [
  "Black",
  "White",
  "Gray",
  "Blue",
  "Pink",
  "Beige",
  "Brown",
  "Orange",
  "Red",
  "Yellow",
  "Purple",
  "Green",
];

const VALID_SEASONS = ["Spring/Fall", "Summer", "Winter"];
const VALID_OCCASIONS = ["Casual", "Work", "Sports", "Formal", "Party"];

export function uint8ToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function extractJsonObject<T = Record<string, unknown>>(raw: unknown): T | null {
  if (!raw) return null;
  if (typeof raw === "object" && !Array.isArray(raw)) {
    const obj = raw as Record<string, unknown>;
    if (typeof obj.response === "string") {
      return extractJsonObject<T>(obj.response);
    }
    if (obj.response && typeof obj.response === "object" && !Array.isArray(obj.response)) {
      return obj.response as T;
    }
    if (Array.isArray(obj.choices) && obj.choices.length > 0) {
      const first = obj.choices[0] as { message?: { content?: unknown } } | undefined;
      if (typeof first?.message?.content === "string") {
        return extractJsonObject<T>(first.message.content);
      }
    }
    return obj as T;
  }
  const text = String(raw);
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1] : text;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(candidate.slice(start, end + 1)) as T;
  } catch {
    return null;
  }
}

function normalizeCategory(rawCat: unknown, rawSub: unknown): { category: string; subcategory: string } {
  const catStr = String(rawCat || "").trim();
  const matchedCat =
    Object.keys(VALID_CATEGORIES).find((c) => c.toLowerCase() === catStr.toLowerCase()) || "Tops";
  const subs = VALID_CATEGORIES[matchedCat];
  const subStr = String(rawSub || "").trim();
  const matchedSub =
    subs.find((s) => s.toLowerCase() === subStr.toLowerCase()) ||
    subs.find((s) => subStr && s.toLowerCase().includes(subStr.toLowerCase())) ||
    subs[0];
  return { category: matchedCat, subcategory: matchedSub };
}

function normalizeList(raw: unknown, allowed: string[], fallback: string[]): string[] {
  const arr = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(",") : [];
  const mapped: string[] = [];
  for (const item of arr) {
    const s = String(item).trim().toLowerCase();
    const match = allowed.find((a) => a.toLowerCase() === s || s.includes(a.toLowerCase()));
    if (match && !mapped.includes(match)) mapped.push(match);
  }
  return mapped.length > 0 ? mapped : fallback;
}

export async function refineImageInCloud(
  _ai: WorkersAiBinding | undefined,
  imageBytes: Uint8Array,
  contentType: string,
  options: { autoStraighten?: boolean; whiteBg?: boolean; size?: number; falApiKey?: string }
): Promise<
  | {
      ok: true;
      pngBytes: Uint8Array;
      straightenAngleDeg: number;
      mode: "cloud-studio" | "cloud-fal";
    }
  | { ok: false; error: string }
> {
  const base64Uri = `data:${contentType};base64,${uint8ToBase64(imageBytes)}`;
  let falError: string | undefined;

  // 1. Optional neural BiRefNet cutout if FAL_API_KEY secret is configured on the Worker
  if (options.falApiKey) {
    try {
      const falRes = await fetch("https://queue.fal.run/fal-ai/birefnet/v2", {
        method: "POST",
        headers: {
          Authorization: `Key ${options.falApiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          image_url: base64Uri,
          model: "General Use (Light)",
          operating_resolution: "1024x1024",
          output_format: "png",
          refine_foreground: true,
        }),
      });
      if (falRes.ok) {
        const { status_url, response_url } = (await falRes.json()) as {
          status_url?: string;
          response_url?: string;
        };
        if (status_url && response_url) {
          let status = "";
          let polls = 0;
          while (status !== "COMPLETED" && polls < 35) {
            await new Promise((r) => setTimeout(r, 300));
            polls++;
            const sRes = await fetch(status_url, {
              headers: { Authorization: `Key ${options.falApiKey}` },
            });
            if (!sRes.ok) break;
            const sData = (await sRes.json()) as { status?: string };
            status = sData.status || "";
            if (status === "FAILED" || status === "CANCELLED") break;
          }
          if (status === "COMPLETED") {
            const rRes = await fetch(response_url, {
              headers: { Authorization: `Key ${options.falApiKey}` },
            });
            if (rRes.ok) {
              const rData = (await rRes.json()) as { image?: { url?: string } };
              if (rData.image?.url) {
                const imgRes = await fetch(rData.image.url);
                if (imgRes.ok) {
                  const buf = new Uint8Array(await imgRes.arrayBuffer());
                  if (isPngBytes(buf)) {
                    const studio = await processPngToWhiteStudio(buf, {
                      autoStraighten: options.autoStraighten !== false,
                      whiteBg: options.whiteBg !== false,
                      size: options.size ?? 768,
                    });
                    return {
                      ok: true,
                      pngBytes: studio.pngBytes,
                      straightenAngleDeg: studio.straightenAngleDeg,
                      mode: "cloud-fal",
                    };
                  }
                }
              }
            }
          }
        }
      }
    } catch (err) {
      falError = err instanceof Error ? err.message : "Cloud fal.ai refinement failed.";
    }
  }

  // 2. Primary built-in Cloudflare Worker Studio processor (PNG + JPEG decode, foreground cutout, straighten, #FFFFFF)
  try {
    const studio = await refineBytesToWhiteStudio(imageBytes, {
      autoStraighten: options.autoStraighten !== false,
      whiteBg: options.whiteBg !== false,
      size: options.size ?? 768,
    });
    return {
      ok: true,
      pngBytes: studio.pngBytes,
      straightenAngleDeg: studio.straightenAngleDeg,
      mode: "cloud-studio",
    };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : falError || "Failed to refine image onto white studio canvas.",
    };
  }
}

export async function categorizeWithWorkersAi(
  ai: WorkersAiBinding | undefined,
  dataUri: string,
  hintedColors: string[] = []
): Promise<{
  category: string;
  subcategory: string;
  color: string[];
  season: string[];
  occasion: string[];
  source: "workers-ai" | "fallback";
}> {
  const fallbackColors = normalizeList(hintedColors, VALID_COLORS, ["Black"]);
  const fallback = {
    category: "Tops",
    subcategory: "T-Shirts",
    color: fallbackColors,
    season: ["Spring/Fall", "Summer"],
    occasion: ["Casual"],
    source: "fallback" as const,
  };

  if (!ai) return fallback;

  const catalogText = Object.entries(VALID_CATEGORIES)
    .map(([c, subs]) => `${c}: [${subs.join(", ")}]`)
    .join("; ");

  const prompt = `Analyze this clothing item photo and return ONLY valid JSON with keys: category, subcategory, color, season, occasion.
Valid categories and subcategories: ${catalogText}.
Valid colors (array of 1-2): ${VALID_COLORS.join(", ")}.
Valid seasons (array of 1-3): ${VALID_SEASONS.join(", ")}.
Valid occasions (array of 1-3): ${VALID_OCCASIONS.join(", ")}.
Example: {"category":"Tops","subcategory":"Sweaters/Knits","color":["Beige"],"season":["Spring/Fall","Winter"],"occasion":["Casual","Work"]}`;

  try {
    const res = await ai.run(VISION_MODEL, {
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: prompt },
            { type: "image_url", image_url: { url: dataUri } },
          ],
        },
      ],
      max_tokens: 300,
    });
    const parsed = extractJsonObject<Record<string, unknown>>(res);
    if (!parsed) return fallback;

    const { category, subcategory } = normalizeCategory(parsed.category, parsed.subcategory);
    return {
      category,
      subcategory,
      color: normalizeList(parsed.color, VALID_COLORS, fallbackColors),
      season: normalizeList(parsed.season, VALID_SEASONS, ["Spring/Fall"]),
      occasion: normalizeList(parsed.occasion, VALID_OCCASIONS, ["Casual"]),
      source: "workers-ai",
    };
  } catch {
    return fallback;
  }
}

export interface DeconstructedPiece {
  name: string;
  category: string;
  subcategory: string;
  color: string[];
  styleNotes: string;
  searchQuery: string;
}

export async function deconstructOutfitWithWorkersAi(
  ai: WorkersAiBinding | undefined,
  dataUri: string
): Promise<{
  overallVibe: string;
  pieces: DeconstructedPiece[];
  source: "workers-ai" | "fallback";
}> {
  const fallback = {
    overallVibe: "Smart Casual Layered Fit",
    pieces: [
      {
        name: "Relaxed Crewneck Top",
        category: "Tops",
        subcategory: "T-Shirts",
        color: ["White"],
        styleNotes: "Clean neutral base layer",
        searchQuery: "heavyweight white crewneck t-shirt",
      },
      {
        name: "Tailored Trousers",
        category: "Bottoms",
        subcategory: "Trousers",
        color: ["Black"],
        styleNotes: "Structured everyday silhouette",
        searchQuery: "black relaxed tailored trousers",
      },
      {
        name: "Minimalist Sneakers",
        category: "Footwear",
        subcategory: "Sneakers",
        color: ["White"],
        styleNotes: "Low-top leather finish",
        searchQuery: "minimalist white leather sneakers",
      },
    ],
    source: "fallback" as const,
  };

  if (!ai) return fallback;

  const catalogText = Object.entries(VALID_CATEGORIES)
    .map(([c, subs]) => `${c}: [${subs.join(", ")}]`)
    .join("; ");

  const prompt = `Reverse-engineer every visible clothing item and accessory in this full-outfit photo (e.g. shoes, sunglasses, pants, shirt, sweater, jacket, bag, watch).
Return ONLY valid JSON:
{"overallVibe":"short vibe title","pieces":[{"name":"item title","category":"...","subcategory":"...","color":["..."],"styleNotes":"fit/material note","searchQuery":"shopping search query"}]}
Valid categories and subcategories: ${catalogText}.
Valid colors: ${VALID_COLORS.join(", ")}.`;

  try {
    const res = await ai.run(VISION_MODEL, {
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: prompt },
            { type: "image_url", image_url: { url: dataUri } },
          ],
        },
      ],
      max_tokens: 650,
    });
    const parsed = extractJsonObject<{ overallVibe?: string; pieces?: unknown[] }>(res);
    if (!parsed || !Array.isArray(parsed.pieces) || parsed.pieces.length === 0) {
      return fallback;
    }

    const pieces: DeconstructedPiece[] = parsed.pieces.slice(0, 10).map((raw) => {
      const p = (raw || {}) as Record<string, unknown>;
      const { category, subcategory } = normalizeCategory(p.category, p.subcategory);
      const color = normalizeList(p.color, VALID_COLORS, ["Black"]);
      const name = String(p.name || `${color[0]} ${subcategory}`).trim();
      const styleNotes = String(p.styleNotes || "Versatile wardrobe piece").trim();
      const searchQuery = String(p.searchQuery || `${color[0]} ${name}`).trim();
      return { name, category, subcategory, color, styleNotes, searchQuery };
    });

    return {
      overallVibe: String(parsed.overallVibe || "Styled Outfit Breakdown").trim(),
      pieces,
      source: "workers-ai",
    };
  } catch {
    return fallback;
  }
}

export async function rateLookWithWorkersAi(
  ai: WorkersAiBinding | undefined,
  dataUri: string,
  context: { occasion?: string; aesthetic?: string; weatherSummary?: string }
): Promise<{
  score: number;
  headline: string;
  strengths: string[];
  improvements: string[];
  swapSuggestions: Array<{ targetCategory: string; suggestion: string; recommendedColor: string }>;
  source: "workers-ai" | "fallback";
}> {
  const fallback = {
    score: 7.5,
    headline: "Clean foundation with room for sharper contrast",
    strengths: [
      "Balanced silhouette that fits your everyday rotation.",
      "Cohesive neutral palette that is easy to layer.",
    ],
    improvements: [
      "Add a structured outer layer or textured knit for visual depth.",
      "Anchor the look with clean footwear or a minimal accessory.",
    ],
    swapSuggestions: [
      {
        targetCategory: "Footwear",
        suggestion: "Swap in crisp white sneakers or dark boots to sharpen the base.",
        recommendedColor: "White",
      },
      {
        targetCategory: "Tops",
        suggestion: "Layer a lightweight overshirt or jacket for 1/3-2/3 proportion.",
        recommendedColor: "Black",
      },
    ],
    source: "fallback" as const,
  };

  if (!ai) return fallback;

  const prompt = `You are an editorial personal stylist. Rate this outfit photo on a 1-10 scale (decimals like 8.5 allowed).
Context: Occasion=${context.occasion || "Casual"}, User Aesthetic=${context.aesthetic || "Smart Casual"}, Weather=${context.weatherSummary || "Mild"}.
Return ONLY valid JSON:
{"score":8.5,"headline":"short editorial verdict","strengths":["point 1","point 2"],"improvements":["point 1","point 2"],"swapSuggestions":[{"targetCategory":"Tops|Bottoms|Footwear|Accessories","suggestion":"specific swap idea","recommendedColor":"Black|White|Beige|Blue|Brown"}]}
Valid categories for targetCategory: Tops, Bottoms, Footwear, Accessories, Bags.`;

  try {
    const res = await ai.run(VISION_MODEL, {
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: prompt },
            { type: "image_url", image_url: { url: dataUri } },
          ],
        },
      ],
      max_tokens: 500,
    });
    const parsed = extractJsonObject<Record<string, unknown>>(res);
    if (!parsed || typeof parsed.score !== "number") return fallback;

    const score = Math.min(10, Math.max(1, Math.round(parsed.score * 10) / 10));
    const strengths = Array.isArray(parsed.strengths)
      ? parsed.strengths.map((s) => String(s)).slice(0, 4)
      : fallback.strengths;
    const improvements = Array.isArray(parsed.improvements)
      ? parsed.improvements.map((s) => String(s)).slice(0, 4)
      : fallback.improvements;
    const swapSuggestions = Array.isArray(parsed.swapSuggestions)
      ? parsed.swapSuggestions.slice(0, 3).map((raw) => {
          const item = (raw || {}) as Record<string, unknown>;
          return {
            targetCategory: String(item.targetCategory || "Footwear"),
            suggestion: String(item.suggestion || "Try a cleaner neutral anchor."),
            recommendedColor: normalizeList([item.recommendedColor], VALID_COLORS, ["Black"])[0],
          };
        })
      : fallback.swapSuggestions;

    return {
      score,
      headline: String(parsed.headline || fallback.headline),
      strengths,
      improvements,
      swapSuggestions,
      source: "workers-ai",
    };
  } catch {
    return fallback;
  }
}

export async function analyzePurchaseWithWorkersAi(
  ai: WorkersAiBinding | undefined,
  dataUri: string
): Promise<{
  name: string;
  category: string;
  subcategory: string;
  color: string[];
  season: string[];
  occasion: string[];
  styleNotes: string;
  source: "workers-ai" | "fallback";
}> {
  const cat = await categorizeWithWorkersAi(ai, dataUri);
  return {
    name: `${cat.color[0] || ""} ${cat.subcategory}`.trim(),
    category: cat.category,
    subcategory: cat.subcategory,
    color: cat.color,
    season: cat.season,
    occasion: cat.occasion,
    styleNotes: "Evaluated against your current closet for duplicates and outfit synergy.",
    source: cat.source,
  };
}

export async function pinterestIdeasWithWorkersAi(
  ai: WorkersAiBinding | undefined,
  items: Array<{ category: string; subcategory: string; color: string[] }>,
  aesthetic: string = "Smart Casual"
): Promise<{
  ideas: Array<{ title: string; description: string; pinterestQuery: string }>;
  source: "workers-ai" | "fallback";
}> {
  const pieceDescriptions = items.map(
    (i) => `${(i.color && i.color[0]) || ""} ${i.subcategory || i.category}`.trim()
  );
  const baseQuery = `${pieceDescriptions.slice(0, 4).join(" ")} ${aesthetic} outfit`.trim();
  const fallback = {
    ideas: [
      {
        title: "Core Capsule Pairing",
        description: `Build a clean ${aesthetic} look around ${pieceDescriptions.join(", ")}. Keep proportions balanced with a neat tuck or cropped layer.`,
        pinterestQuery: baseQuery,
      },
      {
        title: "Layered Street & Editorial",
        description: `Add texture contrast (denim, knitwear, or structured outerwear) to elevate ${pieceDescriptions.slice(0, 2).join(" and ")}.`,
        pinterestQuery: `${pieceDescriptions.slice(0, 3).join(" ")} layering outfit ideas`,
      },
      {
        title: "Minimalist Monochrome Spin",
        description: `Pair these selected pieces with tonal neutrals and understated accessories for an effortless Pinterest-ready silhouette.`,
        pinterestQuery: `${pieceDescriptions.slice(0, 2).join(" ")} minimalist aesthetic outfit`,
      },
    ],
    source: "fallback" as const,
  };

  if (!ai) return fallback;

  const prompt = `Create 3 tailored outfit inspiration ideas built around these exact closet pieces: ${pieceDescriptions.join(", ")}.
User aesthetic: ${aesthetic}.
Return ONLY valid JSON:
{"ideas":[{"title":"short title","description":"2-sentence styling note","pinterestQuery":"concise Pinterest search query"}]}`;

  try {
    const res = await ai.run(TEXT_MODEL, {
      messages: [{ role: "user", content: prompt }],
      max_tokens: 450,
    });
    const parsed = extractJsonObject<{ ideas?: unknown[] }>(res);
    if (!parsed || !Array.isArray(parsed.ideas) || parsed.ideas.length === 0) return fallback;
    const ideas = parsed.ideas.slice(0, 4).map((raw) => {
      const r = (raw || {}) as Record<string, unknown>;
      return {
        title: String(r.title || "Styled Outfit Idea"),
        description: String(r.description || fallback.ideas[0].description),
        pinterestQuery: String(r.pinterestQuery || baseQuery),
      };
    });
    return { ideas, source: "workers-ai" };
  } catch {
    return fallback;
  }
}
