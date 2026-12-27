import { hashPassword, signToken, verifyPassword, verifyToken } from "./crypto";
import {
  analyzePurchaseWithWorkersAi,
  categorizeWithWorkersAi,
  deconstructOutfitWithWorkersAi,
  pinterestIdeasWithWorkersAi,
  rateLookWithWorkersAi,
  refineImageInCloud,
  uint8ToBase64,
  WorkersAiBinding,
} from "./ai";

export interface Env {
  DB: D1Database;
  IMAGES?: R2Bucket;
  AI?: WorkersAiBinding;
  JWT_SECRET?: string;
  FAL_API_KEY?: string;
  APP_ENV?: string;
}

interface UserRow {
  id: string;
  email: string;
  name: string;
  password_hash: string;
  aesthetic: string;
  preferred_fit: string;
  favorite_colors: string;
  budget_tier: string;
  created_at: string;
  updated_at: string;
}

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...CORS_HEADERS,
    },
  });
}

function getJwtSecret(env: Env): string {
  return env.JWT_SECRET || "dev-only-insecure-secret-change-with-wrangler-secret";
}

function rowToProfile(row: UserRow) {
  let favoriteColors: string[] = ["Black", "White", "Beige"];
  try {
    const parsed = JSON.parse(row.favorite_colors);
    if (Array.isArray(parsed)) favoriteColors = parsed;
  } catch {
    // keep default
  }
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    aesthetic: row.aesthetic,
    preferredFit: row.preferred_fit,
    favoriteColors,
    budgetTier: row.budget_tier,
    createdAt: row.created_at,
  };
}

async function authenticate(request: Request, env: Env): Promise<{ userId: string; email: string } | null> {
  const authHeader = request.headers.get("Authorization") || "";
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  const payload = await verifyToken(match[1].trim(), getJwtSecret(env));
  if (!payload) return null;
  return { userId: payload.sub, email: payload.email };
}

function decodeBase64Image(
  input: string
): { ok: true; bytes: Uint8Array; contentType: string; ext: string } | { ok: false; error: string } {
  let contentType = "image/jpeg";
  let ext = "jpg";
  let rawB64 = input.trim();

  const dataUriMatch = rawB64.match(/^data:([^;]+);base64,(.+)$/i);
  if (dataUriMatch) {
    contentType = dataUriMatch[1].toLowerCase();
    rawB64 = dataUriMatch[2];
    if (contentType === "image/png") ext = "png";
    else if (contentType === "image/webp") ext = "webp";
    else if (contentType === "image/jpeg" || contentType === "image/jpg") {
      contentType = "image/jpeg";
      ext = "jpg";
    } else {
      return { ok: false, error: "Unsupported image content type. Use JPEG, PNG, or WebP." };
    }
  }

  try {
    const binary = atob(rawB64);
    if (binary.length === 0) {
      return { ok: false, error: "Image payload is empty." };
    }
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return { ok: true, bytes, contentType, ext };
  } catch {
    return { ok: false, error: "Invalid base64 image payload." };
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    const path = url.pathname;

    try {
      // Health check
      if (request.method === "GET" && path === "/health") {
        await env.DB.prepare("SELECT 1 as ok").first();
        return jsonResponse({
          status: "ok",
          service: "ai-closet-cloudflare",
          d1: true,
          r2: Boolean(env.IMAGES),
          ai: Boolean(env.AI),
          imagesStorage: env.IMAGES ? "r2" : "d1-fallback",
          timestamp: new Date().toISOString(),
        });
      }

      // Public image fetch from R2 (or D1 fallback): GET /images/<key>
      if (request.method === "GET" && path.startsWith("/images/")) {
        const key = decodeURIComponent(path.slice("/images/".length));
        if (!key || key.includes("..")) {
          return jsonResponse({ error: "Invalid image key." }, 400);
        }

        if (env.IMAGES) {
          const object = await env.IMAGES.get(key);
          if (!object) {
            return jsonResponse({ error: "Image not found." }, 404);
          }
          const headers = new Headers(CORS_HEADERS);
          headers.set("Content-Type", object.httpMetadata?.contentType || "image/jpeg");
          headers.set("Cache-Control", "public, max-age=31536000, immutable");
          return new Response(object.body, { status: 200, headers });
        }

        const row = await env.DB.prepare(
          "SELECT content_type, data_base64 FROM images WHERE key = ?"
        )
          .bind(key)
          .first<{ content_type: string; data_base64: string }>();
        if (!row) {
          return jsonResponse({ error: "Image not found." }, 404);
        }
        const decoded = decodeBase64Image(row.data_base64);
        if ("error" in decoded) {
          return jsonResponse({ error: "Corrupted stored image." }, 500);
        }
        const headers = new Headers(CORS_HEADERS);
        headers.set("Content-Type", row.content_type || "image/jpeg");
        headers.set("Cache-Control", "public, max-age=31536000, immutable");
        return new Response(decoded.bytes.buffer as ArrayBuffer, { status: 200, headers });
      }

      // Auth: Sign Up
      if (request.method === "POST" && path === "/auth/signup") {
        const body = (await request.json()) as Record<string, unknown>;
        const name = String(body.name || "").trim();
        const email = String(body.email || "").trim().toLowerCase();
        const password = String(body.password || "");
        const aesthetic = String(body.aesthetic || "Smart Casual");
        const preferredFit = String(body.preferredFit || "Regular");
        const budgetTier = String(body.budgetTier || "Mid-Range");

        if (!name || !email.includes("@") || password.length < 4) {
          return jsonResponse(
            { error: "Enter your name, a valid email, and a password (4+ chars)." },
            400
          );
        }

        const existing = await env.DB.prepare("SELECT id FROM users WHERE email = ?")
          .bind(email)
          .first<{ id: string }>();
        if (existing) {
          return jsonResponse(
            { error: "An account with this email already exists. Please sign in." },
            409
          );
        }

        const id = crypto.randomUUID();
        const now = new Date().toISOString();
        const passwordHash = await hashPassword(password);
        const favoriteColors = JSON.stringify(["Black", "White", "Beige"]);

        await env.DB.prepare(
          `INSERT INTO users (id, email, name, password_hash, aesthetic, preferred_fit, favorite_colors, budget_tier, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
          .bind(
            id,
            email,
            name,
            passwordHash,
            aesthetic,
            preferredFit,
            favoriteColors,
            budgetTier,
            now,
            now
          )
          .run();

        const token = await signToken(id, email, getJwtSecret(env));
        return jsonResponse(
          {
            token,
            user: {
              id,
              name,
              email,
              aesthetic,
              preferredFit,
              favoriteColors: ["Black", "White", "Beige"],
              budgetTier,
              createdAt: now,
            },
          },
          201
        );
      }

      // Auth: Sign In
      if (request.method === "POST" && path === "/auth/signin") {
        const body = (await request.json()) as Record<string, unknown>;
        const email = String(body.email || "").trim().toLowerCase();
        const password = String(body.password || "");

        const row = await env.DB.prepare("SELECT * FROM users WHERE email = ?")
          .bind(email)
          .first<UserRow>();

        if (!row || !(await verifyPassword(password, row.password_hash))) {
          return jsonResponse({ error: "Invalid email or password." }, 401);
        }

        const token = await signToken(row.id, row.email, getJwtSecret(env));
        return jsonResponse({
          token,
          user: rowToProfile(row),
        });
      }

      // All /auth/me, /auth/profile, /api/* routes require authentication
      const auth = await authenticate(request, env);
      if (!auth) {
        return jsonResponse({ error: "Unauthorized" }, 401);
      }

      if (request.method === "GET" && path === "/auth/me") {
        const row = await env.DB.prepare("SELECT * FROM users WHERE id = ?")
          .bind(auth.userId)
          .first<UserRow>();
        if (!row) return jsonResponse({ error: "User not found" }, 404);
        return jsonResponse({ user: rowToProfile(row) });
      }

      if (request.method === "PATCH" && path === "/auth/profile") {
        const row = await env.DB.prepare("SELECT * FROM users WHERE id = ?")
          .bind(auth.userId)
          .first<UserRow>();
        if (!row) return jsonResponse({ error: "User not found" }, 404);

        const body = (await request.json()) as Record<string, unknown>;
        const name = body.name ? String(body.name).trim() : row.name;
        const aesthetic = body.aesthetic ? String(body.aesthetic) : row.aesthetic;
        const preferredFit = body.preferredFit ? String(body.preferredFit) : row.preferred_fit;
        const budgetTier = body.budgetTier ? String(body.budgetTier) : row.budget_tier;
        const favoriteColors = Array.isArray(body.favoriteColors)
          ? JSON.stringify(body.favoriteColors)
          : row.favorite_colors;
        const now = new Date().toISOString();

        await env.DB.prepare(
          `UPDATE users
           SET name = ?, aesthetic = ?, preferred_fit = ?, favorite_colors = ?, budget_tier = ?, updated_at = ?
           WHERE id = ?`
        )
          .bind(name, aesthetic, preferredFit, favoriteColors, budgetTier, now, auth.userId)
          .run();

        const updated = await env.DB.prepare("SELECT * FROM users WHERE id = ?")
          .bind(auth.userId)
          .first<UserRow>();
        return jsonResponse({ user: rowToProfile(updated!) });
      }

      // Full initial sync for a user
      if (request.method === "GET" && path === "/api/sync") {
        const [clothingRes, outfitsRes, tryOnsRes, tombstonesRes] = await Promise.all([
          env.DB.prepare("SELECT data FROM clothing_items WHERE user_id = ? ORDER BY updated_at DESC")
            .bind(auth.userId)
            .all<{ data: string }>(),
          env.DB.prepare("SELECT data FROM outfits WHERE user_id = ? ORDER BY updated_at DESC")
            .bind(auth.userId)
            .all<{ data: string }>(),
          env.DB.prepare("SELECT data FROM try_ons WHERE user_id = ? ORDER BY updated_at DESC")
            .bind(auth.userId)
            .all<{ data: string }>(),
          env.DB.prepare("SELECT entity_type, entity_id, deleted_at FROM tombstones WHERE user_id = ?")
            .bind(auth.userId)
            .all<{ entity_type: string; entity_id: string; deleted_at: string }>(),
        ]);

        const deleted = {
          clothing: [] as { id: string; deletedAt: string }[],
          outfits: [] as { id: string; deletedAt: string }[],
          tryOns: [] as { id: string; deletedAt: string }[],
        };
        for (const t of tombstonesRes.results) {
          if (t.entity_type === "clothing") {
            deleted.clothing.push({ id: t.entity_id, deletedAt: t.deleted_at });
          } else if (t.entity_type === "outfits") {
            deleted.outfits.push({ id: t.entity_id, deletedAt: t.deleted_at });
          } else if (t.entity_type === "tryOns") {
            deleted.tryOns.push({ id: t.entity_id, deletedAt: t.deleted_at });
          }
        }

        return jsonResponse({
          clothingItems: clothingRes.results.map((r) => JSON.parse(r.data)),
          outfits: outfitsRes.results.map((r) => JSON.parse(r.data)),
          tryOns: tryOnsRes.results.map((r) => JSON.parse(r.data)),
          deleted,
          serverTime: new Date().toISOString(),
        });
      }

      // Upload image to R2 (or D1 fallback when R2 is not yet enabled)
      if (request.method === "POST" && path === "/api/images") {
        const body = (await request.json()) as { image_base64?: string };
        if (!body.image_base64) {
          return jsonResponse({ error: "Missing image_base64" }, 400);
        }
        const decoded = decodeBase64Image(body.image_base64);
        if ("error" in decoded) {
          return jsonResponse({ error: decoded.error }, 400);
        }
        const key = `users/${auth.userId}/${crypto.randomUUID()}.${decoded.ext}`;

        if (env.IMAGES) {
          await env.IMAGES.put(key, decoded.bytes, {
            httpMetadata: { contentType: decoded.contentType },
          });
        } else {
          const rawB64 = body.image_base64.trim().replace(/^data:[^;]+;base64,/i, "");
          await env.DB.prepare(
            "INSERT INTO images (key, user_id, content_type, data_base64, created_at) VALUES (?, ?, ?, ?, ?)"
          )
            .bind(key, auth.userId, decoded.contentType, rawB64, new Date().toISOString())
            .run();
        }

        const publicUrl = `${url.origin}/images/${key}`;
        return jsonResponse({ key, url: publicUrl }, 201);
      }

      // Helper to resolve image_base64 or image_url into bytes + dataUri
      const resolveImageInput = async (
        body: Record<string, unknown>
      ): Promise<
        | { ok: true; bytes: Uint8Array; contentType: string; dataUri: string }
        | { ok: false; error: string; status: number }
      > => {
        if (typeof body.image_base64 === "string" && body.image_base64.trim()) {
          const decoded = decodeBase64Image(body.image_base64);
          if ("error" in decoded) {
            return { ok: false, error: decoded.error, status: 400 };
          }
          const rawB64 = body.image_base64.trim().replace(/^data:[^;]+;base64,/i, "");
          return {
            ok: true,
            bytes: decoded.bytes,
            contentType: decoded.contentType,
            dataUri: `data:${decoded.contentType};base64,${rawB64}`,
          };
        }

        if (typeof body.image_url === "string" && body.image_url.trim()) {
          const imgUrl = body.image_url.trim();
          const ownPrefix = `${url.origin}/images/`;
          if (imgUrl.startsWith(ownPrefix)) {
            const key = decodeURIComponent(imgUrl.slice(ownPrefix.length));
            if (env.IMAGES) {
              const obj = await env.IMAGES.get(key);
              if (!obj) return { ok: false, error: "Stored image not found.", status: 404 };
              const bytes = new Uint8Array(await obj.arrayBuffer());
              const ct = obj.httpMetadata?.contentType || "image/jpeg";
              return {
                ok: true,
                bytes,
                contentType: ct,
                dataUri: `data:${ct};base64,${uint8ToBase64(bytes)}`,
              };
            }
            const row = await env.DB.prepare(
              "SELECT content_type, data_base64 FROM images WHERE key = ?"
            )
              .bind(key)
              .first<{ content_type: string; data_base64: string }>();
            if (!row) return { ok: false, error: "Stored image not found.", status: 404 };
            const decoded = decodeBase64Image(row.data_base64);
            if ("error" in decoded) return { ok: false, error: decoded.error, status: 500 };
            const ct = row.content_type || "image/jpeg";
            return {
              ok: true,
              bytes: decoded.bytes,
              contentType: ct,
              dataUri: `data:${ct};base64,${row.data_base64}`,
            };
          }

          if (imgUrl.startsWith("https://") || imgUrl.startsWith("http://")) {
            const res = await fetch(imgUrl);
            if (!res.ok) {
              return { ok: false, error: `Could not fetch image URL (${res.status}).`, status: 400 };
            }
            const ct = res.headers.get("Content-Type") || "image/jpeg";
            const bytes = new Uint8Array(await res.arrayBuffer());
            return {
              ok: true,
              bytes,
              contentType: ct,
              dataUri: `data:${ct};base64,${uint8ToBase64(bytes)}`,
            };
          }
        }

        return { ok: false, error: "Missing image_base64 or image_url.", status: 400 };
      };

      // AI: Studio Background Removal + Straightening + #FFFFFF Canvas
      if (request.method === "POST" && path === "/api/ai/refine") {
        const body = (await request.json()) as Record<string, unknown>;
        const resolved = await resolveImageInput(body);
        if ("error" in resolved) {
          return jsonResponse({ ok: false, refined: false, error: resolved.error }, resolved.status);
        }

        const result = await refineImageInCloud(env.AI, resolved.bytes, resolved.contentType, {
          autoStraighten: body.auto_straighten !== false,
          whiteBg: body.white_bg !== false,
          size: typeof body.size === "number" ? body.size : 768,
          falApiKey: env.FAL_API_KEY,
        });

        if ("error" in result) {
          return jsonResponse({ ok: false, refined: false, error: result.error }, 502);
        }

        const key = `users/${auth.userId}/refined-${crypto.randomUUID()}.png`;
        if (env.IMAGES) {
          await env.IMAGES.put(key, result.pngBytes, {
            httpMetadata: { contentType: "image/png" },
          });
        } else {
          await env.DB.prepare(
            "INSERT INTO images (key, user_id, content_type, data_base64, created_at) VALUES (?, ?, ?, ?, ?)"
          )
            .bind(
              key,
              auth.userId,
              "image/png",
              uint8ToBase64(result.pngBytes),
              new Date().toISOString()
            )
            .run();
        }

        return jsonResponse({
          ok: true,
          refined: true,
          mode: result.mode,
          straighten_angle_deg: result.straightenAngleDeg,
          url: `${url.origin}/images/${key}`,
          image_base64: `data:image/png;base64,${uint8ToBase64(result.pngBytes)}`,
        });
      }

      // AI: Auto-detect garment category, subcategory, colors, season, occasion
      if (request.method === "POST" && path === "/api/ai/categorize") {
        const body = (await request.json()) as Record<string, unknown>;
        const resolved = await resolveImageInput(body);
        if ("error" in resolved) {
          return jsonResponse({ error: resolved.error }, resolved.status);
        }
        const hinted = Array.isArray(body.hinted_colors)
          ? body.hinted_colors.map((c) => String(c))
          : [];
        const result = await categorizeWithWorkersAi(env.AI, resolved.dataUri, hinted);
        return jsonResponse(result);
      }

      // AI: Deconstruct Fit (Reverse-engineer a full outfit photo)
      if (request.method === "POST" && path === "/api/ai/deconstruct-outfit") {
        const body = (await request.json()) as Record<string, unknown>;
        const resolved = await resolveImageInput(body);
        if ("error" in resolved) {
          return jsonResponse({ error: resolved.error }, resolved.status);
        }
        const result = await deconstructOutfitWithWorkersAi(env.AI, resolved.dataUri);
        return jsonResponse(result);
      }

      // AI: Rate My Look (1-10 score + feedback + swap suggestions)
      if (request.method === "POST" && path === "/api/ai/rate-look") {
        const body = (await request.json()) as Record<string, unknown>;
        const resolved = await resolveImageInput(body);
        if ("error" in resolved) {
          return jsonResponse({ error: resolved.error }, resolved.status);
        }
        const result = await rateLookWithWorkersAi(env.AI, resolved.dataUri, {
          occasion: typeof body.occasion === "string" ? body.occasion : undefined,
          aesthetic: typeof body.aesthetic === "string" ? body.aesthetic : undefined,
          weatherSummary: typeof body.weather_summary === "string" ? body.weather_summary : undefined,
        });
        return jsonResponse(result);
      }

      // AI: Should I Buy This? (Analyze prospective purchase photo)
      if (request.method === "POST" && path === "/api/ai/analyze-purchase") {
        const body = (await request.json()) as Record<string, unknown>;
        const resolved = await resolveImageInput(body);
        if ("error" in resolved) {
          return jsonResponse({ error: resolved.error }, resolved.status);
        }
        const result = await analyzePurchaseWithWorkersAi(env.AI, resolved.dataUri);
        return jsonResponse(result);
      }

      // AI: Pinterest Outfit Finder ideas for 2-6 selected closet items
      if (request.method === "POST" && path === "/api/ai/pinterest-ideas") {
        const body = (await request.json()) as Record<string, unknown>;
        const items = Array.isArray(body.items) ? body.items : [];
        if (items.length < 2) {
          return jsonResponse({ error: "Select at least 2 closet items." }, 400);
        }
        const normalizedItems = items.slice(0, 6).map((raw) => {
          const obj = (raw || {}) as Record<string, unknown>;
          return {
            category: String(obj.category || "Tops"),
            subcategory: String(obj.subcategory || "T-Shirts"),
            color: Array.isArray(obj.color) ? obj.color.map((c) => String(c)) : ["Black"],
          };
        });
        const aesthetic = typeof body.aesthetic === "string" ? body.aesthetic : "Smart Casual";
        const result = await pinterestIdeasWithWorkersAi(env.AI, normalizedItems, aesthetic);
        return jsonResponse(result);
      }

      // Clothing items CRUD
      if (request.method === "PUT" && path.startsWith("/api/clothing/")) {
        const id = decodeURIComponent(path.slice("/api/clothing/".length));
        const item = (await request.json()) as Record<string, unknown>;
        const updatedAt = String(item.updatedAt || new Date().toISOString());
        const record = { ...item, id };
        await env.DB.prepare(
          `INSERT INTO clothing_items (id, user_id, data, updated_at)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(user_id, id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`
        )
          .bind(id, auth.userId, JSON.stringify(record), updatedAt)
          .run();
        await env.DB.prepare(
          "DELETE FROM tombstones WHERE user_id = ? AND entity_type = 'clothing' AND entity_id = ?"
        )
          .bind(auth.userId, id)
          .run();
        return jsonResponse({ ok: true, id });
      }

      if (request.method === "DELETE" && path.startsWith("/api/clothing/")) {
        const id = decodeURIComponent(path.slice("/api/clothing/".length));
        const deletedAt = new Date().toISOString();
        await env.DB.prepare("DELETE FROM clothing_items WHERE user_id = ? AND id = ?")
          .bind(auth.userId, id)
          .run();
        await env.DB.prepare(
          `INSERT INTO tombstones (user_id, entity_type, entity_id, deleted_at)
           VALUES (?, 'clothing', ?, ?)
           ON CONFLICT(user_id, entity_type, entity_id) DO UPDATE SET deleted_at = excluded.deleted_at`
        )
          .bind(auth.userId, id, deletedAt)
          .run();
        return jsonResponse({ ok: true, id });
      }

      // Outfits CRUD
      if (request.method === "PUT" && path.startsWith("/api/outfits/")) {
        const id = decodeURIComponent(path.slice("/api/outfits/".length));
        const outfit = (await request.json()) as Record<string, unknown>;
        const updatedAt = String(outfit.updatedAt || new Date().toISOString());
        const record = { ...outfit, id };
        await env.DB.prepare(
          `INSERT INTO outfits (id, user_id, data, updated_at)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(user_id, id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`
        )
          .bind(id, auth.userId, JSON.stringify(record), updatedAt)
          .run();
        await env.DB.prepare(
          "DELETE FROM tombstones WHERE user_id = ? AND entity_type = 'outfits' AND entity_id = ?"
        )
          .bind(auth.userId, id)
          .run();
        return jsonResponse({ ok: true, id });
      }

      if (request.method === "DELETE" && path.startsWith("/api/outfits/")) {
        const id = decodeURIComponent(path.slice("/api/outfits/".length));
        const deletedAt = new Date().toISOString();
        await env.DB.prepare("DELETE FROM outfits WHERE user_id = ? AND id = ?")
          .bind(auth.userId, id)
          .run();
        await env.DB.prepare(
          `INSERT INTO tombstones (user_id, entity_type, entity_id, deleted_at)
           VALUES (?, 'outfits', ?, ?)
           ON CONFLICT(user_id, entity_type, entity_id) DO UPDATE SET deleted_at = excluded.deleted_at`
        )
          .bind(auth.userId, id, deletedAt)
          .run();
        return jsonResponse({ ok: true, id });
      }

      // Try-ons CRUD
      if (request.method === "PUT" && path.startsWith("/api/tryons/")) {
        const id = decodeURIComponent(path.slice("/api/tryons/".length));
        const tryOn = (await request.json()) as Record<string, unknown>;
        const updatedAt = String(tryOn.updatedAt || new Date().toISOString());
        const record = { ...tryOn, id };
        await env.DB.prepare(
          `INSERT INTO try_ons (id, user_id, data, updated_at)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(user_id, id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`
        )
          .bind(id, auth.userId, JSON.stringify(record), updatedAt)
          .run();
        await env.DB.prepare(
          "DELETE FROM tombstones WHERE user_id = ? AND entity_type = 'tryOns' AND entity_id = ?"
        )
          .bind(auth.userId, id)
          .run();
        return jsonResponse({ ok: true, id });
      }

      if (request.method === "DELETE" && path.startsWith("/api/tryons/")) {
        const id = decodeURIComponent(path.slice("/api/tryons/".length));
        const deletedAt = new Date().toISOString();
        await env.DB.prepare("DELETE FROM try_ons WHERE user_id = ? AND id = ?")
          .bind(auth.userId, id)
          .run();
        await env.DB.prepare(
          `INSERT INTO tombstones (user_id, entity_type, entity_id, deleted_at)
           VALUES (?, 'tryOns', ?, ?)
           ON CONFLICT(user_id, entity_type, entity_id) DO UPDATE SET deleted_at = excluded.deleted_at`
        )
          .bind(auth.userId, id, deletedAt)
          .run();
        return jsonResponse({ ok: true, id });
      }

      return jsonResponse({ error: "Not found" }, 404);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Internal server error";
      return jsonResponse({ error: message }, 500);
    }
  },
};
