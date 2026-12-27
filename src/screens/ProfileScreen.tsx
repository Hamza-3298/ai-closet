import React, { useContext, useEffect, useMemo, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Alert,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import * as Updates from "expo-updates";
import { useAuth } from "../contexts/AuthContext";
import { ClothingContext } from "../contexts/ClothingContext";
import { OutfitContext } from "../contexts/OutfitContext";
import { generateAllCombinations } from "../services/OutfitCombinationEngine";
import { cloudCheckHealth } from "../services/CloudSync";
import { StyleAesthetic, UserProfile } from "../types/User";
import { colors } from "../styles/colors";
import { typography } from "../styles/globalStyles";

const AESTHETICS: StyleAesthetic[] = [
  "Minimalist",
  "Smart Casual",
  "Streetwear",
  "Classic",
  "Athleisure",
  "Bold & Trendy",
];
const FITS: UserProfile["preferredFit"][] = ["Slim", "Regular", "Relaxed", "Oversized"];

export default function ProfileScreen() {
  const {
    user,
    authToken,
    signOut,
    updateProfile,
    studioBackendUrl,
    setStudioBackendUrl,
    cloudApiUrl,
    setCloudApiUrl,
    isCloudConnected,
    triggerSync,
  } = useAuth();
  const clothingCtx = useContext(ClothingContext);
  const outfitCtx = useContext(OutfitContext);
  const [urlInput, setUrlInput] = useState(studioBackendUrl);
  const [cloudUrlInput, setCloudUrlInput] = useState(cloudApiUrl);
  const [savedNotice, setSavedNotice] = useState(false);
  const [cloudNotice, setCloudNotice] = useState<string | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);

  useEffect(() => {
    setUrlInput(studioBackendUrl);
  }, [studioBackendUrl]);

  useEffect(() => {
    setCloudUrlInput(cloudApiUrl);
  }, [cloudApiUrl]);

  const handleSaveCloudUrl = async () => {
    await setCloudApiUrl(cloudUrlInput);
    const cleaned = cloudUrlInput.trim();
    if (!cleaned) {
      setCloudNotice("Cleared (Local-Only)");
      setTimeout(() => setCloudNotice(null), 2500);
      return;
    }
    const health = await cloudCheckHealth(cleaned);
    if (health.ok) {
      if (authToken) {
        setCloudNotice("Connected to Cloudflare");
        triggerSync();
      } else {
        setCloudNotice("Server reachable! Sign out and Sign In to sync with Cloudflare.");
      }
    } else {
      setCloudNotice("Saved (Server unreachable)");
    }
    setTimeout(() => setCloudNotice(null), 4000);
  };

  const handleCheckOtaUpdate = async () => {
    if (!Updates.isEnabled) {
      Alert.alert(
        "Development Mode",
        "Automatic OTA updates are active in EAS Preview/Production builds."
      );
      return;
    }
    setCheckingUpdate(true);
    try {
      const check = await Updates.checkForUpdateAsync();
      if (!check.isAvailable) {
        Alert.alert("Up to Date", "You already have the latest version from GitHub.");
        return;
      }
      await Updates.fetchUpdateAsync();
      Alert.alert("Update Downloaded", "Restarting app to apply the latest update...", [
        { text: "Restart Now", onPress: () => Updates.reloadAsync() },
      ]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not check for updates.";
      Alert.alert("Update Check Failed", msg);
    } finally {
      setCheckingUpdate(false);
    }
  };

  const clothingItems = clothingCtx?.clothingItems || [];
  const outfits = outfitCtx?.outfits || [];
  const comboCount = useMemo(
    () => generateAllCombinations(clothingItems, { maxResults: 200 }).length,
    [clothingItems]
  );

  const handleSaveStudioUrl = async () => {
    await setStudioBackendUrl(urlInput);
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2000);
  };

  const handleLoadSample = () => {
    clothingCtx?.loadSampleWardrobe();
    Alert.alert("Sample Wardrobe Loaded", "7 studio essentials added so you can explore All Combinations and Stylist right away.");
  };

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <ScrollView contentContainerStyle={styles.container}>
        <Text style={styles.pageTitle}>My Profile</Text>

        <View style={styles.profileCard}>
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>{(user?.name || "U").charAt(0).toUpperCase()}</Text>
          </View>
          <View style={styles.profileInfo}>
            <Text style={styles.name}>{user?.name || "Style Member"}</Text>
            <Text style={styles.email}>{user?.email || ""}</Text>
          </View>
        </View>

        <View style={styles.statsRow}>
          <View style={styles.statBox}>
            <Text style={styles.statValue}>{clothingItems.length}</Text>
            <Text style={styles.statLabel}>Clothes</Text>
          </View>
          <View style={styles.statBox}>
            <Text style={styles.statValue}>{outfits.length}</Text>
            <Text style={styles.statLabel}>Saved Looks</Text>
          </View>
          <View style={styles.statBox}>
            <Text style={styles.statValue}>{comboCount}</Text>
            <Text style={styles.statLabel}>Possible Combos</Text>
          </View>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Style Aesthetic</Text>
          <View style={styles.chipWrap}>
            {AESTHETICS.map((a) => (
              <TouchableOpacity
                key={a}
                style={[styles.chip, user?.aesthetic === a && styles.chipActive]}
                onPress={() => updateProfile({ aesthetic: a })}
              >
                <Text style={[styles.chipText, user?.aesthetic === a && styles.chipTextActive]}>
                  {a}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Preferred Fit</Text>
          <View style={styles.chipWrap}>
            {FITS.map((fit) => (
              <TouchableOpacity
                key={fit}
                style={[styles.chip, user?.preferredFit === fit && styles.chipActive]}
                onPress={() => updateProfile({ preferredFit: fit })}
              >
                <Text style={[styles.chipText, user?.preferredFit === fit && styles.chipTextActive]}>
                  {fit}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>

        <View style={styles.section}>
          <View style={styles.sectionHeaderRow}>
            <Text style={styles.sectionTitle}>Cloudflare Multi-User Sync</Text>
            <View style={[styles.statusBadge, isCloudConnected ? styles.statusOnline : styles.statusLocal]}>
              <Text style={styles.statusText}>
                {isCloudConnected ? "Synced" : "Local-Only"}
              </Text>
            </View>
          </View>
          <Text style={styles.helperText}>
            Connect your Cloudflare Worker URL so you and your friends can each create accounts,
            back up wardrobes to D1 + R2, and sync across phones.
          </Text>
          <View style={styles.urlRow}>
            <TextInput
              style={styles.urlInput}
              value={cloudUrlInput}
              onChangeText={setCloudUrlInput}
              autoCapitalize="none"
              autoCorrect={false}
              placeholder="https://ai-closet-api.your-subdomain.workers.dev"
            />
            <TouchableOpacity style={styles.saveBtn} onPress={handleSaveCloudUrl}>
              <Text style={styles.saveBtnText}>Save</Text>
            </TouchableOpacity>
          </View>
          {cloudNotice && <Text style={styles.noticeText}>{cloudNotice}</Text>}
          {isCloudConnected && (
            <TouchableOpacity
              style={styles.syncNowBtn}
              onPress={() => {
                triggerSync();
                setCloudNotice("Syncing...");
                setTimeout(() => setCloudNotice(null), 1500);
              }}
            >
              <Text style={styles.syncNowText}>Sync Wardrobe Now</Text>
            </TouchableOpacity>
          )}
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>White-Background Studio Server (Optional)</Text>
          <Text style={styles.helperText}>
            Run studio-backend/server.py on your computer to auto-straighten clothes and place them
            on pure white backgrounds for free. On iPhone, use your computer LAN IP (e.g.
            http://192.168.1.50:8787).
          </Text>
          <View style={styles.urlRow}>
            <TextInput
              style={styles.urlInput}
              value={urlInput}
              onChangeText={setUrlInput}
              autoCapitalize="none"
              placeholder="http://localhost:8787"
            />
            <TouchableOpacity style={styles.saveBtn} onPress={handleSaveStudioUrl}>
              <Text style={styles.saveBtnText}>{savedNotice ? "Saved" : "Save"}</Text>
            </TouchableOpacity>
          </View>
        </View>

        {clothingItems.length === 0 && (
          <TouchableOpacity style={styles.sampleBtn} onPress={handleLoadSample}>
            <Text style={styles.sampleBtnText}>Load 7 Sample Wardrobe Essentials</Text>
          </TouchableOpacity>
        )}

        <TouchableOpacity
          style={styles.syncNowBtn}
          onPress={handleCheckOtaUpdate}
          disabled={checkingUpdate}
        >
          <Text style={styles.syncNowText}>
            {checkingUpdate ? "Checking for Updates..." : "Check for App Updates"}
          </Text>
        </TouchableOpacity>

        <TouchableOpacity style={[styles.signOutBtn, { marginTop: 12 }]} onPress={signOut}>
          <Text style={styles.signOutText}>Sign Out</Text>
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.screen_background },
  container: { padding: 20, paddingBottom: 40 },
  pageTitle: { fontFamily: typography.bold, fontSize: 26, color: colors.text_primary, marginBottom: 16 },
  profileCard: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#FFFFFF",
    padding: 16,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border_gray_light,
    marginBottom: 14,
  },
  avatar: {
    width: 54,
    height: 54,
    borderRadius: 27,
    backgroundColor: colors.primary_yellow,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 14,
  },
  avatarText: { fontFamily: typography.bold, fontSize: 22, color: colors.text_primary },
  profileInfo: { flex: 1 },
  name: { fontFamily: typography.bold, fontSize: 18, color: colors.text_primary },
  email: { fontFamily: typography.regular, fontSize: 13, color: colors.text_gray, marginTop: 2 },
  statsRow: { flexDirection: "row", gap: 10, marginBottom: 20 },
  statBox: {
    flex: 1,
    backgroundColor: "#FFFFFF",
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: "center",
    borderWidth: 1,
    borderColor: colors.border_gray_light,
  },
  statValue: { fontFamily: typography.bold, fontSize: 20, color: colors.text_primary },
  statLabel: { fontFamily: typography.medium, fontSize: 12, color: colors.text_gray, marginTop: 2 },
  section: {
    backgroundColor: "#FFFFFF",
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: colors.border_gray_light,
    marginBottom: 14,
  },
  sectionTitle: { fontFamily: typography.bold, fontSize: 15, color: colors.text_primary, marginBottom: 10 },
  sectionHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 10,
  },
  statusBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  statusOnline: { backgroundColor: "#DCFCE7" },
  statusLocal: { backgroundColor: colors.tag_light },
  statusText: { fontFamily: typography.bold, fontSize: 11, color: colors.text_primary },
  noticeText: {
    fontFamily: typography.medium,
    fontSize: 12,
    color: colors.text_primary,
    marginTop: 8,
  },
  syncNowBtn: {
    marginTop: 10,
    backgroundColor: colors.tag_light,
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: "center",
    borderWidth: 1,
    borderColor: colors.border_gray_light,
  },
  syncNowText: { fontFamily: typography.semiBold, fontSize: 13, color: colors.text_primary },
  helperText: { fontFamily: typography.regular, fontSize: 12, color: colors.text_gray, lineHeight: 18, marginBottom: 10 },
  chipWrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: colors.tag_light,
    borderWidth: 1,
    borderColor: colors.border_gray_light,
  },
  chipActive: { backgroundColor: colors.text_primary, borderColor: colors.text_primary },
  chipText: { fontFamily: typography.medium, fontSize: 12, color: colors.text_gray },
  chipTextActive: { color: "#FFFFFF" },
  urlRow: { flexDirection: "row", gap: 8 },
  urlInput: {
    flex: 1,
    backgroundColor: colors.screen_background,
    borderWidth: 1,
    borderColor: colors.border_gray_light,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontFamily: typography.regular,
    fontSize: 13,
    color: colors.text_primary,
  },
  saveBtn: {
    backgroundColor: colors.text_primary,
    borderRadius: 10,
    paddingHorizontal: 16,
    justifyContent: "center",
  },
  saveBtnText: { fontFamily: typography.semiBold, fontSize: 13, color: "#FFFFFF" },
  sampleBtn: {
    backgroundColor: colors.primary_yellow,
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: "center",
    marginBottom: 12,
  },
  sampleBtnText: { fontFamily: typography.bold, fontSize: 14, color: colors.text_primary },
  signOutBtn: {
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: "center",
    borderWidth: 1,
    borderColor: colors.primary_red,
    backgroundColor: "#FFFFFF",
  },
  signOutText: { fontFamily: typography.bold, fontSize: 14, color: colors.primary_red },
});
