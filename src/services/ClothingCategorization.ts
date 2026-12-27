import { ClothingItem } from "../types/ClothingItem";
import { categories } from "../data/categories";
import { colors as colorOptions, seasons, occasions } from "../data/options";
import * as FileSystem from "expo-file-system/legacy";

const OPENAI_API_KEY = process.env.EXPO_PUBLIC_OPENAI_KEY;

export const categorizeClothing = async (
  imageUri: string,
  hintedColors?: string[]
): Promise<Partial<ClothingItem>> => {
  if (!OPENAI_API_KEY) {
    // Smart zero-config fallback when OpenAI key is not set
    return {
      category: "Tops",
      subcategory: "T-Shirts",
      color: hintedColors && hintedColors.length > 0 ? hintedColors : ["Black"],
      season: ["Spring/Fall", "Summer"],
      occasion: ["Casual"],
    };
  }

  try {
    const base64 = await FileSystem.readAsStringAsync(imageUri, {
      encoding: FileSystem.EncodingType.Base64,
    });
    const base64Uri = `data:image/jpeg;base64,${base64}`;

    const categoriesAndSubcategories = Object.entries(categories)
      .map(([category, subcategories]) => `${category}: ${subcategories.join(", ")}`)
      .join("; ");
    const colorList = colorOptions.join(", ");
    const seasonList = seasons.join(", ");
    const occasionList = occasions.join(", ");

    const systemPrompt = `You are an AI assistant that categorizes clothing items based on images.
    The possible categories and their subcategories are: ${categoriesAndSubcategories}.
    The possible colors are: ${colorList}.
    The possible seasons are: ${seasonList}.
    The possible occasions are: ${occasionList}.
    Please provide the most appropriate category, subcategory, colors, seasons, and occasions for the given clothing item.`;

    const requestBody = {
      model: "gpt-4o",
      messages: [
        { role: "system", content: systemPrompt },
        {
          role: "user",
          content: [
            { type: "text", text: "Please categorize this clothing item based on the image." },
            { type: "image_url", image_url: { url: base64Uri, detail: "low" } },
          ],
        },
      ],
      response_format: {
        type: "json_schema",
        json_schema: {
          name: "clothing_categorization",
          strict: true,
          schema: {
            type: "object",
            properties: {
              category: { type: "string" },
              subcategory: { type: "string" },
              color: { type: "array", items: { type: "string" } },
              season: { type: "array", items: { type: "string" } },
              occasion: { type: "array", items: { type: "string" } },
            },
            required: ["category", "subcategory", "color", "season", "occasion"],
            additionalProperties: false,
          },
        },
      },
    };

    const response = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${OPENAI_API_KEY}`,
      },
      body: JSON.stringify(requestBody),
    });

    if (!response.ok) {
      throw new Error(`OpenAI API error: ${response.status}`);
    }

    const responseData = await response.json();
    const parsedData = JSON.parse(responseData.choices[0].message.content);

    return {
      category: parsedData.category,
      subcategory: parsedData.subcategory,
      color: parsedData.color,
      season: parsedData.season,
      occasion: parsedData.occasion,
    };
  } catch (error) {
    console.warn("Categorization fallback used:", error);
    return {
      category: "Tops",
      subcategory: "T-Shirts",
      color: hintedColors && hintedColors.length > 0 ? hintedColors : ["Black"],
      season: ["Spring/Fall"],
      occasion: ["Casual"],
    };
  }
};
