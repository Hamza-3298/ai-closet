import test from "node:test";
import assert from "node:assert/strict";
import worker, { Env } from "./index";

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
