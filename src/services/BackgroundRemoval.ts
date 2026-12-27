import * as FileSystem from "expo-file-system/legacy";

const FAL_API_KEY = process.env.EXPO_PUBLIC_FAL_KEY;
const DEFAULT_STUDIO_URL = process.env.EXPO_PUBLIC_STUDIO_API_URL || "http://localhost:8787";
const API_ENDPOINT = "https://queue.fal.run/fal-ai/birefnet/v2";

export interface RefineImageResult {
  uri: string;
  detectedColors?: string[];
  straightenAngle?: number;
  mode: "cloud-fal" | "local-studio" | "on-device-studio";
}

async function refineViaLocalStudio(
  imageUri: string,
  studioUrl: string
): Promise<RefineImageResult | null> {
  try {
    const base64 = await FileSystem.readAsStringAsync(imageUri, {
      encoding: FileSystem.EncodingType.Base64,
    });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);

    const response = await fetch(`${studioUrl.replace(/\/$/, "")}/refine`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        image_base64: `data:image/jpeg;base64,${base64}`,
        auto_straighten: true,
        white_bg: true,
        size: 1024,
      }),
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!response.ok) return null;
    const data = await response.json();
    if (!data?.image_base64) return null;

    const rawBase64 = data.image_base64.includes(",")
      ? data.image_base64.split(",")[1]
      : data.image_base64;
    const fileUri = `${FileSystem.documentDirectory}refined-white-${Date.now()}.jpg`;
    await FileSystem.writeAsStringAsync(fileUri, rawBase64, {
      encoding: FileSystem.EncodingType.Base64,
    });

    return {
      uri: fileUri,
      detectedColors: Array.isArray(data.detected_colors) ? data.detected_colors : undefined,
      straightenAngle: typeof data.straighten_angle_deg === "number" ? data.straighten_angle_deg : 0,
      mode: "local-studio",
    };
  } catch {
    return null;
  }
}

export const refineClothingImage = async (
  imageUri: string,
  studioUrl: string = DEFAULT_STUDIO_URL
): Promise<RefineImageResult> => {
  // 1. Try local Python Studio Backend first if reachable (fast, free, auto-straightens + white BG)
  const localResult = await refineViaLocalStudio(imageUri, studioUrl);
  if (localResult) {
    return localResult;
  }

  // 2. Try Cloud fal.ai BiRefNet if API key is configured
  if (FAL_API_KEY) {
    try {
      const base64 = await FileSystem.readAsStringAsync(imageUri, {
        encoding: FileSystem.EncodingType.Base64,
      });
      const base64Uri = `data:image/jpeg;base64,${base64}`;
      const payload = {
        image_url: base64Uri,
        model: "General Use (Light)",
        operating_resolution: "1024x1024",
        output_format: "png",
        refine_foreground: true,
      };

      const response = await fetch(API_ENDPOINT, {
        method: "POST",
        headers: {
          Authorization: `Key ${FAL_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      });

      if (response.ok) {
        const { status_url, response_url } = await response.json();
        if (status_url && response_url) {
          let status = "";
          let polls = 0;
          while (status !== "COMPLETED" && polls < 45) {
            await new Promise((resolve) => setTimeout(resolve, 250));
            polls++;
            const statusRes = await fetch(status_url, {
              headers: { Authorization: `Key ${FAL_API_KEY}` },
            });
            if (!statusRes.ok) break;
            const statusData = await statusRes.json();
            status = statusData.status;
            if (status === "FAILED" || status === "CANCELLED") break;
          }
          if (status === "COMPLETED") {
            const resultRes = await fetch(response_url, {
              headers: { Authorization: `Key ${FAL_API_KEY}` },
            });
            if (resultRes.ok) {
              const resultData = await resultRes.json();
              const imageUrl = resultData?.image?.url;
              if (imageUrl) {
                const fileUri = `${FileSystem.documentDirectory}background-removed-${Date.now()}.png`;
                const dl = await FileSystem.createDownloadResumable(imageUrl, fileUri).downloadAsync();
                if (dl && dl.status === 200) {
                  return { uri: dl.uri, mode: "cloud-fal" };
                }
              }
            }
          }
        }
      }
    } catch (err) {
      console.warn("Cloud BG removal failed, falling back to on-device studio framing:", err);
    }
  }

  // 3. Zero-config on-device studio fallback: copy to persistent documentDirectory so it's safely stored
  try {
    const ext = imageUri.split(".").pop()?.split("?")[0] || "jpg";
    const safeUri = `${FileSystem.documentDirectory}closet-item-${Date.now()}.${ext}`;
    if (imageUri.startsWith("file://") || imageUri.startsWith("/")) {
      await FileSystem.copyAsync({ from: imageUri, to: safeUri });
      return { uri: safeUri, mode: "on-device-studio" };
    }
  } catch {
    // Keep original URI if copy isn't needed (e.g. web blob/data URI)
  }

  return { uri: imageUri, mode: "on-device-studio" };
};

export const removeBackground = async (imageUri: string): Promise<string> => {
  const result = await refineClothingImage(imageUri);
  return result.uri;
};
