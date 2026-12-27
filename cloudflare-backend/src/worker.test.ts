import test from "node:test";
import assert from "node:assert/strict";
import jpeg from "jpeg-js";
import worker, { Env } from "./index";
import { encodePng, decodePng } from "./studio";
import { extractJsonObject, uint8ToBase64 } from "./ai";

// Minimal in-memory D1 + R2 test harness for verifying Worker logic without Wrangler network calls
function createMockEnv(): Env {
  const users = new Map<string, any>();
  const clothing = new Map<string, any>();
  const outfits = new Map<string, any>();
  const tryOns = new Map<string, any>();
  const tombstones = new Map<string, { user_id: string; entity_type: string; entity_id: string; deleted_at: string }>();
  const r2 = new Map<string, { body: Uint8Array; contentType: string }>();

  const makeStmt = (sql: string, params: any[] = []) => {
    const normalized = sql.replace(/\s+/g, " ").trim();
    const stmt: any = {
      bind(...args: any[]) {
        return makeStmt(sql, args);
      },
      async first<T = any>(): Promise<T | null> {
        if (normalized.startsWith("SELECT 1")) return { ok: 1 } as T;
        if (normalized.startsWith("SELECT id FROM users WHERE email = ?")) {
          const email = params[0];
          for (const u of users.values()) {
            if (u.email === email) return { id: u.id } as T;
          }
          return null;
        }
        if (normalized.startsWith("SELECT * FROM users WHERE email = ?")) {
          const email = params[0];
          for (const u of users.values()) {
            if (u.email === email) return u as T;
          }
          return null;
        }
        if (normalized.startsWith("SELECT * FROM users WHERE id = ?")) {
          return (users.get(params[0]) || null) as T | null;
        }
        return null;
      },
      async all<T = any>(): Promise<{ results: T[] }> {
        const userId = params[0];
        if (normalized.includes("FROM clothing_items")) {
          const rows = Array.from(clothing.values())
            .filter((r) => r.user_id === userId)
            .map((r) => ({ data: r.data }));
          return { results: rows as T[] };
        }
        if (normalized.includes("FROM outfits")) {
          const rows = Array.from(outfits.values())
            .filter((r) => r.user_id === userId)
            .map((r) => ({ data: r.data }));
          return { results: rows as T[] };
        }
        if (normalized.includes("FROM try_ons")) {
          const rows = Array.from(tryOns.values())
            .filter((r) => r.user_id === userId)
            .map((r) => ({ data: r.data }));
          return { results: rows as T[] };
        }
        if (normalized.includes("FROM tombstones")) {
          const rows = Array.from(tombstones.values()).filter((r) => r.user_id === userId);
          return { results: rows as T[] };
        }
        return { results: [] };
      },
      async run() {
        if (normalized.startsWith("INSERT INTO users")) {
          const [id, email, name, password_hash, aesthetic, preferred_fit, favorite_colors, budget_tier, created_at, updated_at] = params;
          users.set(id, { id, email, name, password_hash, aesthetic, preferred_fit, favorite_colors, budget_tier, created_at, updated_at });
          return { success: true };
        }
        if (normalized.startsWith("UPDATE users")) {
          const [name, aesthetic, preferred_fit, favorite_colors, budget_tier, updated_at, id] = params;
          const existing = users.get(id);
          if (existing) {
            users.set(id, { ...existing, name, aesthetic, preferred_fit, favorite_colors, budget_tier, updated_at });
          }
          return { success: true };
        }
        if (normalized.startsWith("INSERT INTO clothing_items")) {
          const [id, user_id, data, updated_at] = params;
          clothing.set(`${user_id}:${id}`, { id, user_id, data, updated_at });
          return { success: true };
        }
        if (normalized.startsWith("DELETE FROM clothing_items")) {
          const [user_id, id] = params;
          clothing.delete(`${user_id}:${id}`);
          return { success: true };
        }
        if (normalized.startsWith("INSERT INTO outfits")) {
          const [id, user_id, data, updated_at] = params;
          outfits.set(`${user_id}:${id}`, { id, user_id, data, updated_at });
          return { success: true };
        }
        if (normalized.startsWith("DELETE FROM outfits")) {
          const [user_id, id] = params;
          outfits.delete(`${user_id}:${id}`);
          return { success: true };
        }
        if (normalized.startsWith("INSERT INTO try_ons")) {
          const [id, user_id, data, updated_at] = params;
          tryOns.set(`${user_id}:${id}`, { id, user_id, data, updated_at });
          return { success: true };
        }
        if (normalized.startsWith("DELETE FROM try_ons")) {
          const [user_id, id] = params;
          tryOns.delete(`${user_id}:${id}`);
          return { success: true };
        }
        if (normalized.startsWith("INSERT INTO tombstones")) {
          const [user_id, id, deleted_at] = params;
          const entity_type = normalized.includes("'clothing'")
            ? "clothing"
            : normalized.includes("'outfits'")
            ? "outfits"
            : "tryOns";
          tombstones.set(`${user_id}:${entity_type}:${id}`, {
            user_id,
            entity_type,
            entity_id: id,
            deleted_at,
          });
          return { success: true };
        }
        if (normalized.startsWith("DELETE FROM tombstones")) {
          const [user_id, id] = params;
          const entity_type = normalized.includes("'clothing'")
            ? "clothing"
            : normalized.includes("'outfits'")
            ? "outfits"
            : "tryOns";
          tombstones.delete(`${user_id}:${entity_type}:${id}`);
          return { success: true };
        }
        return { success: true };
      },
    };
    return stmt;
  };

  const mockDb = {
    prepare(sql: string) {
      return makeStmt(sql);
    },
  } as unknown as D1Database;

  const mockR2 = {
    async put(key: string, value: Uint8Array, options?: { httpMetadata?: { contentType?: string } }) {
      r2.set(key, {
        body: value,
        contentType: options?.httpMetadata?.contentType || "application/octet-stream",
      });
    },
    async get(key: string) {
      const entry = r2.get(key);
      if (!entry) return null;
      return {
        body: entry.body,
        httpMetadata: { contentType: entry.contentType },
      };
    },
  } as unknown as R2Bucket;

  return {
    DB: mockDb,
    IMAGES: mockR2,
    JWT_SECRET: "test-secret-key-for-ci",
  };
}

async function req(env: Env, method: string, path: string, body?: unknown, token?: string) {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (token) headers["Authorization"] = `Bearer ${token}`;
  const request = new Request(`https://api.aicloset.test${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const res = await worker.fetch(request, env);
  const contentType = res.headers.get("Content-Type") || "";
  const data = contentType.includes("application/json") ? await res.json() : await res.arrayBuffer();
  return { status: res.status, data, headers: res.headers };
}

test("health endpoint reports D1 and R2 readiness", async () => {
  const env = createMockEnv();
  const res = await req(env, "GET", "/health");
  assert.equal(res.status, 200);
  assert.equal((res.data as any).status, "ok");
  assert.equal((res.data as any).d1, true);
  assert.equal((res.data as any).r2, true);
});

test("multi-user signup, duplicate rejection, signin, and wardrobe isolation", async () => {
  const env = createMockEnv();

  // User A signs up
  const signupA = await req(env, "POST", "/auth/signup", {
    name: "Mustafa",
    email: "mustafa@example.com",
    password: "secret123",
    aesthetic: "Minimalist",
  });
  assert.equal(signupA.status, 201);
  const tokenA = (signupA.data as any).token;
  assert.ok(tokenA);

  // Duplicate email rejected
  const dup = await req(env, "POST", "/auth/signup", {
    name: "Other",
    email: "mustafa@example.com",
    password: "secret123",
  });
  assert.equal(dup.status, 409);

  // Wrong password rejected
  const badLogin = await req(env, "POST", "/auth/signin", {
    email: "mustafa@example.com",
    password: "wrong",
  });
  assert.equal(badLogin.status, 401);

  // User B (a friend) signs up on their phone
  const signupB = await req(env, "POST", "/auth/signup", {
    name: "Friend",
    email: "friend@example.com",
    password: "friendpass",
    aesthetic: "Streetwear",
  });
  assert.equal(signupB.status, 201);
  const tokenB = (signupB.data as any).token;

  // User A adds a clothing item
  const putItemA = await req(
    env,
    "PUT",
    "/api/clothing/item-1",
    { id: "item-1", category: "Tops", subcategory: "T-Shirts", color: ["White"] },
    tokenA
  );
  assert.equal(putItemA.status, 200);

  // User B syncs: must NOT see User A's item
  const syncB = await req(env, "GET", "/api/sync", undefined, tokenB);
  assert.equal(syncB.status, 200);
  assert.equal((syncB.data as any).clothingItems.length, 0);

  // User B cannot delete User A's item
  await req(env, "DELETE", "/api/clothing/item-1", undefined, tokenB);
  const syncA = await req(env, "GET", "/api/sync", undefined, tokenA);
  assert.equal((syncA.data as any).clothingItems.length, 1);
  assert.equal((syncA.data as any).clothingItems[0].id, "item-1");
});

test("R2 image upload and public fetch", async () => {
  const env = createMockEnv();
  const signup = await req(env, "POST", "/auth/signup", {
    name: "Mustafa",
    email: "r2test@example.com",
    password: "secret123",
  });
  const token = (signup.data as any).token;

  const samplePngBase64 = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  const uploadRes = await req(env, "POST", "/api/images", { image_base64: samplePngBase64 }, token);
  assert.equal(uploadRes.status, 201);
  const imageUrl = new URL((uploadRes.data as any).url);

  const fetchRes = await req(env, "GET", imageUrl.pathname);
  assert.equal(fetchRes.status, 200);
  assert.equal(fetchRes.headers.get("Content-Type"), "image/png");
  assert.ok((fetchRes.data as ArrayBuffer).byteLength > 10);

  // Invalid base64 returns 400 instead of 500
  const badUpload = await req(env, "POST", "/api/images", { image_base64: "not-valid-base64!!!" }, token);
  assert.equal(badUpload.status, 400);
});

test("tombstones record deletions and clear on re-upsert", async () => {
  const env = createMockEnv();
  const signup = await req(env, "POST", "/auth/signup", {
    name: "Mustafa",
    email: "tombstone@example.com",
    password: "secret123",
  });
  const token = (signup.data as any).token;

  await req(
    env,
    "PUT",
    "/api/clothing/item-del",
    { id: "item-del", category: "Tops", updatedAt: "2026-01-01T00:00:00.000Z" },
    token
  );

  await req(env, "DELETE", "/api/clothing/item-del", undefined, token);
  const syncAfterDelete = await req(env, "GET", "/api/sync", undefined, token);
  assert.equal(syncAfterDelete.status, 200);
  assert.equal((syncAfterDelete.data as any).clothingItems.length, 0);
  assert.equal((syncAfterDelete.data as any).deleted.clothing.length, 1);
  assert.equal((syncAfterDelete.data as any).deleted.clothing[0].id, "item-del");

  // Re-putting the item clears its tombstone
  await req(
    env,
    "PUT",
    "/api/clothing/item-del",
    { id: "item-del", category: "Tops", updatedAt: "2026-01-02T00:00:00.000Z" },
    token
  );
  const syncAfterReput = await req(env, "GET", "/api/sync", undefined, token);
  assert.equal((syncAfterReput.data as any).clothingItems.length, 1);
  assert.equal((syncAfterReput.data as any).deleted.clothing.length, 0);
});

test("POST /api/ai/refine never silently fakes success when AI is unavailable", async () => {
  const env = createMockEnv();
  const signup = await req(env, "POST", "/auth/signup", {
    name: "Mustafa",
    email: "refinefail@example.com",
    password: "secret123",
  });
  const token = (signup.data as any).token;
  const samplePngBase64 =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

  const res = await req(env, "POST", "/api/ai/refine", { image_base64: samplePngBase64 }, token);
  assert.equal(res.status, 502);
  assert.equal((res.data as any).refined, false);
  assert.ok((res.data as any).error);
});

test("POST /api/ai/refine removes background from JPEG, straightens, and outputs pure #FFFFFF studio PNG", async () => {
  // Create a 32x32 opaque JPEG with a light gray background and a tilted dark blue garment block
  const w = 32;
  const h = 32;
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      const inGarment = x >= 11 && x <= 20 && y >= 6 && y <= 25;
      rgba[p] = inGarment ? 25 : 220;
      rgba[p + 1] = inGarment ? 45 : 216;
      rgba[p + 2] = inGarment ? 130 : 210;
      rgba[p + 3] = 255;
    }
  }
  const encodedJpeg = jpeg.encode({ data: rgba, width: w, height: h }, 95);
  const jpegDataUri = `data:image/jpeg;base64,${uint8ToBase64(new Uint8Array(encodedJpeg.data))}`;

  const env = createMockEnv();
  const signup = await req(env, "POST", "/auth/signup", {
    name: "Mustafa",
    email: "refineok@example.com",
    password: "secret123",
  });
  const token = (signup.data as any).token;

  const res = await req(
    env,
    "POST",
    "/api/ai/refine",
    { image_base64: jpegDataUri, auto_straighten: true, white_bg: true, size: 256 },
    token
  );
  assert.equal(res.status, 200);
  assert.equal((res.data as any).refined, true);
  assert.equal((res.data as any).mode, "cloud-studio");
  assert.ok((res.data as any).url.includes("/images/"));

  // Verify the stored PNG is 256x256 and corners are pure #FFFFFF
  const imgUrl = new URL((res.data as any).url);
  const fetched = await req(env, "GET", imgUrl.pathname);
  assert.equal(fetched.status, 200);
  const decoded = await decodePng(new Uint8Array(fetched.data as ArrayBuffer));
  assert.equal(decoded.width, 256);
  assert.equal(decoded.height, 256);
  assert.equal(decoded.rgba[0], 255);
  assert.equal(decoded.rgba[1], 255);
  assert.equal(decoded.rgba[2], 255);
  assert.equal(decoded.rgba[3], 255);

  // Also verify center pixel is the dark garment (not washed out to white)
  const centerIdx = (128 * 256 + 128) * 4;
  assert.ok(decoded.rgba[centerIdx] < 100);
});

test("extractJsonObject unwraps object response and OpenAI-style choices envelope", () => {
  const objResponse = extractJsonObject<{ ideas: unknown[] }>({
    id: "chatcmpl-1",
    response: { ideas: [{ title: "Test" }] },
  });
  assert.ok(objResponse && Array.isArray(objResponse.ideas) && objResponse.ideas.length === 1);

  const choicesResponse = extractJsonObject<{ color: string }>({
    choices: [{ message: { content: '```json\n{"color":"Black"}\n```' } }],
  });
  assert.equal(choicesResponse?.color, "Black");
});

test("AI vision endpoints: categorize, deconstruct-outfit, rate-look, analyze-purchase, and pinterest-ideas", async () => {
  const env = createMockEnv();
  env.AI = {
    async run(model: string, input: Record<string, unknown>) {
      const prompt = JSON.stringify(input);
      if (model.includes("llama-3.1-8b")) {
        return {
          response: JSON.stringify({
            ideas: [
              {
                title: "Clean Editorial",
                description: "Pair the white tee with tailored navy trousers.",
                pinterestQuery: "white tee navy trousers minimalist outfit",
              },
            ],
          }),
        };
      }
      if (prompt.includes("Reverse-engineer")) {
        return {
          response: JSON.stringify({
            overallVibe: "Minimalist Streetwear",
            pieces: [
              {
                name: "Black Sunglasses",
                category: "Accessories",
                subcategory: "Glasses",
                color: ["Black"],
                styleNotes: "Acetate frame",
                searchQuery: "black acetate sunglasses",
              },
              {
                name: "Cream Knit Sweater",
                category: "Tops",
                subcategory: "Sweaters/Knits",
                color: ["Beige"],
                styleNotes: "Relaxed ribbed knit",
                searchQuery: "cream ribbed knit sweater",
              },
            ],
          }),
        };
      }
      if (prompt.includes("Rate this outfit")) {
        return {
          response: JSON.stringify({
            score: 8.7,
            headline: "Sharp tonal layering",
            strengths: ["Great contrast", "Clean fit"],
            improvements: ["Add a watch"],
            swapSuggestions: [
              {
                targetCategory: "Footwear",
                suggestion: "Swap in white leather sneakers",
                recommendedColor: "White",
              },
            ],
          }),
        };
      }
      return {
        response: JSON.stringify({
          category: "Tops",
          subcategory: "Sweaters/Knits",
          color: ["Beige", "White"],
          season: ["Spring/Fall", "Winter"],
          occasion: ["Casual", "Work"],
        }),
      };
    },
  };

  const signup = await req(env, "POST", "/auth/signup", {
    name: "Mustafa",
    email: "aiendpoints@example.com",
    password: "secret123",
  });
  const token = (signup.data as any).token;
  const img =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

  const catRes = await req(env, "POST", "/api/ai/categorize", { image_base64: img }, token);
  assert.equal(catRes.status, 200);
  assert.equal((catRes.data as any).source, "workers-ai");
  assert.equal((catRes.data as any).subcategory, "Sweaters/Knits");
  assert.deepEqual((catRes.data as any).color, ["Beige", "White"]);

  const decRes = await req(env, "POST", "/api/ai/deconstruct-outfit", { image_base64: img }, token);
  assert.equal(decRes.status, 200);
  assert.equal((decRes.data as any).overallVibe, "Minimalist Streetwear");
  assert.equal((decRes.data as any).pieces.length, 2);

  const rateRes = await req(
    env,
    "POST",
    "/api/ai/rate-look",
    { image_base64: img, occasion: "Work" },
    token
  );
  assert.equal(rateRes.status, 200);
  assert.equal((rateRes.data as any).score, 8.7);
  assert.equal((rateRes.data as any).swapSuggestions.length, 1);

  const buyRes = await req(env, "POST", "/api/ai/analyze-purchase", { image_base64: img }, token);
  assert.equal(buyRes.status, 200);
  assert.equal((buyRes.data as any).category, "Tops");

  const pinRes = await req(
    env,
    "POST",
    "/api/ai/pinterest-ideas",
    {
      items: [
        { category: "Tops", subcategory: "T-Shirts", color: ["White"] },
        { category: "Bottoms", subcategory: "Trousers", color: ["Blue"] },
      ],
      aesthetic: "Minimalist",
    },
    token
  );
  assert.equal(pinRes.status, 200);
  assert.equal((pinRes.data as any).ideas.length, 1);
});
