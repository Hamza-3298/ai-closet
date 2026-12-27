import * as FileSystem from "expo-file-system/legacy";
import { cloudRefineImage } from "./CloudSync";

const FAL_API_KEY = process.env.EXPO_PUBLIC_FAL_KEY;
const DEFAULT_STUDIO_URL = process.env.EXPO_PUBLIC_STUDIO_API_URL || "http://localhost:8787";
const API_ENDPOINT = "https://queue.fal.run/fal-ai/birefnet/v2";

export interface RefineImageResult {
  uri: string;
  detectedColors?: string[];
  straightenAngle?: number;
  mode: "cloud-worker" | "cloud-fal" | "local-studio" | "on-device-studio";
  refined: boolean;
  error?: string;
}

export interface RefineOptions {
  studioUrl?: string;
  cloudApiUrl?: string;
  authToken?: string | null;
}

async function saveBase64PngToDocuments(dataUriOrB64: string): Promise<string> {
  const rawBase64 = dataUriOrB64.includes(",") ? dataUriOrB64.split(",")[1] : dataUriOrB64;
  const fileUri = `${FileSystem.documentDirectory}refined-white-${Date.now()}.png`;
  await FileSystem.writeAsStringAsync(fileUri, rawBase64, {
    encoding: FileSystem.EncodingType.Base64,
  });
  return fileUri;
}

async function refineViaCloudWorker(
  imageUri: string,
  cloudApiUrl: string,
  authToken: string
): Promise<{ result?: RefineImageResult; error?: string }> {
  const res = await cloudRefineImage(cloudApiUrl, authToken, imageUri);
  if (!res.ok || !res.data?.refined) {
    return { error: res.error || "Cloud studio refinement failed." };
  }

  let localOrCloudUri = res.data.url || "";
  if (res.data.image_base64) {
    try {
      localOrCloudUri = await saveBase64PngToDocuments(res.data.image_base64);
    } catch {
      // Fallback to remote URL if documentDirectory write fails (e.g. web)
      localOrCloudUri = res.data.url || res.data.image_base64;
    }
  }

  if (!localOrCloudUri) {
    return { error: "Cloud studio returned an empty image." };
  }

  return {
    result: {
      uri: localOrCloudUri,
      straightenAngle:
        typeof res.data.straighten_angle_deg === "number" ? res.data.straighten_angle_deg : 0,
      mode: "cloud-worker",
      refined: true,
    },
  };
}

async function refineViaLocalStudio(
  imageUri: string,
  studioUrl: string
): Promise<RefineImageResult | null> {
  try {
    let base64 = "";
    if (imageUri.startsWith("http://") || imageUri.startsWith("https://")) {
      return null;
    }
    base64 = await FileSystem.readAsStringAsync(imageUri, {
      encoding: FileSystem.EncodingType.Base64,
    });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);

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
      refined: true,
    };
  } catch {
    return null;
  }
}

export const refineClothingImage = async (
  imageUri: string,
  studioOrOptions: string | RefineOptions = DEFAULT_STUDIO_URL
): Promise<RefineImageResult> => {
  const options: RefineOptions =
    typeof studioOrOptions === "string"
      ? { studioUrl: studioOrOptions }
      : studioOrOptions;
  const studioUrl = options.studioUrl || DEFAULT_STUDIO_URL;

  let cloudError: string | undefined;

  // 1. Primary: Cloud Studio Refinement via Cloudflare Worker (works on iPhone anywhere)
  if (options.cloudApiUrl && options.authToken) {
    const cloudRes = await refineViaCloudWorker(
      imageUri,
      options.cloudApiUrl,
      options.authToken
    );
    if (cloudRes.result) {
      return cloudRes.result;
    }
    cloudError = cloudRes.error;
  }

  // 2. Secondary: Local Python Studio Backend if configured and reachable
  const localResult = await refineViaLocalStudio(imageUri, studioUrl);
  if (localResult) {
    return localResult;
  }

  // 3. Tertiary: Direct fal.ai BiRefNet if EXPO_PUBLIC_FAL_KEY is configured
  if (FAL_API_KEY && !imageUri.startsWith("http")) {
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
                  return { uri: dl.uri, mode: "cloud-fal", refined: true };
                }
              }
            }
          }
        }
      }
    } catch (err) {
      cloudError = err instanceof Error ? err.message : cloudError;
    }
  }

  // 4. Honest fallback: preserve persistent local copy if possible, but explicitly report refined: false
  let safeUri = imageUri;
  try {
    const ext = imageUri.split(".").pop()?.split("?")[0] || "jpg";
    const copyTarget = `${FileSystem.documentDirectory}closet-item-${Date.now()}.${ext}`;
    if (imageUri.startsWith("file://") || imageUri.startsWith("/")) {
      await FileSystem.copyAsync({ from: imageUri, to: copyTarget });
      safeUri = copyTarget;
    }
  } catch {
    // Keep original URI
  }

  return {
    uri: safeUri,
    mode: "on-device-studio",
    refined: false,
    error:
      cloudError ||
      "Cloud background removal is unavailable. Please sign in to Cloud Sync and try again.",
  };
};

export const removeBackground = async (imageUri: string): Promise<string> => {
  const result = await refineClothingImage(imageUri);
  return result.uri;
};
