import React, {
  createContext,
  useState,
  useEffect,
  ReactNode,
  useMemo,
  useCallback,
  useContext,
} from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Outfit } from "../types/Outfit";
import { AuthContext } from "./AuthContext";
import {
  cloudDeleteOutfit,
  cloudFetchAll,
  cloudUpsertOutfit,
  mergeWithTombstones,
} from "../services/CloudSync";

type TagData = {
  tag: string;
  count: number;
}[];

type OutfitFilters = {
  tags?: string[];
};

type OutfitContextType = {
  outfits: Outfit[];
  tagData: TagData;

  activeFilters: OutfitFilters;
  filteredOutfits: Outfit[];
  setFilter: (type: keyof OutfitFilters, value: any) => void;
  clearFilters: () => void;

  getOutfit: (id: string) => Outfit | undefined;
  addOutfit: (outfit: Outfit) => void;
  updateOutfit: (outfit: Outfit) => void;
  deleteOutfit: (id: string) => void;

  getMaxZIndex: (outfitId: string) => number;
};

export const OutfitContext = createContext<OutfitContextType | null>(null);

export const OutfitProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const auth = useContext(AuthContext);
  const storageKey = auth?.user ? `@outfits_${auth.user.id}` : "@outfits";
  const pendingDeletesKey = auth?.user
    ? `@pending_deletes_outfits_${auth.user.id}`
    : "@pending_deletes_outfits";
  const cloudApiUrl = auth?.cloudApiUrl || "";
  const authToken = auth?.authToken || null;
  const syncNonce = auth?.syncNonce || 0;

  const [outfits, setOutfits] = useState<Outfit[]>([]);
  const [hydratedKey, setHydratedKey] = useState<string | null>(null);
  const [activeFilters, setActiveFilters] = useState<OutfitFilters>({ tags: [] });

  useEffect(() => {
    let active = true;
    const loadOutfits = async () => {
      try {
        const [jsonValue, pendingDeletesRaw] = await Promise.all([
          AsyncStorage.getItem(storageKey),
          AsyncStorage.getItem(pendingDeletesKey),
        ]);
        if (!active) return;
        const localOutfits: Outfit[] = jsonValue != null ? JSON.parse(jsonValue) : [];
        const pendingDeletes: Record<string, string> =
          pendingDeletesRaw != null ? JSON.parse(pendingDeletesRaw) : {};
        setOutfits(localOutfits);
        setHydratedKey(storageKey);

        if (cloudApiUrl && authToken) {
          const remote = await cloudFetchAll(cloudApiUrl, authToken);
          if (!active || !remote.ok || !remote.data) return;

          const { merged, toPush, pendingDeleteIdsToFlush } = mergeWithTombstones(
            localOutfits,
            remote.data.outfits,
            remote.data.deleted?.outfits || [],
            pendingDeletes
          );

          if (!active) return;
          setOutfits(merged);
          for (const outfit of toPush) {
            cloudUpsertOutfit(cloudApiUrl, authToken, outfit).catch(() => {});
          }
          if (pendingDeleteIdsToFlush.length > 0) {
            const remainingDeletes = { ...pendingDeletes };
            await Promise.all(
              pendingDeleteIdsToFlush.map(async (id) => {
                const res = await cloudDeleteOutfit(cloudApiUrl, authToken, id);
                if (res.ok) delete remainingDeletes[id];
              })
            );
            if (active) {
              await AsyncStorage.setItem(pendingDeletesKey, JSON.stringify(remainingDeletes));
            }
          }
        }
      } catch (e) {
        console.error("Error loading outfits:", e);
        if (active) setHydratedKey(storageKey);
      }
    };
    loadOutfits();
    return () => {
      active = false;
    };
  }, [storageKey, pendingDeletesKey, cloudApiUrl, authToken, syncNonce]);

  useEffect(() => {
    if (hydratedKey !== storageKey) return;
    const saveOutfits = async () => {
      try {
        await AsyncStorage.setItem(storageKey, JSON.stringify(outfits));
      } catch (e) {
        console.error("Error saving outfits:", e);
      }
    };
    saveOutfits();
  }, [outfits, storageKey, hydratedKey]);

  const tagData = useMemo(() => {
    const tagCounts = outfits.reduce((acc, outfit) => {
      outfit.tags.forEach((tag) => {
        acc[tag] = (acc[tag] || 0) + 1;
      });
      return acc;
    }, {} as Record<string, number>);

    return Object.entries(tagCounts)
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => b.count - a.count);
  }, [outfits]);

  const filteredOutfits = useMemo(() => {
    if (!activeFilters.tags || activeFilters.tags.length === 0) {
      return outfits;
    }
    const tagFilters = new Set(activeFilters.tags);
    return outfits.filter((outfit) =>
      Array.from(tagFilters).every((tag) => outfit.tags.includes(tag))
    );
  }, [outfits, activeFilters]);

  const setFilter = useCallback((type: keyof OutfitFilters, value: any) => {
    setActiveFilters((prev) => ({ ...prev, [type]: value }));
  }, []);

  const clearFilters = useCallback(() => {
    setActiveFilters({ tags: [] });
  }, []);

  const getOutfit = useCallback(
    (id: string) => outfits.find((outfit) => outfit.id === id),
    [outfits]
  );

  const addOutfit = useCallback(
    (outfit: Outfit) => {
      setOutfits((prev) => [...prev, outfit]);
      if (cloudApiUrl && authToken) {
        cloudUpsertOutfit(cloudApiUrl, authToken, outfit).catch(() => {});
      }
    },
    [cloudApiUrl, authToken]
  );

  const updateOutfit = useCallback(
    (updatedOutfit: Outfit) => {
      const stamped = { ...updatedOutfit, updatedAt: new Date().toISOString() };
      setOutfits((prev) =>
        prev.map((outfit) => (outfit.id === updatedOutfit.id ? stamped : outfit))
      );
      if (cloudApiUrl && authToken) {
        cloudUpsertOutfit(cloudApiUrl, authToken, stamped).catch(() => {});
      }
    },
    [cloudApiUrl, authToken]
  );

  const deleteOutfit = useCallback(
    (id: string) => {
      setOutfits((prev) => prev.filter((outfit) => outfit.id !== id));
      if (cloudApiUrl && authToken) {
        const deletedAt = new Date().toISOString();
        cloudDeleteOutfit(cloudApiUrl, authToken, id)
          .then(async (res) => {
            if (!res.ok) {
              const raw = await AsyncStorage.getItem(pendingDeletesKey);
              const map: Record<string, string> = raw ? JSON.parse(raw) : {};
              map[id] = deletedAt;
              await AsyncStorage.setItem(pendingDeletesKey, JSON.stringify(map));
            }
          })
          .catch(async () => {
            const raw = await AsyncStorage.getItem(pendingDeletesKey);
            const map: Record<string, string> = raw ? JSON.parse(raw) : {};
            map[id] = deletedAt;
            await AsyncStorage.setItem(pendingDeletesKey, JSON.stringify(map));
          });
      }
    },
    [cloudApiUrl, authToken, pendingDeletesKey]
  );

  const getMaxZIndex = useCallback(
    (outfitId: string) => {
      const outfit = outfits.find((o) => o.id === outfitId);
      if (!outfit) return 0;
      return Math.max(0, ...outfit.clothingItems.map((item) => item.zIndex));
    },
    [outfits]
  );

  const contextValue = {
    outfits,
    tagData,
    activeFilters,
    filteredOutfits,
    setFilter,
    clearFilters,
    getOutfit,
    addOutfit,
    updateOutfit,
    deleteOutfit,
    getMaxZIndex,
  };

  return <OutfitContext.Provider value={contextValue}>{children}</OutfitContext.Provider>;
};
