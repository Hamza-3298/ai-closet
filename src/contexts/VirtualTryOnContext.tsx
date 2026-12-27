import React, { createContext, useState, useEffect, ReactNode, useContext } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { VirtualTryOnItem } from "../types/VirtualTryOn";
import { v4 as uuidv4 } from "uuid";
import { AuthContext } from "./AuthContext";
import {
  cloudDeleteTryOn,
  cloudFetchAll,
  cloudUpsertTryOn,
  mergeWithTombstones,
} from "../services/CloudSync";

type VirtualTryOnContextType = {
  recentTryOns: VirtualTryOnItem[];
  addTryOn: (tryOn: Omit<VirtualTryOnItem, "id" | "createdAt" | "updatedAt">) => Promise<void>;
  clearHistory: () => Promise<void>;
  deleteHistoryItems: (ids: Set<string>) => Promise<void>;
};

export const VirtualTryOnContext = createContext<VirtualTryOnContextType | null>(null);

export const VirtualTryOnProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const auth = useContext(AuthContext);
  const storageKey = auth?.user ? `@try_on_history_${auth.user.id}` : "@try_on_history";
  const pendingDeletesKey = auth?.user
    ? `@pending_deletes_tryons_${auth.user.id}`
    : "@pending_deletes_tryons";
  const cloudApiUrl = auth?.cloudApiUrl || "";
  const authToken = auth?.authToken || null;
  const syncNonce = auth?.syncNonce || 0;

  const [recentTryOns, setRecentTryOns] = useState<VirtualTryOnItem[]>([]);
  const [hydratedKey, setHydratedKey] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const loadTryOns = async () => {
      try {
        const [jsonValue, pendingDeletesRaw] = await Promise.all([
          AsyncStorage.getItem(storageKey),
          AsyncStorage.getItem(pendingDeletesKey),
        ]);
        if (!active) return;
        const localTryOns: VirtualTryOnItem[] = jsonValue != null ? JSON.parse(jsonValue) : [];
        const pendingDeletes: Record<string, string> =
          pendingDeletesRaw != null ? JSON.parse(pendingDeletesRaw) : {};
        setRecentTryOns(localTryOns);
        setHydratedKey(storageKey);

        if (cloudApiUrl && authToken) {
          const remote = await cloudFetchAll(cloudApiUrl, authToken);
          if (!active || !remote.ok || !remote.data) return;

          const { merged, toPush, pendingDeleteIdsToFlush } = mergeWithTombstones(
            localTryOns,
            remote.data.tryOns,
            remote.data.deleted?.tryOns || [],
            pendingDeletes
          );

          if (!active) return;
          setRecentTryOns(merged.slice(0, 100));
          for (const item of toPush) {
            cloudUpsertTryOn(cloudApiUrl, authToken, item).catch(() => {});
          }
          if (pendingDeleteIdsToFlush.length > 0) {
            const remainingDeletes = { ...pendingDeletes };
            await Promise.all(
              pendingDeleteIdsToFlush.map(async (id) => {
                const res = await cloudDeleteTryOn(cloudApiUrl, authToken, id);
                if (res.ok) delete remainingDeletes[id];
              })
            );
            if (active) {
              await AsyncStorage.setItem(pendingDeletesKey, JSON.stringify(remainingDeletes));
            }
          }
        }
      } catch (e) {
        console.error("Error loading try-on history:", e);
        if (active) setHydratedKey(storageKey);
      }
    };
    loadTryOns();
    return () => {
      active = false;
    };
  }, [storageKey, pendingDeletesKey, cloudApiUrl, authToken, syncNonce]);

  useEffect(() => {
    if (hydratedKey !== storageKey) return;
    const saveTryOns = async () => {
      try {
        await AsyncStorage.setItem(storageKey, JSON.stringify(recentTryOns));
      } catch (e) {
        console.error("Error saving try-on history:", e);
      }
    };
    saveTryOns();
  }, [recentTryOns, storageKey, hydratedKey]);

  const addTryOn = async (tryOn: Omit<VirtualTryOnItem, "id" | "createdAt" | "updatedAt">) => {
    const now = new Date().toISOString();
    const newTryOn: VirtualTryOnItem = {
      id: uuidv4(),
      createdAt: now,
      updatedAt: now,
      ...tryOn,
    };
    setRecentTryOns((prev) => [newTryOn, ...prev].slice(0, 100));
    if (cloudApiUrl && authToken) {
      cloudUpsertTryOn(cloudApiUrl, authToken, newTryOn).catch(() => {});
    }
  };

  const recordPendingDeletes = async (ids: string[]) => {
    if (ids.length === 0) return;
    const deletedAt = new Date().toISOString();
    const raw = await AsyncStorage.getItem(pendingDeletesKey);
    const map: Record<string, string> = raw ? JSON.parse(raw) : {};
    for (const id of ids) {
      map[id] = deletedAt;
    }
    await AsyncStorage.setItem(pendingDeletesKey, JSON.stringify(map));
  };

  const clearHistory = async () => {
    try {
      const idsToDelete = recentTryOns.map((t) => t.id);
      await AsyncStorage.removeItem(storageKey);
      setRecentTryOns([]);
      if (cloudApiUrl && authToken && idsToDelete.length > 0) {
        const failedIds: string[] = [];
        await Promise.all(
          idsToDelete.map(async (id) => {
            const res = await cloudDeleteTryOn(cloudApiUrl, authToken, id).catch(() => ({ ok: false }));
            if (!res.ok) failedIds.push(id);
          })
        );
        await recordPendingDeletes(failedIds);
      }
    } catch (e) {
      console.error("Error clearing try-on history:", e);
    }
  };

  const deleteHistoryItems = async (ids: Set<string>) => {
    try {
      const updatedTryOns = recentTryOns.filter((item) => !ids.has(item.id));
      setRecentTryOns(updatedTryOns);
      if (cloudApiUrl && authToken && ids.size > 0) {
        const failedIds: string[] = [];
        await Promise.all(
          Array.from(ids).map(async (id) => {
            const res = await cloudDeleteTryOn(cloudApiUrl, authToken, id).catch(() => ({ ok: false }));
            if (!res.ok) failedIds.push(id);
          })
        );
        await recordPendingDeletes(failedIds);
      }
    } catch (e) {
      console.error("Error deleting try-on history items:", e);
      throw e;
    }
  };

  return (
    <VirtualTryOnContext.Provider value={{ recentTryOns, addTryOn, clearHistory, deleteHistoryItems }}>
      {children}
    </VirtualTryOnContext.Provider>
  );
};
