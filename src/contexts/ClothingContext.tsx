import React, {
  createContext,
  useState,
  useEffect,
  ReactNode,
  useMemo,
  useCallback,
  useContext,
  useRef,
} from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { v4 as uuidv4 } from "uuid";
import { ClothingItem, createNewClothingItem } from "../types/ClothingItem";
import { categories } from "../data/categories";
import { refineClothingImage } from "../services/BackgroundRemoval";
import { categorizeClothing } from "../services/ClothingCategorization";
import { AuthContext } from "./AuthContext";
import {
  cloudDeleteClothing,
  cloudFetchAll,
  cloudUpsertClothing,
  mergeWithTombstones,
} from "../services/CloudSync";

type CategoryCounts = {
  All: number;
  [key: string]: number;
};

type TagData = {
  tag: string;
  count: number;
}[];

type ClothingFilters = {
  category?: string;
  tags?: string[];
};

type ProcessingError = {
  message: string;
  code?: string;
};

type ProcessingCallbacks = {
  onBackgroundRemovalComplete?: () => void;
  onCategorizationComplete?: () => void;
  onError?: (error: ProcessingError) => void;
};

type ClothingContextType = {
  clothingItems: ClothingItem[];
  categoryData: CategoryCounts;
  tagData: TagData;

  activeFilters: ClothingFilters;
  filteredItems: ClothingItem[];
  setFilter: (type: keyof ClothingFilters, value: any) => void;
  clearFilters: () => void;

  getClothingItem: (id: string) => ClothingItem | undefined;
  addClothingItemFromImage: (imageUri: string, callbacks?: ProcessingCallbacks) => Promise<string>;
  refineExistingItem: (id: string) => Promise<void>;
  updateClothingItem: (item: ClothingItem) => void;
  deleteClothingItem: (id: string) => void;
  loadSampleWardrobe: () => void;
};

export const ClothingContext = createContext<ClothingContextType | null>(null);

const makeSampleWardrobe = (): ClothingItem[] => {
  const now = new Date().toISOString();
  const base = (
    titleTag: string,
    category: string,
    subcategory: string,
    color: string[],
    season: string[],
    occasion: string[]
  ): ClothingItem => ({
    id: uuidv4(),
    imageUri: "",
    backgroundRemovedImageUri: "",
    refinedWhiteBgUri: "",
    straightenAngle: 0,
    createdAt: now,
    updatedAt: now,
    category,
    subcategory,
    tags: [titleTag, "sample"],
    color,
    season,
    occasion,
    brand: "Studio Essential",
    purchaseDate: "",
    price: 0,
    processingStatus: { backgroundRemoval: "completed", categorization: "completed" },
  });

  return [
    base("White Crew Tee", "Tops", "T-Shirts", ["White"], ["Spring/Fall", "Summer"], ["Casual", "Work"]),
    base("Black Overshirt", "Tops", "Shirts", ["Black"], ["Spring/Fall", "Winter"], ["Casual", "Work", "Party"]),
    base("Navy Blazer", "Tops", "Jackets & Coats", ["Blue"], ["Spring/Fall", "Winter"], ["Work", "Formal", "Party"]),
    base("Indigo Slim Jeans", "Bottoms", "Jeans", ["Blue"], ["Spring/Fall", "Winter"], ["Casual", "Party"]),
    base("Stone Chinos", "Bottoms", "Trousers", ["Beige"], ["Spring/Fall", "Summer"], ["Work", "Casual"]),
    base("White Leather Sneakers", "Footwear", "Sneakers", ["White"], ["Spring/Fall", "Summer"], ["Casual", "Work"]),
    base("Espresso Chelsea Boots", "Footwear", "Boots", ["Brown"], ["Spring/Fall", "Winter"], ["Work", "Formal", "Party"]),
  ];
};

export const ClothingProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const auth = useContext(AuthContext);
  const storageKey = auth?.user ? `@clothing_items_${auth.user.id}` : "@clothing_items";
  const pendingDeletesKey = auth?.user
    ? `@pending_deletes_clothing_${auth.user.id}`
    : "@pending_deletes_clothing";
  const studioUrl = auth?.studioBackendUrl || "http://localhost:8787";
  const cloudApiUrl = auth?.cloudApiUrl || "";
  const authToken = auth?.authToken || null;
  const syncNonce = auth?.syncNonce || 0;

  const [clothingItems, setClothingItems] = useState<ClothingItem[]>([]);
  const [hydratedKey, setHydratedKey] = useState<string | null>(null);
  const storageKeyRef = useRef(storageKey);
  storageKeyRef.current = storageKey;
  const [activeFilters, setActiveFilters] = useState<ClothingFilters>({
    category: "All",
    tags: [],
  });

  useEffect(() => {
    let active = true;
    const loadClothingItems = async () => {
      try {
        const [jsonValue, pendingDeletesRaw] = await Promise.all([
          AsyncStorage.getItem(storageKey),
          AsyncStorage.getItem(pendingDeletesKey),
        ]);
        if (!active) return;
        const localItems: ClothingItem[] = jsonValue != null ? JSON.parse(jsonValue) : [];
        const pendingDeletes: Record<string, string> =
          pendingDeletesRaw != null ? JSON.parse(pendingDeletesRaw) : {};
        setClothingItems(localItems);
        setHydratedKey(storageKey);

        if (cloudApiUrl && authToken) {
          const remote = await cloudFetchAll(cloudApiUrl, authToken);
          if (!active || !remote.ok || !remote.data) return;

          const { merged, toPush, pendingDeleteIdsToFlush } = mergeWithTombstones(
            localItems,
            remote.data.clothingItems,
            remote.data.deleted?.clothing || [],
            pendingDeletes
          );

          if (!active) return;
          setClothingItems(merged);

          for (const item of toPush) {
            cloudUpsertClothing(cloudApiUrl, authToken, item).catch(() => {});
          }
          if (pendingDeleteIdsToFlush.length > 0) {
            const remainingDeletes = { ...pendingDeletes };
            await Promise.all(
              pendingDeleteIdsToFlush.map(async (id) => {
                const res = await cloudDeleteClothing(cloudApiUrl, authToken, id);
                if (res.ok) delete remainingDeletes[id];
              })
            );
            if (active) {
              await AsyncStorage.setItem(pendingDeletesKey, JSON.stringify(remainingDeletes));
            }
          }
        }
      } catch (e) {
        console.error("Error loading clothing items:", e);
        if (active) setHydratedKey(storageKey);
      }
    };
    loadClothingItems();
    return () => {
      active = false;
    };
  }, [storageKey, pendingDeletesKey, cloudApiUrl, authToken, syncNonce]);

  useEffect(() => {
    if (hydratedKey !== storageKey) return;
    const saveClothingItems = async () => {
      try {
        await AsyncStorage.setItem(storageKey, JSON.stringify(clothingItems));
      } catch (e) {
        console.error("Error saving clothing items:", e);
      }
    };
    saveClothingItems();
  }, [clothingItems, storageKey, hydratedKey]);

  const categoryData = useMemo(() => {
    let counts: CategoryCounts = { All: clothingItems.length };
    counts = Object.keys(categories).reduce((acc, category) => {
      acc[category] = clothingItems.reduce(
        (count, item) => (item.category === category ? count + 1 : count),
        0
      );
      return acc;
    }, counts);
    return counts;
  }, [clothingItems]);

  const tagData = useMemo(() => {
    const tagCounts = clothingItems.reduce((acc, item) => {
      item.tags.forEach((tag) => {
        acc[tag] = (acc[tag] || 0) + 1;
      });
      return acc;
    }, {} as Record<string, number>);

    return Object.entries(tagCounts)
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => b.count - a.count);
  }, [clothingItems]);

  const filteredItems = useMemo(() => {
    if (activeFilters.category === "All" && (!activeFilters.tags || activeFilters.tags.length === 0)) {
      return clothingItems;
    }
    const tagFilters = new Set(activeFilters.tags);
    return clothingItems.filter((item) => {
      if (activeFilters.category !== "All" && item.category !== activeFilters.category) {
        return false;
      }
      if (tagFilters.size > 0) {
        return Array.from(tagFilters).every((tag) => item.tags.includes(tag));
      }
      return true;
    });
  }, [clothingItems, activeFilters]);

  const setFilter = useCallback((type: keyof ClothingFilters, value: any) => {
    setActiveFilters((prev) => ({ ...prev, [type]: value }));
  }, []);

  const clearFilters = useCallback(() => {
    setActiveFilters({ category: "All", tags: [] });
  }, []);

  const getClothingItem = useCallback(
    (id: string) => clothingItems.find((item) => item.id === id),
    [clothingItems]
  );

  const addClothingItemFromImage = useCallback(
    async (imageUri: string, callbacks?: ProcessingCallbacks): Promise<string> => {
      const capturedStorageKey = storageKeyRef.current;
      const newItem: ClothingItem = {
        ...createNewClothingItem(imageUri),
        id: uuidv4(),
      };

      setClothingItems((prev) => [...prev, newItem]);

      const runPipeline = async () => {
        let workingItem: ClothingItem = { ...newItem };
        let detectedColors: string[] | undefined;
        let targetUri = imageUri;

        try {
          if (storageKeyRef.current !== capturedStorageKey) return;
          setClothingItems((prev) =>
            prev.map((item) =>
              item.id === newItem.id
                ? {
                    ...item,
                    processingStatus: { ...item.processingStatus, backgroundRemoval: "processing" },
                  }
                : item
            )
          );

          const refined = await refineClothingImage(imageUri, {
            studioUrl,
            cloudApiUrl,
            authToken,
          });
          if (storageKeyRef.current !== capturedStorageKey) return;
          targetUri = refined.uri;
          detectedColors = refined.detectedColors;

          workingItem = {
            ...workingItem,
            backgroundRemovedImageUri: refined.refined ? refined.uri : workingItem.backgroundRemovedImageUri,
            refinedWhiteBgUri: refined.refined ? refined.uri : workingItem.refinedWhiteBgUri,
            straightenAngle: refined.straightenAngle ?? 0,
            processingStatus: {
              ...workingItem.processingStatus,
              backgroundRemoval: refined.refined ? "completed" : "error",
            },
            processingError: refined.refined
              ? workingItem.processingError
              : {
                  ...workingItem.processingError,
                  backgroundRemoval: refined.error || "Studio refinement did not run.",
                },
          };

          setClothingItems((prev) =>
            prev.map((item) => (item.id === newItem.id ? workingItem : item))
          );
          if (refined.refined) {
            callbacks?.onBackgroundRemovalComplete?.();
          } else {
            callbacks?.onError?.({
              message: refined.error || "Studio refinement unavailable.",
              code: "BACKGROUND_REMOVAL_ERROR",
            });
          }
        } catch (error) {
          if (storageKeyRef.current !== capturedStorageKey) return;
          const msg = error instanceof Error ? error.message : "Refinement error";
          workingItem = {
            ...workingItem,
            processingStatus: { ...workingItem.processingStatus, backgroundRemoval: "error" },
            processingError: { ...workingItem.processingError, backgroundRemoval: msg },
          };
          setClothingItems((prev) =>
            prev.map((item) => (item.id === newItem.id ? workingItem : item))
          );
          callbacks?.onError?.({ message: msg, code: "BACKGROUND_REMOVAL_ERROR" });
        }

        try {
          if (storageKeyRef.current !== capturedStorageKey) return;
          setClothingItems((prev) =>
            prev.map((item) =>
              item.id === newItem.id
                ? {
                    ...item,
                    processingStatus: { ...item.processingStatus, categorization: "processing" },
                  }
                : item
            )
          );

          const categoryDataResult = await categorizeClothing(targetUri, detectedColors, {
            cloudApiUrl,
            authToken,
          });
          if (storageKeyRef.current !== capturedStorageKey) return;

          const finalItem: ClothingItem = {
            ...workingItem,
            ...categoryDataResult,
            updatedAt: new Date().toISOString(),
            processingStatus: { ...workingItem.processingStatus, categorization: "completed" },
          };

          setClothingItems((prev) =>
            prev.map((item) => (item.id === newItem.id ? finalItem : item))
          );

          if (cloudApiUrl && authToken) {
            cloudUpsertClothing(cloudApiUrl, authToken, finalItem)
              .then((res) => {
                if (
                  res.ok &&
                  res.syncedItem &&
                  storageKeyRef.current === capturedStorageKey
                ) {
                  setClothingItems((prev) =>
                    prev.map((item) => (item.id === newItem.id ? res.syncedItem : item))
                  );
                }
              })
              .catch(() => {});
          }
          callbacks?.onCategorizationComplete?.();
        } catch (error) {
          if (storageKeyRef.current !== capturedStorageKey) return;
          const msg = error instanceof Error ? error.message : "Categorization error";
          setClothingItems((prev) =>
            prev.map((item) =>
              item.id === newItem.id
                ? {
                    ...item,
                    processingStatus: { ...item.processingStatus, categorization: "error" },
                    processingError: { ...item.processingError, categorization: msg },
                  }
                : item
            )
          );
          callbacks?.onError?.({ message: msg, code: "CATEGORIZATION_ERROR" });
        }
      };

      runPipeline();
      return newItem.id;
    },
    [studioUrl, cloudApiUrl, authToken]
  );

  const refineExistingItem = useCallback(
    async (id: string) => {
      const existing = clothingItems.find((i) => i.id === id);
      if (!existing || !existing.imageUri) {
        throw new Error("No source image found for this item.");
      }
      const refined = await refineClothingImage(existing.imageUri, {
        studioUrl,
        cloudApiUrl,
        authToken,
      });
      if (!refined.refined) {
        throw new Error(
          refined.error || "Cloud studio refinement did not run. Check your connection and try again."
        );
      }
      const nextItem: ClothingItem = {
        ...existing,
        backgroundRemovedImageUri: refined.uri,
        refinedWhiteBgUri: refined.uri,
        straightenAngle: refined.straightenAngle ?? existing.straightenAngle ?? 0,
        color:
          refined.detectedColors && refined.detectedColors.length > 0
            ? refined.detectedColors
            : existing.color,
        updatedAt: new Date().toISOString(),
        processingStatus: { ...existing.processingStatus, backgroundRemoval: "completed" },
        processingError: { ...existing.processingError, backgroundRemoval: undefined },
      };
      setClothingItems((prev) => prev.map((item) => (item.id === id ? nextItem : item)));
      if (cloudApiUrl && authToken) {
        const res = await cloudUpsertClothing(cloudApiUrl, authToken, nextItem);
        if (res.ok && res.syncedItem) {
          setClothingItems((prev) => prev.map((item) => (item.id === id ? res.syncedItem : item)));
        }
      }
    },
    [clothingItems, studioUrl, cloudApiUrl, authToken]
  );

  const updateClothingItem = useCallback(
    (updatedItem: ClothingItem) => {
      const stamped = { ...updatedItem, updatedAt: new Date().toISOString() };
      setClothingItems((prev) =>
        prev.map((item) => (item.id === updatedItem.id ? stamped : item))
      );
      if (cloudApiUrl && authToken) {
        cloudUpsertClothing(cloudApiUrl, authToken, stamped).catch(() => {});
      }
    },
    [cloudApiUrl, authToken]
  );

  const deleteClothingItem = useCallback(
    (id: string) => {
      setClothingItems((prev) => prev.filter((item) => item.id !== id));
      if (cloudApiUrl && authToken) {
        const deletedAt = new Date().toISOString();
        cloudDeleteClothing(cloudApiUrl, authToken, id)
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

  const loadSampleWardrobe = useCallback(() => {
    setClothingItems((prev) => {
      if (prev.length > 0) return prev;
      const samples = makeSampleWardrobe();
      if (cloudApiUrl && authToken) {
        for (const item of samples) {
          cloudUpsertClothing(cloudApiUrl, authToken, item).catch(() => {});
        }
      }
      return samples;
    });
  }, [cloudApiUrl, authToken]);

  const contextValue = {
    clothingItems,
    categoryData,
    tagData,
    activeFilters,
    filteredItems,
    setFilter,
    clearFilters,
    getClothingItem,
    addClothingItemFromImage,
    refineExistingItem,
    updateClothingItem,
    deleteClothingItem,
    loadSampleWardrobe,
  };

  return <ClothingContext.Provider value={contextValue}>{children}</ClothingContext.Provider>;
};
