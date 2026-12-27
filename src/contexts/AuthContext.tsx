import React, { createContext, useContext, useState, useEffect, ReactNode, useCallback } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { v4 as uuidv4 } from "uuid";
import { StyleAesthetic, StoredUserRecord, UserProfile } from "../types/User";
import {
  cloudGetMe,
  cloudSignIn,
  cloudSignUp,
  cloudUpdateProfile,
  getDefaultCloudApiUrl,
  normalizeCloudUrl,
} from "../services/CloudSync";

const USERS_STORAGE_KEY = "@ai_closet_users_v1";
const SESSION_STORAGE_KEY = "@ai_closet_session_v1";
const CLOUD_TOKEN_STORAGE_KEY = "@ai_closet_cloud_token_v1";
const CLOUD_USER_STORAGE_KEY = "@ai_closet_cloud_user_v1";
const CLOUD_URL_STORAGE_KEY = "@ai_closet_cloud_url_v1";
const STUDIO_URL_STORAGE_KEY = "@ai_closet_studio_url_v1";

function hashPassword(password: string): string {
  let hash = 5381;
  for (let i = 0; i < password.length; i++) {
    hash = (hash * 33) ^ password.charCodeAt(i);
  }
  return (hash >>> 0).toString(16);
}

export interface SignUpInput {
  name: string;
  email: string;
  password: string;
  aesthetic: StyleAesthetic;
  preferredFit?: UserProfile["preferredFit"];
  budgetTier?: UserProfile["budgetTier"];
}

interface AuthContextType {
  user: UserProfile | null;
  authToken: string | null;
  isLoading: boolean;
  isCloudConnected: boolean;
  cloudApiUrl: string;
  setCloudApiUrl: (url: string) => Promise<void>;
  studioBackendUrl: string;
  setStudioBackendUrl: (url: string) => Promise<void>;
  syncNonce: number;
  triggerSync: () => void;
  signUp: (input: SignUpInput) => Promise<{ ok: boolean; error?: string }>;
  signIn: (email: string, password: string) => Promise<{ ok: boolean; error?: string }>;
  signOut: () => Promise<void>;
  updateProfile: (patch: Partial<UserProfile>) => Promise<void>;
}

export const AuthContext = createContext<AuthContextType | null>(null);

export const AuthProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [syncNonce, setSyncNonce] = useState(0);
  const [cloudApiUrl, setCloudApiUrlState] = useState(getDefaultCloudApiUrl());
  const [studioBackendUrl, setStudioBackendUrlState] = useState(
    process.env.EXPO_PUBLIC_STUDIO_API_URL || "http://localhost:8787"
  );

  useEffect(() => {
    const bootstrap = async () => {
      try {
        const [
          sessionRaw,
          usersRaw,
          savedStudioUrl,
          savedCloudUrl,
          savedCloudToken,
          savedCloudUser,
        ] = await Promise.all([
          AsyncStorage.getItem(SESSION_STORAGE_KEY),
          AsyncStorage.getItem(USERS_STORAGE_KEY),
          AsyncStorage.getItem(STUDIO_URL_STORAGE_KEY),
          AsyncStorage.getItem(CLOUD_URL_STORAGE_KEY),
          AsyncStorage.getItem(CLOUD_TOKEN_STORAGE_KEY),
          AsyncStorage.getItem(CLOUD_USER_STORAGE_KEY),
        ]);

        if (savedStudioUrl) setStudioBackendUrlState(savedStudioUrl);
        const activeCloudUrl = savedCloudUrl ? normalizeCloudUrl(savedCloudUrl) : getDefaultCloudApiUrl();
        if (activeCloudUrl) setCloudApiUrlState(activeCloudUrl);

        if (activeCloudUrl && savedCloudToken) {
          setAuthToken(savedCloudToken);
          if (savedCloudUser) {
            setUser(JSON.parse(savedCloudUser) as UserProfile);
          }
          const me = await cloudGetMe(activeCloudUrl, savedCloudToken);
          if (me.ok && me.data?.user) {
            setUser(me.data.user);
            await AsyncStorage.setItem(CLOUD_USER_STORAGE_KEY, JSON.stringify(me.data.user));
          } else if (me.status === 401) {
            setAuthToken(null);
            setUser(null);
            await AsyncStorage.multiRemove([CLOUD_TOKEN_STORAGE_KEY, CLOUD_USER_STORAGE_KEY]);
          }
        } else if (sessionRaw && usersRaw) {
          const sessionId = JSON.parse(sessionRaw) as string;
          const users = JSON.parse(usersRaw) as StoredUserRecord[];
          const found = users.find((u) => u.profile.id === sessionId);
          if (found) setUser(found.profile);
        }
      } catch (err) {
        console.error("Auth bootstrap error:", err);
      } finally {
        setIsLoading(false);
      }
    };
    bootstrap();
  }, []);

  const setStudioBackendUrl = useCallback(async (url: string) => {
    const cleaned = url.trim() || "http://localhost:8787";
    setStudioBackendUrlState(cleaned);
    await AsyncStorage.setItem(STUDIO_URL_STORAGE_KEY, cleaned);
  }, []);

  const setCloudApiUrl = useCallback(async (url: string) => {
    const cleaned = normalizeCloudUrl(url);
    setCloudApiUrlState(cleaned);
    if (cleaned) {
      await AsyncStorage.setItem(CLOUD_URL_STORAGE_KEY, cleaned);
    } else {
      await AsyncStorage.removeItem(CLOUD_URL_STORAGE_KEY);
    }
  }, []);

  const triggerSync = useCallback(() => {
    setSyncNonce((n) => n + 1);
  }, []);

  const signUp = useCallback(
    async (input: SignUpInput) => {
      const normalizedEmail = input.email.trim().toLowerCase();
      if (!input.name.trim() || !normalizedEmail.includes("@") || input.password.length < 4) {
        return { ok: false, error: "Enter your name, a valid email, and a password (4+ chars)." };
      }

      if (cloudApiUrl) {
        const res = await cloudSignUp(cloudApiUrl, {
          name: input.name.trim(),
          email: normalizedEmail,
          password: input.password,
          aesthetic: input.aesthetic,
          preferredFit: input.preferredFit || "Regular",
          budgetTier: input.budgetTier || "Mid-Range",
        });
        if (!res.ok || !res.data) {
          return { ok: false, error: res.error || "Cloud sign up failed." };
        }
        await AsyncStorage.setItem(CLOUD_TOKEN_STORAGE_KEY, res.data.token);
        await AsyncStorage.setItem(CLOUD_USER_STORAGE_KEY, JSON.stringify(res.data.user));
        setAuthToken(res.data.token);
        setUser(res.data.user);
        return { ok: true };
      }

      const usersRaw = await AsyncStorage.getItem(USERS_STORAGE_KEY);
      const users: StoredUserRecord[] = usersRaw ? JSON.parse(usersRaw) : [];

      if (users.some((u) => u.profile.email.toLowerCase() === normalizedEmail)) {
        return { ok: false, error: "An account with this email already exists. Please sign in." };
      }

      const profile: UserProfile = {
        id: uuidv4(),
        name: input.name.trim(),
        email: normalizedEmail,
        aesthetic: input.aesthetic,
        preferredFit: input.preferredFit || "Regular",
        favoriteColors: ["Black", "White", "Beige"],
        budgetTier: input.budgetTier || "Mid-Range",
        createdAt: new Date().toISOString(),
      };

      const record: StoredUserRecord = {
        profile,
        passwordHash: hashPassword(input.password),
      };

      await AsyncStorage.setItem(USERS_STORAGE_KEY, JSON.stringify([...users, record]));
      await AsyncStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(profile.id));
      setUser(profile);
      return { ok: true };
    },
    [cloudApiUrl]
  );

  const signIn = useCallback(
    async (email: string, password: string) => {
      const normalizedEmail = email.trim().toLowerCase();

      if (cloudApiUrl) {
        const res = await cloudSignIn(cloudApiUrl, normalizedEmail, password);
        if (!res.ok || !res.data) {
          return { ok: false, error: res.error || "Invalid email or password." };
        }
        await AsyncStorage.setItem(CLOUD_TOKEN_STORAGE_KEY, res.data.token);
        await AsyncStorage.setItem(CLOUD_USER_STORAGE_KEY, JSON.stringify(res.data.user));
        setAuthToken(res.data.token);
        setUser(res.data.user);
        return { ok: true };
      }

      const usersRaw = await AsyncStorage.getItem(USERS_STORAGE_KEY);
      const users: StoredUserRecord[] = usersRaw ? JSON.parse(usersRaw) : [];
      const found = users.find((u) => u.profile.email.toLowerCase() === normalizedEmail);
      if (!found || found.passwordHash !== hashPassword(password)) {
        return { ok: false, error: "Invalid email or password." };
      }
      await AsyncStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(found.profile.id));
      setUser(found.profile);
      return { ok: true };
    },
    [cloudApiUrl]
  );

  const signOut = useCallback(async () => {
    await AsyncStorage.multiRemove([
      SESSION_STORAGE_KEY,
      CLOUD_TOKEN_STORAGE_KEY,
      CLOUD_USER_STORAGE_KEY,
    ]);
    setAuthToken(null);
    setUser(null);
  }, []);

  const updateProfile = useCallback(
    async (patch: Partial<UserProfile>) => {
      if (!user) return;
      const updated = { ...user, ...patch };
      setUser(updated);

      if (cloudApiUrl && authToken) {
        await AsyncStorage.setItem(CLOUD_USER_STORAGE_KEY, JSON.stringify(updated));
        const res = await cloudUpdateProfile(cloudApiUrl, authToken, patch);
        if (res.ok && res.data?.user) {
          setUser(res.data.user);
          await AsyncStorage.setItem(CLOUD_USER_STORAGE_KEY, JSON.stringify(res.data.user));
        }
        return;
      }

      const usersRaw = await AsyncStorage.getItem(USERS_STORAGE_KEY);
      const users: StoredUserRecord[] = usersRaw ? JSON.parse(usersRaw) : [];
      const nextUsers = users.map((u) =>
        u.profile.id === user.id ? { ...u, profile: updated } : u
      );
      await AsyncStorage.setItem(USERS_STORAGE_KEY, JSON.stringify(nextUsers));
    },
    [user, cloudApiUrl, authToken]
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        authToken,
        isLoading,
        isCloudConnected: Boolean(cloudApiUrl && authToken),
        cloudApiUrl,
        setCloudApiUrl,
        studioBackendUrl,
        setStudioBackendUrl,
        syncNonce,
        triggerSync,
        signUp,
        signIn,
        signOut,
        updateProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = (): AuthContextType => {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
};
