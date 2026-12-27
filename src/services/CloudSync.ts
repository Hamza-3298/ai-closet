import * as FileSystem from "expo-file-system/legacy";
import { ClothingItem } from "../types/ClothingItem";
import { Outfit } from "../types/Outfit";
import { UserProfile } from "../types/User";
import { VirtualTryOnItem } from "../types/VirtualTryOn";
import { TombstoneEntry } from "./SyncMerge";

export { mergeWithTombstones, TombstoneEntry } from "./SyncMerge";

const DEFAULT_CLOUD_API_URL = (
  process.env.EXPO_PUBLIC_CLOUD_API_URL || "https://ai-closet-api.waheedmostafa09.workers.dev"
)
  .trim()
  .replace(/\/+$/, "");

export function getDefaultCloudApiUrl(): string {
  return DEFAULT_CLOUD_API_URL;
}

export function normalizeCloudUrl(url: string): string {
  return url.trim().replace(/\/+$/, "");
}

async function requestJson<T>(
  baseUrl: string,
  path: string,
  options: {
    method?: string;
    token?: string | null;
    body?: unknown;
    timeoutMs?: number;
  } = {}
): Promise<{ ok: boolean; status: number; data?: T; error?: string }> {
  const cleaned = normalizeCloudUrl(baseUrl);
  if (!cleaned) {
    return { ok: false, status: 0, error: "Cloudflare API URL is not configured." };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 10000);

  try {
    const headers: Record<string, string> = {};
    if (options.body !== undefined) headers["Content-Type"] = "application/json";
    if (options.token) headers["Authorization"] = `Bearer ${options.token}`;

    const res = await fetch(`${cleaned}${path}`, {
      method: options.method || "GET",
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    });
    clearTimeout(timer);

    const text = await res.text();
    let parsed: any = undefined;
    try {
      parsed = text ? JSON.parse(text) : undefined;
    } catch {
      parsed = undefined;
    }

    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: parsed?.error || `Request failed (${res.status})`,
      };
    }

    return { ok: true, status: res.status, data: parsed as T };
  } catch (err) {
    clearTimeout(timer);
    const msg = err instanceof Error ? err.message : "Network error";
    return { ok: false, status: 0, error: msg };
  }
}

export async function cloudCheckHealth(baseUrl: string) {
  return requestJson<{ status: string; d1: boolean; r2: boolean }>(baseUrl, "/health", {
    timeoutMs: 5000,
  });
}

export async function cloudSignUp(
  baseUrl: string,
  input: {
    name: string;
    email: string;
    password: string;
    aesthetic: string;
    preferredFit?: string;
    budgetTier?: string;
  }
) {
  return requestJson<{ token: string; user: UserProfile }>(baseUrl, "/auth/signup", {
    method: "POST",
    body: input,
  });
}

export async function cloudSignIn(baseUrl: string, email: string, password: string) {
  return requestJson<{ token: string; user: UserProfile }>(baseUrl, "/auth/signin", {
    method: "POST",
    body: { email, password },
  });
}

export async function cloudGetMe(baseUrl: string, token: string) {
  return requestJson<{ user: UserProfile }>(baseUrl, "/auth/me", { token });
}

export async function cloudUpdateProfile(
  baseUrl: string,
  token: string,
  patch: Partial<UserProfile>
) {
  return requestJson<{ user: UserProfile }>(baseUrl, "/auth/profile", {
    method: "PATCH",
    token,
    body: patch,
  });
}

export interface CloudSyncSnapshot {
  clothingItems: ClothingItem[];
  outfits: Outfit[];
  tryOns: VirtualTryOnItem[];
  deleted?: {
    clothing: TombstoneEntry[];
    outfits: TombstoneEntry[];
    tryOns: TombstoneEntry[];
  };
  serverTime: string;
}

export async function cloudFetchAll(baseUrl: string, token: string) {
  return requestJson<CloudSyncSnapshot>(baseUrl, "/api/sync", {
    token,
    timeoutMs: 15000,
  });
}

export async function cloudUploadLocalImage(
  baseUrl: string,
  token: string,
  uri: string
): Promise<string | null> {
  if (!uri) return null;
  if (uri.startsWith("http://") || uri.startsWith("https://")) {
    return uri;
  }

  try {
    let dataUri = uri;
    if (!uri.startsWith("data:")) {
      const base64 = await FileSystem.readAsStringAsync(uri, {
        encoding: FileSystem.EncodingType.Base64,
      });
      const isPng = uri.toLowerCase().endsWith(".png");
      dataUri = `data:${isPng ? "image/png" : "image/jpeg"};base64,${base64}`;
    }

    const res = await requestJson<{ key: string; url: string }>(baseUrl, "/api/images", {
      method: "POST",
      token,
      body: { image_base64: dataUri },
      timeoutMs: 20000,
    });

    return res.ok && res.data?.url ? res.data.url : null;
  } catch {
    return null;
  }
}

export async function cloudUpsertClothing(baseUrl: string, token: string, item: ClothingItem) {
  let syncedItem = { ...item };

  // Upload local images to Cloudflare R2 so friends/other devices can view them
  if (syncedItem.imageUri && !syncedItem.imageUri.startsWith("http")) {
    const uploaded = await cloudUploadLocalImage(baseUrl, token, syncedItem.imageUri);
    if (uploaded) syncedItem.imageUri = uploaded;
  }
  if (
    syncedItem.backgroundRemovedImageUri &&
    !syncedItem.backgroundRemovedImageUri.startsWith("http")
  ) {
    const uploaded = await cloudUploadLocalImage(
      baseUrl,
      token,
      syncedItem.backgroundRemovedImageUri
    );
    if (uploaded) {
      syncedItem.backgroundRemovedImageUri = uploaded;
      if (syncedItem.refinedWhiteBgUri && !syncedItem.refinedWhiteBgUri.startsWith("http")) {
        syncedItem.refinedWhiteBgUri = uploaded;
      }
    }
  } else if (syncedItem.refinedWhiteBgUri && !syncedItem.refinedWhiteBgUri.startsWith("http")) {
    const uploaded = await cloudUploadLocalImage(baseUrl, token, syncedItem.refinedWhiteBgUri);
    if (uploaded) syncedItem.refinedWhiteBgUri = uploaded;
  }

  const res = await requestJson<{ ok: boolean; id: string }>(
    baseUrl,
    `/api/clothing/${encodeURIComponent(syncedItem.id)}`,
    {
      method: "PUT",
      token,
      body: syncedItem,
    }
  );
  return { ...res, syncedItem };
}

export async function cloudDeleteClothing(baseUrl: string, token: string, id: string) {
  return requestJson<{ ok: boolean }>(baseUrl, `/api/clothing/${encodeURIComponent(id)}`, {
    method: "DELETE",
    token,
  });
}

export async function cloudUpsertOutfit(baseUrl: string, token: string, outfit: Outfit) {
  let syncedOutfit = { ...outfit };
  if (syncedOutfit.imageUri && !syncedOutfit.imageUri.startsWith("http")) {
    const uploaded = await cloudUploadLocalImage(baseUrl, token, syncedOutfit.imageUri);
    if (uploaded) syncedOutfit.imageUri = uploaded;
  }
  const res = await requestJson<{ ok: boolean; id: string }>(
    baseUrl,
    `/api/outfits/${encodeURIComponent(syncedOutfit.id)}`,
    {
      method: "PUT",
      token,
      body: syncedOutfit,
    }
  );
  return { ...res, syncedOutfit };
}

export async function cloudDeleteOutfit(baseUrl: string, token: string, id: string) {
  return requestJson<{ ok: boolean }>(baseUrl, `/api/outfits/${encodeURIComponent(id)}`, {
    method: "DELETE",
    token,
  });
}

export async function cloudUpsertTryOn(baseUrl: string, token: string, tryOn: VirtualTryOnItem) {
  let syncedTryOn = { ...tryOn };
  if (syncedTryOn.userPhotoUri && !syncedTryOn.userPhotoUri.startsWith("http")) {
    const uploaded = await cloudUploadLocalImage(baseUrl, token, syncedTryOn.userPhotoUri);
    if (uploaded) syncedTryOn.userPhotoUri = uploaded;
  }
  if (syncedTryOn.resultImageUri && !syncedTryOn.resultImageUri.startsWith("http")) {
    const uploaded = await cloudUploadLocalImage(baseUrl, token, syncedTryOn.resultImageUri);
    if (uploaded) syncedTryOn.resultImageUri = uploaded;
  }
  if (syncedTryOn.newClothingImageUri && !syncedTryOn.newClothingImageUri.startsWith("http")) {
    const uploaded = await cloudUploadLocalImage(baseUrl, token, syncedTryOn.newClothingImageUri);
    if (uploaded) syncedTryOn.newClothingImageUri = uploaded;
  }
  const res = await requestJson<{ ok: boolean; id: string }>(
    baseUrl,
    `/api/tryons/${encodeURIComponent(syncedTryOn.id)}`,
    {
      method: "PUT",
      token,
      body: syncedTryOn,
    }
  );
  return { ...res, syncedTryOn };
}

export async function cloudDeleteTryOn(baseUrl: string, token: string, id: string) {
  return requestJson<{ ok: boolean }>(baseUrl, `/api/tryons/${encodeURIComponent(id)}`, {
    method: "DELETE",
    token,
  });
}
