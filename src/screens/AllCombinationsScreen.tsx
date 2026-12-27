import React, { useContext, useMemo, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Image,
  Alert,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useNavigation } from "@react-navigation/native";
import { v4 as uuidv4 } from "uuid";
import { ClothingContext } from "../contexts/ClothingContext";
import { OutfitContext } from "../contexts/OutfitContext";
import { generateAllCombinations, OutfitCombination } from "../services/OutfitCombinationEngine";
import { occasions, seasons } from "../data/options";
import { colors } from "../styles/colors";
import { typography } from "../styles/globalStyles";

export default function AllCombinationsScreen() {
  const navigation = useNavigation<any>();
  const clothingCtx = useContext(ClothingContext);
  const outfitCtx = useContext(OutfitContext);
  const clothingItems = clothingCtx?.clothingItems || [];

  const [selectedOccasion, setSelectedOccasion] = useState<string>("All");
  const [selectedSeason, setSelectedSeason] = useState<string>("All");
  const [lockedItemId, setLockedItemId] = useState<string | undefined>(undefined);

  const combinations = useMemo(
    () =>
      generateAllCombinations(clothingItems, {
        occasion: selectedOccasion,
        season: selectedSeason,
        lockedItemId,
        includeOuterwear: true,
        maxResults: 60,
      }),
    [clothingItems, selectedOccasion, selectedSeason, lockedItemId]
  );

  const handleSaveCombo = (combo: OutfitCombination) => {
    if (!outfitCtx) return;
    const now = new Date().toISOString();
    const coverUri =
      combo.items.find((i) => i.refinedWhiteBgUri || i.backgroundRemovedImageUri || i.imageUri)
        ?.refinedWhiteBgUri ||
      combo.items[0]?.backgroundRemovedImageUri ||
      combo.items[0]?.imageUri ||
      "";

    outfitCtx.addOutfit({
      id: uuidv4(),
      imageUri: coverUri,
      createdAt: now,
      updatedAt: now,
      clothingItems: combo.items.map((item, idx) => ({
        id: item.id,
        transform: { x: 0, y: idx * 70, scale: 1, rotation: 0 },
        zIndex: idx + 1,
      })),
      tags: ["auto-combo", combo.matchLabel],
      season: combo.seasons.length > 0 ? combo.seasons : ["Spring/Fall"],
      occasion: combo.occasions.length > 0 ? combo.occasions : ["Casual"],
    });
    Alert.alert("Saved to Outfits", `${combo.matchLabel} (${combo.score}%) saved!`);
  };

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn}>
          <Text style={styles.backText}>Back</Text>
        </TouchableOpacity>
        <Text style={styles.title}>All Combinations</Text>
        <View style={styles.countPill}>
          <Text style={styles.countText}>{combinations.length}</Text>
        </View>
      </View>

      <View style={styles.filterBlock}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
          {["All", ...occasions].map((occ) => (
            <TouchableOpacity
              key={occ}
              style={[styles.chip, selectedOccasion === occ && styles.chipActive]}
              onPress={() => setSelectedOccasion(occ)}
            >
              <Text style={[styles.chipText, selectedOccasion === occ && styles.chipTextActive]}>
                {occ}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
          {["All", ...seasons].map((sea) => (
            <TouchableOpacity
              key={sea}
              style={[styles.chip, selectedSeason === sea && styles.chipActive]}
              onPress={() => setSelectedSeason(sea)}
            >
              <Text style={[styles.chipText, selectedSeason === sea && styles.chipTextActive]}>
                {sea}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>

        {clothingItems.length > 0 && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
            <TouchableOpacity
              style={[styles.chip, !lockedItemId && styles.chipActive]}
              onPress={() => setLockedItemId(undefined)}
            >
              <Text style={[styles.chipText, !lockedItemId && styles.chipTextActive]}>
                Any Piece
              </Text>
            </TouchableOpacity>
            {clothingItems.map((item) => {
              const label = `${item.color[0] || ""} ${item.subcategory || item.category}`.trim();
              const active = lockedItemId === item.id;
              return (
                <TouchableOpacity
                  key={item.id}
                  style={[styles.chip, active && styles.chipActive]}
                  onPress={() => setLockedItemId(active ? undefined : item.id)}
                >
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>
                    With: {label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        )}
      </View>

      <ScrollView contentContainerStyle={styles.list}>
        {combinations.length === 0 ? (
          <View style={styles.emptyBox}>
            <Text style={styles.emptyTitle}>No Combinations Yet</Text>
            <Text style={styles.emptyDesc}>
              Add at least 1 Top and 1 Bottom (or a Dress) plus Footwear to your Closet, or load the
              Sample Wardrobe from Profile.
            </Text>
          </View>
        ) : (
          combinations.map((combo) => (
            <View key={combo.id} style={styles.comboCard}>
              <View style={styles.comboTopRow}>
                <View style={styles.scoreBadge}>
                  <Text style={styles.scoreText}>
                    {combo.score}% • {combo.matchLabel}
                  </Text>
                </View>
                <TouchableOpacity style={styles.saveBtn} onPress={() => handleSaveCombo(combo)}>
                  <Text style={styles.saveBtnText}>Save Outfit</Text>
                </TouchableOpacity>
              </View>

              <View style={styles.itemsRow}>
                {combo.items.map((item) => {
                  const uri =
                    item.refinedWhiteBgUri || item.backgroundRemovedImageUri || item.imageUri;
                  return (
                    <View key={item.id} style={styles.itemTile}>
                      {uri ? (
                        <Image
                          source={{ uri }}
                          style={styles.itemImage}
                          resizeMode="contain"
                        />
                      ) : (
                        <View style={styles.placeholderBox}>
                          <Text style={styles.placeholderColor}>{item.color[0] || "Item"}</Text>
                          <Text style={styles.placeholderSub} numberOfLines={2}>
                            {item.subcategory || item.category}
                          </Text>
                        </View>
                      )}
                      <Text style={styles.itemCaption} numberOfLines={1}>
                        {item.subcategory || item.category}
                      </Text>
                    </View>
                  );
                })}
              </View>

              <Text style={styles.reasonText}>{combo.reason}</Text>
            </View>
          ))
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.screen_background },
  header: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.divider_light,
  },
  backBtn: { paddingRight: 12, paddingVertical: 4 },
  backText: { fontFamily: typography.semiBold, fontSize: 15, color: colors.text_primary },
  title: { flex: 1, fontFamily: typography.bold, fontSize: 20, color: colors.text_primary },
  countPill: {
    backgroundColor: colors.primary_yellow,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  countText: { fontFamily: typography.bold, fontSize: 13, color: colors.text_primary },
  filterBlock: { paddingVertical: 8, gap: 6 },
  chipRow: { paddingHorizontal: 16, gap: 8 },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: colors.border_gray_light,
  },
  chipActive: { backgroundColor: colors.text_primary, borderColor: colors.text_primary },
  chipText: { fontFamily: typography.medium, fontSize: 12, color: colors.text_gray },
  chipTextActive: { color: "#FFFFFF" },
  list: { padding: 16, gap: 14, paddingBottom: 40 },
  emptyBox: {
    backgroundColor: "#FFFFFF",
    borderRadius: 16,
    padding: 24,
    alignItems: "center",
    borderWidth: 1,
    borderColor: colors.border_gray_light,
  },
  emptyTitle: { fontFamily: typography.bold, fontSize: 17, color: colors.text_primary, marginBottom: 6 },
  emptyDesc: { fontFamily: typography.regular, fontSize: 13, color: colors.text_gray, textAlign: "center", lineHeight: 20 },
  comboCard: {
    backgroundColor: "#FFFFFF",
    borderRadius: 18,
    padding: 14,
    borderWidth: 1,
    borderColor: colors.border_gray_light,
  },
  comboTopRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 12 },
  scoreBadge: {
    backgroundColor: colors.light_yellow,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  scoreText: { fontFamily: typography.bold, fontSize: 12, color: colors.text_primary },
  saveBtn: {
    backgroundColor: colors.text_primary,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
  },
  saveBtnText: { fontFamily: typography.semiBold, fontSize: 12, color: "#FFFFFF" },
  itemsRow: { flexDirection: "row", gap: 8, marginBottom: 10 },
  itemTile: { flex: 1, alignItems: "center" },
  itemImage: {
    width: "100%",
    height: 88,
    backgroundColor: "#FFFFFF",
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#EFEFEF",
  },
  placeholderBox: {
    width: "100%",
    height: 88,
    backgroundColor: "#FFFFFF",
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#EFEFEF",
    alignItems: "center",
    justifyContent: "center",
    padding: 6,
  },
  placeholderColor: { fontFamily: typography.bold, fontSize: 12, color: colors.text_primary },
  placeholderSub: { fontFamily: typography.regular, fontSize: 10, color: colors.text_gray, textAlign: "center" },
  itemCaption: { fontFamily: typography.medium, fontSize: 11, color: colors.text_gray, marginTop: 4 },
  reasonText: { fontFamily: typography.regular, fontSize: 12, color: colors.text_gray },
});
