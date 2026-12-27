import React, { useContext, useEffect, useMemo, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Linking,
  ActivityIndicator,
  Image,
  Alert,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import * as ImagePicker from "expo-image-picker";
import { MaterialIcons, MaterialCommunityIcons } from "@expo/vector-icons";
import { ClothingContext } from "../contexts/ClothingContext";
import { useAuth } from "../contexts/AuthContext";
import {
  askStylistQuestion,
  getPersonalizedStyleTips,
  getShoppingSuggestions,
} from "../services/StyleAdvisor";
import {
  CityLocation,
  fetchLiveWeather,
  PRESET_CITIES,
  searchCities,
  WeatherSnapshot,
} from "../services/WeatherService";
import {
  analyzeAndEvaluatePurchase,
  buildPinterestOutfitBundle,
  DeconstructedFitResult,
  deconstructOutfit,
  getDailyWeatherOutfits,
  PinterestBundleResult,
  PurchaseEvaluationResult,
  RateLookResult,
  rateMyLook,
} from "../services/StylistFeatures";
import { ClothingItem } from "../types/ClothingItem";
import { colors } from "../styles/colors";
import { typography } from "../styles/globalStyles";

type StylistMode = "today" | "rate" | "deconstruct" | "buy" | "pinterest";

const MODE_TABS: Array<{ key: StylistMode; label: string; icon: keyof typeof MaterialIcons.glyphMap }> = [
  { key: "today", label: "Today", icon: "wb-sunny" },
  { key: "rate", label: "Rate Look", icon: "grade" },
  { key: "deconstruct", label: "Deconstruct", icon: "layers" },
  { key: "buy", label: "Buy Check", icon: "shopping-bag" },
  { key: "pinterest", label: "Pinterest", icon: "collections-bookmark" },
];

const DAILY_PLANS = ["Casual", "Work", "Formal", "Party", "Sports"];

const QUICK_PROMPTS = [
  "What should I wear today?",
  "What should I buy next?",
  "How do I style better?",
];

async function pickPhotoFromLibraryOrCamera(useCamera: boolean): Promise<string | null> {
  if (useCamera) {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) {
      Alert.alert("Camera Permission", "Allow camera access to take a photo.");
      return null;
    }
    const res = await ImagePicker.launchCameraAsync({
      mediaTypes: ["images"],
      quality: 0.8,
    });
    return res.canceled || !res.assets?.[0]?.uri ? null : res.assets[0].uri;
  }
  const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) {
    Alert.alert("Photos Permission", "Allow photo library access to pick a photo.");
    return null;
  }
  const res = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ["images"],
    quality: 0.8,
  });
  return res.canceled || !res.assets?.[0]?.uri ? null : res.assets[0].uri;
}

function getItemImageSource(item: ClothingItem): string | undefined {
  const uri = item.refinedWhiteBgUri || item.backgroundRemovedImageUri || item.imageUri;
  return uri ? uri : undefined;
}

export default function StylistScreen() {
  const { user, cloudApiUrl, authToken } = useAuth();
  const clothingCtx = useContext(ClothingContext);
  const clothingItems = clothingCtx?.clothingItems || [];
  const creds = useMemo(() => ({ cloudApiUrl, authToken }), [cloudApiUrl, authToken]);

  const [mode, setMode] = useState<StylistMode>("today");

  // Today (Weather + Daily Plan + Q&A)
  const [selectedCity, setSelectedCity] = useState<CityLocation>(PRESET_CITIES[0]);
  const [cityQuery, setCityQuery] = useState("");
  const [cityResults, setCityResults] = useState<CityLocation[]>([]);
  const [showCityPicker, setShowCityPicker] = useState(false);
  const [weather, setWeather] = useState<WeatherSnapshot | null>(null);
  const [loadingWeather, setLoadingWeather] = useState(false);
  const [dailyPlan, setDailyPlan] = useState("Casual");

  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState<string | null>(null);
  const [loadingAnswer, setLoadingAnswer] = useState(false);

  // Rate My Look
  const [ratePhotoUri, setRatePhotoUri] = useState<string | null>(null);
  const [rateResult, setRateResult] = useState<RateLookResult | null>(null);
  const [loadingRate, setLoadingRate] = useState(false);

  // Deconstruct Fit
  const [fitPhotoUri, setFitPhotoUri] = useState<string | null>(null);
  const [deconstructResult, setDeconstructResult] = useState<DeconstructedFitResult | null>(null);
  const [loadingDeconstruct, setLoadingDeconstruct] = useState(false);

  // Should I Buy This?
  const [buyPhotoUri, setBuyPhotoUri] = useState<string | null>(null);
  const [buyResult, setBuyResult] = useState<PurchaseEvaluationResult | null>(null);
  const [loadingBuy, setLoadingBuy] = useState(false);

  // Pinterest Outfit Finder
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [pinterestResult, setPinterestResult] = useState<PinterestBundleResult | null>(null);
  const [loadingPinterest, setLoadingPinterest] = useState(false);

  useEffect(() => {
    let active = true;
    setLoadingWeather(true);
    fetchLiveWeather(selectedCity)
      .then((snap) => {
        if (active && snap) setWeather(snap);
      })
      .finally(() => {
        if (active) setLoadingWeather(false);
      });
    return () => {
      active = false;
    };
  }, [selectedCity]);

  const todayOutfits = useMemo(
    () => getDailyWeatherOutfits(clothingItems, weather, dailyPlan, user),
    [clothingItems, weather, dailyPlan, user]
  );

  const buySuggestions = useMemo(
    () => getShoppingSuggestions(clothingItems, user),
    [clothingItems, user]
  );
  const styleTips = useMemo(
    () => getPersonalizedStyleTips(clothingItems, user),
    [clothingItems, user]
  );

  const handleAsk = async (promptText?: string) => {
    const q = (promptText ?? question).trim();
    if (!q) return;
    setLoadingAnswer(true);
    try {
      const res = await askStylistQuestion(q, clothingItems, user);
      setAnswer(res);
      if (!promptText) setQuestion("");
    } finally {
      setLoadingAnswer(false);
    }
  };

  const handleCitySearch = async (text: string) => {
    setCityQuery(text);
    if (!text.trim()) {
      setCityResults(PRESET_CITIES);
      return;
    }
    const found = await searchCities(text);
    setCityResults(found);
  };

  const handleRatePhoto = async (useCamera: boolean) => {
    const uri = await pickPhotoFromLibraryOrCamera(useCamera);
    if (!uri) return;
    setRatePhotoUri(uri);
    setLoadingRate(true);
    try {
      const weatherSummary = weather
        ? `${weather.temperatureC}°C, ${weather.conditionLabel}`
        : "Mild";
      const res = await rateMyLook(
        uri,
        clothingItems,
        {
          occasion: dailyPlan,
          aesthetic: user?.aesthetic || "Smart Casual",
          weatherSummary,
        },
        creds
      );
      setRateResult(res);
    } finally {
      setLoadingRate(false);
    }
  };

  const handleDeconstructPhoto = async (useCamera: boolean) => {
    const uri = await pickPhotoFromLibraryOrCamera(useCamera);
    if (!uri) return;
    setFitPhotoUri(uri);
    setLoadingDeconstruct(true);
    try {
      const res = await deconstructOutfit(uri, clothingItems, creds);
      setDeconstructResult(res);
    } finally {
      setLoadingDeconstruct(false);
    }
  };

  const handleAnalyzePurchase = async (useCamera: boolean) => {
    const uri = await pickPhotoFromLibraryOrCamera(useCamera);
    if (!uri) return;
    setBuyPhotoUri(uri);
    setLoadingBuy(true);
    try {
      const res = await analyzeAndEvaluatePurchase(uri, clothingItems, creds);
      setBuyResult(res);
    } finally {
      setLoadingBuy(false);
    }
  };

  const togglePinterestItem = (id: string) => {
    setSelectedIds((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= 6) {
        Alert.alert("Maximum 6 Pieces", "Select between 2 and 6 items for Pinterest outfit ideas.");
        return prev;
      }
      return [...prev, id];
    });
  };

  const handleFindPinterestLooks = async () => {
    if (selectedIds.length < 2) {
      Alert.alert("Select 2 to 6 Items", "Tap at least 2 closet pieces to generate Pinterest ideas.");
      return;
    }
    const chosen = clothingItems.filter((i) => selectedIds.includes(i.id));
    setLoadingPinterest(true);
    try {
      const res = await buildPinterestOutfitBundle(chosen, clothingItems, user, creds);
      setPinterestResult(res);
    } finally {
      setLoadingPinterest(false);
    }
  };

  const openUrl = (url: string) => {
    Linking.openURL(url).catch(() => {
      Alert.alert("Cannot Open Link", "Please try opening this search in your browser.");
    });
  };

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <ScrollView contentContainerStyle={styles.container} showsVerticalScrollIndicator={false}>
        <View style={styles.editorialHeader}>
          <Text style={styles.eyebrow}>ESSEMBL STUDIO</Text>
          <Text style={styles.pageTitle}>Your Daily Stylist</Text>
          <Text style={styles.subtitle}>
            Curated for {user?.name || "you"} ({user?.aesthetic || "Smart Casual"},{" "}
            {user?.preferredFit || "Regular"} fit)
          </Text>
        </View>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.modeScroll}
          style={styles.modeScrollWrap}
        >
          {MODE_TABS.map((tab) => {
            const active = mode === tab.key;
            return (
              <TouchableOpacity
                key={tab.key}
                style={[styles.modePill, active && styles.modePillActive]}
                onPress={() => setMode(tab.key)}
              >
                <MaterialIcons
                  name={tab.icon}
                  size={16}
                  color={active ? "#FFFFFF" : colors.text_gray}
                />
                <Text style={[styles.modePillText, active && styles.modePillTextActive]}>
                  {tab.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>

        {mode === "today" && (
          <>
            {/* Live Weather Card */}
            <View style={styles.weatherCard}>
              <View style={styles.weatherTop}>
                <View>
                  <TouchableOpacity
                    style={styles.cityButton}
                    onPress={() => {
                      setCityResults(PRESET_CITIES);
                      setShowCityPicker((s) => !s);
                    }}
                  >
                    <MaterialIcons name="location-on" size={14} color={colors.text_gray} />
                    <Text style={styles.cityLabel}>
                      {weather?.city || selectedCity.name}
                    </Text>
                    <MaterialIcons name="keyboard-arrow-down" size={16} color={colors.text_gray} />
                  </TouchableOpacity>
                  {loadingWeather ? (
                    <ActivityIndicator size="small" color={colors.text_primary} style={{ marginTop: 8 }} />
                  ) : (
                    <View style={styles.tempRow}>
                      <Text style={styles.tempMain}>
                        {weather ? `${weather.temperatureC}°C` : "18°C"}
                      </Text>
                      <View style={{ marginLeft: 10 }}>
                        <Text style={styles.conditionText}>
                          {weather?.conditionLabel || "Mild"}
                        </Text>
                        <Text style={styles.highLowText}>
                          H {weather?.highC ?? 21}° / L {weather?.lowC ?? 14}° • Rain{" "}
                          {weather?.precipitationChance ?? 10}%
                        </Text>
                      </View>
                    </View>
                  )}
                </View>
                <View style={styles.seasonBadge}>
                  <Text style={styles.seasonBadgeText}>
                    {weather?.seasonHint || "Spring/Fall"}
                  </Text>
                </View>
              </View>

              {weather?.layerAdvice && (
                <Text style={styles.layerAdvice}>{weather.layerAdvice}</Text>
              )}

              {showCityPicker && (
                <View style={styles.cityPickerBox}>
                  <TextInput
                    style={styles.cityInput}
                    placeholder="Search city (e.g. Chicago, Seoul)..."
                    placeholderTextColor={colors.text_gray_light}
                    value={cityQuery}
                    onChangeText={handleCitySearch}
                  />
                  <View style={styles.cityChipRow}>
                    {(cityResults.length > 0 ? cityResults : PRESET_CITIES).map((c) => (
                      <TouchableOpacity
                        key={`${c.name}-${c.latitude}`}
                        style={styles.cityChip}
                        onPress={() => {
                          setSelectedCity(c);
                          setShowCityPicker(false);
                          setCityQuery("");
                        }}
                      >
                        <Text style={styles.cityChipText}>
                          {c.name}
                          {c.country ? `, ${c.country}` : ""}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </View>
              )}

              <Text style={styles.planLabel}>TODAY'S PLAN</Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.planRow}
              >
                {DAILY_PLANS.map((plan) => {
                  const active = dailyPlan === plan;
                  return (
                    <TouchableOpacity
                      key={plan}
                      style={[styles.planChip, active && styles.planChipActive]}
                      onPress={() => setDailyPlan(plan)}
                    >
                      <Text style={[styles.planChipText, active && styles.planChipTextActive]}>
                        {plan}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            </View>

            {/* Today's Outfit Feed */}
            <Text style={styles.sectionHeader}>Today's Top Picks</Text>
            {todayOutfits.length === 0 ? (
              <View style={styles.emptyCard}>
                <Text style={styles.emptyTitle}>Build Your First Daily Edit</Text>
                <Text style={styles.emptyDetail}>
                  Add at least 1 top, 1 bottom, and 1 pair of shoes to your Closet to unlock
                  weather-matched daily outfits.
                </Text>
              </View>
            ) : (
              todayOutfits.map((combo, idx) => (
                <View key={combo.id} style={styles.outfitPickCard}>
                  <View style={styles.outfitPickHeader}>
                    <View style={styles.rankBadge}>
                      <Text style={styles.rankBadgeText}>LOOK #{idx + 1}</Text>
                    </View>
                    <Text style={styles.synergyText}>{combo.score}% Match</Text>
                  </View>
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.thumbStrip}
                  >
                    {combo.items.map((item) => {
                      const uri = getItemImageSource(item);
                      return (
                        <View key={item.id} style={styles.miniItemCard}>
                          {uri ? (
                            <Image source={{ uri }} style={styles.miniItemImg} resizeMode="contain" />
                          ) : (
                            <View style={styles.miniItemPlaceholder}>
                              <MaterialCommunityIcons
                                name="hanger"
                                size={20}
                                color={colors.text_gray}
                              />
                            </View>
                          )}
                          <Text style={styles.miniItemLabel} numberOfLines={1}>
                            {item.subcategory || item.category}
                          </Text>
                          <Text style={styles.miniItemColor} numberOfLines={1}>
                            {item.color[0] || ""}
                          </Text>
                        </View>
                      );
                    })}
                  </ScrollView>
                  <Text style={styles.outfitReason}>{combo.reason}</Text>
                </View>
              ))
            )}

            {/* Ask Your Stylist */}
            <View style={styles.card}>
              <Text style={styles.cardTitle}>Ask Your Stylist</Text>
              <View style={styles.promptRow}>
                {QUICK_PROMPTS.map((p) => (
                  <TouchableOpacity key={p} style={styles.promptChip} onPress={() => handleAsk(p)}>
                    <Text style={styles.promptChipText}>{p}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              <View style={styles.inputRow}>
                <TextInput
                  style={styles.input}
                  placeholder="Ask about outfits, colors, or fit..."
                  placeholderTextColor={colors.text_gray_light}
                  value={question}
                  onChangeText={setQuestion}
                />
                <TouchableOpacity style={styles.askBtn} onPress={() => handleAsk()}>
                  <Text style={styles.askBtnText}>Ask</Text>
                </TouchableOpacity>
              </View>
              {loadingAnswer && (
                <ActivityIndicator style={{ marginTop: 12 }} color={colors.text_primary} />
              )}
              {answer && !loadingAnswer && (
                <View style={styles.answerBox}>
                  <Text style={styles.answerText}>{answer}</Text>
                </View>
              )}
            </View>

            <Text style={styles.sectionHeader}>Editorial Style Notes</Text>
            {styleTips.map((tip) => (
              <View key={tip.id} style={styles.tipCard}>
                <Text style={styles.tipTag}>{tip.tag.toUpperCase()}</Text>
                <Text style={styles.tipTitle}>{tip.title}</Text>
                <Text style={styles.tipDetail}>{tip.detail}</Text>
              </View>
            ))}
          </>
        )}

        {mode === "rate" && (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Rate My Look</Text>
            <Text style={styles.cardSubtitle}>
              Upload a mirror selfie or outfit photo for a 1 to 10 editorial score, specific
              feedback, and instant swap ideas from your own closet.
            </Text>

            <View style={styles.photoActionRow}>
              <TouchableOpacity
                style={styles.primaryBtn}
                onPress={() => handleRatePhoto(false)}
              >
                <MaterialIcons name="photo-library" size={18} color="#FFFFFF" />
                <Text style={styles.primaryBtnText}>Choose Photo</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.secondaryBtn}
                onPress={() => handleRatePhoto(true)}
              >
                <MaterialIcons name="photo-camera" size={18} color={colors.text_primary} />
                <Text style={styles.secondaryBtnText}>Camera</Text>
              </TouchableOpacity>
            </View>

            {ratePhotoUri && (
              <Image source={{ uri: ratePhotoUri }} style={styles.uploadedPreview} resizeMode="cover" />
            )}

            {loadingRate && (
              <View style={styles.loadingBlock}>
                <ActivityIndicator color={colors.text_primary} />
                <Text style={styles.loadingLabel}>Scoring proportions, palette, and fit...</Text>
              </View>
            )}

            {rateResult && !loadingRate && (
              <View style={styles.resultSection}>
                <View style={styles.scoreHeader}>
                  <View style={styles.scoreCircle}>
                    <Text style={styles.scoreNumber}>{rateResult.score}</Text>
                    <Text style={styles.scoreOutOf}>/10</Text>
                  </View>
                  <View style={{ flex: 1, marginLeft: 14 }}>
                    <Text style={styles.resultHeadline}>{rateResult.headline}</Text>
                    <Text style={styles.sourceTag}>
                      {rateResult.source === "workers-ai" ? "Cloudflare AI Vision" : "Smart Fallback"}
                    </Text>
                  </View>
                </View>

                <Text style={styles.subHeader}>What Works</Text>
                {rateResult.strengths.map((s, idx) => (
                  <Text key={idx} style={styles.bulletLine}>
                    • {s}
                  </Text>
                ))}

                <Text style={styles.subHeader}>Quick Upgrades</Text>
                {rateResult.improvements.map((s, idx) => (
                  <Text key={idx} style={styles.bulletLine}>
                    • {s}
                  </Text>
                ))}

                <Text style={styles.subHeader}>Closet Swap Suggestions</Text>
                {rateResult.swaps.map((swap, idx) => (
                  <View key={idx} style={styles.swapCard}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.swapCategory}>
                        {swap.targetCategory} • {swap.recommendedColor}
                      </Text>
                      <Text style={styles.swapText}>{swap.suggestion}</Text>
                      {swap.closetMatch && (
                        <Text style={styles.closetMatchLabel}>
                          In your closet: {swap.closetMatch.color.join("/")} {swap.closetMatch.subcategory}
                        </Text>
                      )}
                    </View>
                    {swap.closetMatch && getItemImageSource(swap.closetMatch) && (
                      <Image
                        source={{ uri: getItemImageSource(swap.closetMatch) }}
                        style={styles.swapThumb}
                        resizeMode="contain"
                      />
                    )}
                  </View>
                ))}
              </View>
            )}
          </View>
        )}

        {mode === "deconstruct" && (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Deconstruct Fit</Text>
            <Text style={styles.cardSubtitle}>
              Upload any full-outfit photo (street style, celebrity look, or inspiration). We detect
              every piece, check your closet, and link missing items to shop or Pinterest.
            </Text>

            <View style={styles.photoActionRow}>
              <TouchableOpacity
                style={styles.primaryBtn}
                onPress={() => handleDeconstructPhoto(false)}
              >
                <MaterialIcons name="photo-library" size={18} color="#FFFFFF" />
                <Text style={styles.primaryBtnText}>Upload Outfit</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.secondaryBtn}
                onPress={() => handleDeconstructPhoto(true)}
              >
                <MaterialIcons name="photo-camera" size={18} color={colors.text_primary} />
                <Text style={styles.secondaryBtnText}>Camera</Text>
              </TouchableOpacity>
            </View>

            {fitPhotoUri && (
              <Image source={{ uri: fitPhotoUri }} style={styles.uploadedPreview} resizeMode="cover" />
            )}

            {loadingDeconstruct && (
              <View style={styles.loadingBlock}>
                <ActivityIndicator color={colors.text_primary} />
                <Text style={styles.loadingLabel}>Reverse-engineering every piece in the fit...</Text>
              </View>
            )}

            {deconstructResult && !loadingDeconstruct && (
              <View style={styles.resultSection}>
                <Text style={styles.resultHeadline}>{deconstructResult.overallVibe}</Text>
                <Text style={styles.sourceTag}>
                  {deconstructResult.pieces.length} pieces detected •{" "}
                  {deconstructResult.source === "workers-ai" ? "Cloudflare AI Vision" : "Preview"}
                </Text>

                {deconstructResult.pieces.map((piece, idx) => (
                  <View key={`${piece.name}-${idx}`} style={styles.pieceCard}>
                    <View style={styles.pieceTopRow}>
                      <Text style={styles.pieceTitle}>{piece.name}</Text>
                      <View
                        style={[
                          styles.statusBadge,
                          piece.inCloset ? styles.statusInCloset : styles.statusMissing,
                        ]}
                      >
                        <Text
                          style={[
                            styles.statusBadgeText,
                            piece.inCloset ? styles.statusInClosetText : styles.statusMissingText,
                          ]}
                        >
                          {piece.inCloset ? "In Your Closet" : "Missing"}
                        </Text>
                      </View>
                    </View>
                    <Text style={styles.pieceMeta}>
                      {piece.category} • {piece.subcategory} • {piece.color.join(", ")}
                    </Text>
                    <Text style={styles.pieceNotes}>{piece.styleNotes}</Text>

                    {piece.inCloset && piece.matchedItem && (
                      <View style={styles.matchedRow}>
                        {getItemImageSource(piece.matchedItem) && (
                          <Image
                            source={{ uri: getItemImageSource(piece.matchedItem) }}
                            style={styles.matchedThumb}
                            resizeMode="contain"
                          />
                        )}
                        <Text style={styles.matchedText}>
                          Matched: {piece.matchedItem.color.join("/")} {piece.matchedItem.subcategory}
                        </Text>
                      </View>
                    )}

                    <View style={styles.linkRow}>
                      <TouchableOpacity
                        style={styles.linkBtnDark}
                        onPress={() => openUrl(piece.shopUrl)}
                      >
                        <Text style={styles.linkBtnDarkText}>Shop Piece</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={styles.linkBtnLight}
                        onPress={() => openUrl(piece.pinterestUrl)}
                      >
                        <Text style={styles.linkBtnLightText}>Pinterest Inspo</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                ))}
              </View>
            )}
          </View>
        )}

        {mode === "buy" && (
          <>
            <View style={styles.card}>
              <Text style={styles.cardTitle}>Should I Buy This?</Text>
              <Text style={styles.cardSubtitle}>
                Snap or upload a prospective purchase. We check for closet duplicates, find matching
                pieces you own, and calculate new outfits unlocked.
              </Text>

              <View style={styles.photoActionRow}>
                <TouchableOpacity
                  style={styles.primaryBtn}
                  onPress={() => handleAnalyzePurchase(false)}
                >
                  <MaterialIcons name="photo-library" size={18} color="#FFFFFF" />
                  <Text style={styles.primaryBtnText}>Pick Item Photo</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.secondaryBtn}
                  onPress={() => handleAnalyzePurchase(true)}
                >
                  <MaterialIcons name="photo-camera" size={18} color={colors.text_primary} />
                  <Text style={styles.secondaryBtnText}>Camera</Text>
                </TouchableOpacity>
              </View>

              {buyPhotoUri && (
                <Image source={{ uri: buyPhotoUri }} style={styles.uploadedPreview} resizeMode="contain" />
              )}

              {loadingBuy && (
                <View style={styles.loadingBlock}>
                  <ActivityIndicator color={colors.text_primary} />
                  <Text style={styles.loadingLabel}>Checking duplicates and outfit math...</Text>
                </View>
              )}

              {buyResult && !loadingBuy && (
                <View style={styles.resultSection}>
                  <View style={styles.verdictBanner}>
                    <Text
                      style={[
                        styles.verdictTitle,
                        buyResult.verdict === "Skip (Duplicate)" && { color: "#B91C1C" },
                        buyResult.verdict === "Strong Buy" && { color: "#1B7A43" },
                      ]}
                    >
                      {buyResult.verdict}
                    </Text>
                    <Text style={styles.verdictReason}>{buyResult.verdictReason}</Text>
                  </View>

                  <Text style={styles.pieceMeta}>
                    Detected: {buyResult.detected.name} ({buyResult.detected.category} /{" "}
                    {buyResult.detected.color.join(", ")})
                  </Text>

                  <View style={styles.metricsRow}>
                    <View style={styles.metricBox}>
                      <Text style={styles.metricNum}>+{buyResult.combosUnlocked}</Text>
                      <Text style={styles.metricLbl}>New Outfits</Text>
                    </View>
                    <View style={styles.metricBox}>
                      <Text style={styles.metricNum}>{buyResult.matchingItems.length}</Text>
                      <Text style={styles.metricLbl}>Matches Owned</Text>
                    </View>
                    <View style={styles.metricBox}>
                      <Text style={styles.metricNum}>{buyResult.duplicates.length}</Text>
                      <Text style={styles.metricLbl}>Duplicates</Text>
                    </View>
                  </View>

                  {buyResult.matchingItems.length > 0 && (
                    <>
                      <Text style={styles.subHeader}>Pairs Well With Your Closet</Text>
                      <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        contentContainerStyle={styles.thumbStrip}
                      >
                        {buyResult.matchingItems.map((m) => (
                          <View key={m.id} style={styles.miniItemCard}>
                            {getItemImageSource(m) ? (
                              <Image
                                source={{ uri: getItemImageSource(m) }}
                                style={styles.miniItemImg}
                                resizeMode="contain"
                              />
                            ) : (
                              <View style={styles.miniItemPlaceholder}>
                                <MaterialCommunityIcons name="hanger" size={20} color={colors.text_gray} />
                              </View>
                            )}
                            <Text style={styles.miniItemLabel} numberOfLines={1}>
                              {m.subcategory}
                            </Text>
                            <Text style={styles.miniItemColor} numberOfLines={1}>
                              {m.color[0] || ""}
                            </Text>
                          </View>
                        ))}
                      </ScrollView>
                    </>
                  )}
                </View>
              )}
            </View>

            <Text style={styles.sectionHeader}>Smart Clothing To Buy Next</Text>
            {buySuggestions.map((item) => (
              <View key={item.id} style={styles.buyCard}>
                <View style={styles.buyTop}>
                  <View style={styles.priorityPill}>
                    <Text style={styles.priorityText}>{item.priority}</Text>
                  </View>
                  <Text style={styles.unlockText}>
                    {item.combosUnlocked > 0
                      ? `+${item.combosUnlocked} new outfits`
                      : "Foundation piece"}
                  </Text>
                </View>
                <Text style={styles.buyTitle}>{item.title}</Text>
                <Text style={styles.buyMeta}>
                  {item.category} • {item.recommendedColor}
                </Text>
                <Text style={styles.buyWhy}>{item.whyBuy}</Text>
                <TouchableOpacity
                  style={styles.shopBtn}
                  onPress={() =>
                    openUrl(`https://www.google.com/search?tbm=shop&q=${encodeURIComponent(item.searchQuery)}`)
                  }
                >
                  <Text style={styles.shopBtnText}>Find & Shop Online</Text>
                </TouchableOpacity>
              </View>
            ))}
          </>
        )}

        {mode === "pinterest" && (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Pinterest Outfit Finder</Text>
            <Text style={styles.cardSubtitle}>
              Select 2 to 6 pieces from your closet below. We generate tailored outfit ideas and
              Pinterest inspiration searches built around those exact items.
            </Text>

            <View style={styles.selectionBar}>
              <Text style={styles.selectionCount}>{selectedIds.length} / 6 selected (min 2)</Text>
              {selectedIds.length > 0 && (
                <TouchableOpacity onPress={() => setSelectedIds([])}>
                  <Text style={styles.clearText}>Clear</Text>
                </TouchableOpacity>
              )}
            </View>

            {clothingItems.length < 2 ? (
              <Text style={styles.emptyDetail}>
                Add at least 2 items to your Closet to use Pinterest Outfit Finder.
              </Text>
            ) : (
              <View style={styles.closetGrid}>
                {clothingItems.map((item) => {
                  const selected = selectedIds.includes(item.id);
                  const uri = getItemImageSource(item);
                  return (
                    <TouchableOpacity
                      key={item.id}
                      style={[styles.gridTile, selected && styles.gridTileSelected]}
                      onPress={() => togglePinterestItem(item.id)}
                    >
                      {uri ? (
                        <Image source={{ uri }} style={styles.gridTileImg} resizeMode="contain" />
                      ) : (
                        <View style={styles.miniItemPlaceholder}>
                          <MaterialCommunityIcons name="hanger" size={22} color={colors.text_gray} />
                        </View>
                      )}
                      <Text style={styles.gridTileTitle} numberOfLines={1}>
                        {item.subcategory || item.category}
                      </Text>
                      <Text style={styles.gridTileColor} numberOfLines={1}>
                        {item.color[0] || ""}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            )}

            <TouchableOpacity
              style={[
                styles.primaryBtn,
                { marginTop: 14, opacity: selectedIds.length < 2 ? 0.5 : 1 },
              ]}
              onPress={handleFindPinterestLooks}
              disabled={loadingPinterest}
            >
              <MaterialIcons name="auto-awesome" size={18} color="#FFFFFF" />
              <Text style={styles.primaryBtnText}>
                {loadingPinterest ? "Generating Ideas..." : "Find Pinterest Outfit Ideas"}
              </Text>
            </TouchableOpacity>

            {pinterestResult && !loadingPinterest && (
              <View style={styles.resultSection}>
                <Text style={styles.subHeader}>Curated Outfit Ideas</Text>
                {pinterestResult.ideas.map((idea, idx) => (
                  <View key={idx} style={styles.pieceCard}>
                    <Text style={styles.pieceTitle}>{idea.title}</Text>
                    <Text style={styles.pieceNotes}>{idea.description}</Text>
                    <TouchableOpacity
                      style={styles.linkBtnDark}
                      onPress={() => openUrl(idea.pinterestUrl)}
                    >
                      <Text style={styles.linkBtnDarkText}>Open on Pinterest</Text>
                    </TouchableOpacity>
                  </View>
                ))}

                {pinterestResult.completingClosetItems.length > 0 && (
                  <>
                    <Text style={styles.subHeader}>Complete With From Your Closet</Text>
                    <ScrollView
                      horizontal
                      showsHorizontalScrollIndicator={false}
                      contentContainerStyle={styles.thumbStrip}
                    >
                      {pinterestResult.completingClosetItems.map((m) => (
                        <View key={m.id} style={styles.miniItemCard}>
                          {getItemImageSource(m) ? (
                            <Image
                              source={{ uri: getItemImageSource(m) }}
                              style={styles.miniItemImg}
                              resizeMode="contain"
                            />
                          ) : (
                            <View style={styles.miniItemPlaceholder}>
                              <MaterialCommunityIcons name="hanger" size={20} color={colors.text_gray} />
                            </View>
                          )}
                          <Text style={styles.miniItemLabel} numberOfLines={1}>
                            {m.subcategory}
                          </Text>
                        </View>
                      ))}
                    </ScrollView>
                  </>
                )}
              </View>
            )}
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.screen_background },
  container: { padding: 20, paddingBottom: 48 },
  editorialHeader: { marginBottom: 14 },
  eyebrow: {
    fontFamily: typography.bold,
    fontSize: 11,
    letterSpacing: 1.4,
    color: colors.text_gray,
    marginBottom: 4,
  },
  pageTitle: { fontFamily: typography.bold, fontSize: 28, color: colors.text_primary },
  subtitle: {
    fontFamily: typography.regular,
    fontSize: 13,
    color: colors.text_gray,
    marginTop: 2,
  },
  modeScrollWrap: { marginBottom: 16 },
  modeScroll: { gap: 8, paddingRight: 12 },
  modePill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: colors.thumbnail_background,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "#E8E2D6",
  },
  modePillActive: {
    backgroundColor: colors.text_primary,
    borderColor: colors.text_primary,
  },
  modePillText: { fontFamily: typography.semiBold, fontSize: 13, color: colors.text_gray },
  modePillTextActive: { color: "#FFFFFF" },

  weatherCard: {
    backgroundColor: "#FFFFFF",
    borderRadius: 20,
    padding: 18,
    borderWidth: 1,
    borderColor: "#E8E2D6",
    marginBottom: 20,
  },
  weatherTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" },
  cityButton: { flexDirection: "row", alignItems: "center", gap: 4 },
  cityLabel: { fontFamily: typography.semiBold, fontSize: 13, color: colors.text_gray },
  tempRow: { flexDirection: "row", alignItems: "center", marginTop: 6 },
  tempMain: { fontFamily: typography.bold, fontSize: 34, color: colors.text_primary },
  conditionText: { fontFamily: typography.bold, fontSize: 15, color: colors.text_primary },
  highLowText: { fontFamily: typography.regular, fontSize: 12, color: colors.text_gray, marginTop: 2 },
  seasonBadge: {
    backgroundColor: colors.light_yellow,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  seasonBadgeText: { fontFamily: typography.bold, fontSize: 11, color: colors.text_primary },
  layerAdvice: {
    fontFamily: typography.regular,
    fontSize: 13,
    color: colors.text_gray,
    lineHeight: 19,
    marginTop: 12,
  },
  cityPickerBox: {
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: "#EFECE4",
  },
  cityInput: {
    backgroundColor: colors.screen_background,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#E8E2D6",
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontFamily: typography.regular,
    fontSize: 13,
    color: colors.text_primary,
    marginBottom: 8,
  },
  cityChipRow: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  cityChip: {
    backgroundColor: colors.thumbnail_background,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  cityChipText: { fontFamily: typography.medium, fontSize: 12, color: colors.text_primary },
  planLabel: {
    fontFamily: typography.bold,
    fontSize: 10,
    letterSpacing: 1,
    color: colors.text_gray,
    marginTop: 14,
    marginBottom: 8,
  },
  planRow: { gap: 8 },
  planChip: {
    backgroundColor: colors.screen_background,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "#E8E2D6",
  },
  planChipActive: { backgroundColor: colors.primary_yellow, borderColor: colors.primary_yellow },
  planChipText: { fontFamily: typography.semiBold, fontSize: 12, color: colors.text_gray },
  planChipTextActive: { color: colors.text_primary },

  sectionHeader: {
    fontFamily: typography.bold,
    fontSize: 18,
    color: colors.text_primary,
    marginBottom: 10,
    marginTop: 4,
  },
  emptyCard: {
    backgroundColor: "#FFFFFF",
    borderRadius: 18,
    padding: 18,
    borderWidth: 1,
    borderColor: "#E8E2D6",
    marginBottom: 18,
  },
  emptyTitle: { fontFamily: typography.bold, fontSize: 16, color: colors.text_primary, marginBottom: 4 },
  emptyDetail: { fontFamily: typography.regular, fontSize: 13, color: colors.text_gray, lineHeight: 19 },
  outfitPickCard: {
    backgroundColor: "#FFFFFF",
    borderRadius: 18,
    padding: 16,
    borderWidth: 1,
    borderColor: "#E8E2D6",
    marginBottom: 12,
  },
  outfitPickHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 10,
  },
  rankBadge: {
    backgroundColor: colors.thumbnail_background,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
  },
  rankBadgeText: { fontFamily: typography.bold, fontSize: 11, color: colors.text_primary },
  synergyText: { fontFamily: typography.bold, fontSize: 12, color: "#1B7A43" },
  thumbStrip: { gap: 10, paddingBottom: 6 },
  miniItemCard: {
    width: 84,
    backgroundColor: colors.screen_background,
    borderRadius: 12,
    padding: 8,
    alignItems: "center",
    borderWidth: 1,
    borderColor: "#EFECE4",
  },
  miniItemImg: { width: 64, height: 64, borderRadius: 8, backgroundColor: "#FFFFFF" },
  miniItemPlaceholder: {
    width: 64,
    height: 64,
    borderRadius: 8,
    backgroundColor: colors.thumbnail_background,
    alignItems: "center",
    justifyContent: "center",
  },
  miniItemLabel: { fontFamily: typography.semiBold, fontSize: 11, color: colors.text_primary, marginTop: 6 },
  miniItemColor: { fontFamily: typography.regular, fontSize: 10, color: colors.text_gray },
  outfitReason: { fontFamily: typography.regular, fontSize: 12, color: colors.text_gray, marginTop: 8, lineHeight: 18 },

  card: {
    backgroundColor: "#FFFFFF",
    borderRadius: 20,
    padding: 18,
    borderWidth: 1,
    borderColor: "#E8E2D6",
    marginBottom: 20,
  },
  cardTitle: { fontFamily: typography.bold, fontSize: 18, color: colors.text_primary, marginBottom: 6 },
  cardSubtitle: { fontFamily: typography.regular, fontSize: 13, color: colors.text_gray, lineHeight: 19, marginBottom: 14 },
  promptRow: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 12 },
  promptChip: {
    backgroundColor: colors.light_yellow,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
  },
  promptChipText: { fontFamily: typography.semiBold, fontSize: 12, color: colors.text_primary },
  inputRow: { flexDirection: "row", gap: 8 },
  input: {
    flex: 1,
    backgroundColor: colors.screen_background,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#E8E2D6",
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontFamily: typography.regular,
    fontSize: 14,
    color: colors.text_primary,
  },
  askBtn: {
    backgroundColor: colors.text_primary,
    borderRadius: 12,
    paddingHorizontal: 16,
    justifyContent: "center",
  },
  askBtnText: { fontFamily: typography.bold, fontSize: 13, color: "#FFFFFF" },
  answerBox: {
    marginTop: 12,
    backgroundColor: colors.screen_background,
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: "#E8E2D6",
  },
  answerText: { fontFamily: typography.regular, fontSize: 13, color: colors.text_primary, lineHeight: 20 },

  photoActionRow: { flexDirection: "row", gap: 10 },
  primaryBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    backgroundColor: colors.text_primary,
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 14,
  },
  primaryBtnText: { fontFamily: typography.bold, fontSize: 13, color: "#FFFFFF" },
  secondaryBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    backgroundColor: colors.thumbnail_background,
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderWidth: 1,
    borderColor: "#E8E2D6",
  },
  secondaryBtnText: { fontFamily: typography.semiBold, fontSize: 13, color: colors.text_primary },
  uploadedPreview: {
    width: "100%",
    height: 240,
    borderRadius: 14,
    marginTop: 14,
    backgroundColor: colors.screen_background,
  },
  loadingBlock: { alignItems: "center", paddingVertical: 18, gap: 8 },
  loadingLabel: { fontFamily: typography.medium, fontSize: 13, color: colors.text_gray },
  resultSection: { marginTop: 16 },
  scoreHeader: { flexDirection: "row", alignItems: "center", marginBottom: 12 },
  scoreCircle: {
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: colors.primary_yellow,
    alignItems: "center",
    justifyContent: "center",
  },
  scoreNumber: { fontFamily: typography.bold, fontSize: 22, color: colors.text_primary },
  scoreOutOf: { fontFamily: typography.medium, fontSize: 11, color: colors.text_gray },
  resultHeadline: { fontFamily: typography.bold, fontSize: 16, color: colors.text_primary },
  sourceTag: { fontFamily: typography.medium, fontSize: 11, color: colors.text_gray, marginTop: 3 },
  subHeader: {
    fontFamily: typography.bold,
    fontSize: 14,
    color: colors.text_primary,
    marginTop: 14,
    marginBottom: 6,
  },
  bulletLine: { fontFamily: typography.regular, fontSize: 13, color: colors.text_gray, lineHeight: 20, marginBottom: 3 },

  swapCard: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: colors.screen_background,
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: "#E8E2D6",
    marginBottom: 8,
    gap: 10,
  },
  swapCategory: { fontFamily: typography.bold, fontSize: 12, color: colors.text_primary, marginBottom: 2 },
  swapText: { fontFamily: typography.regular, fontSize: 13, color: colors.text_gray, lineHeight: 18 },
  closetMatchLabel: { fontFamily: typography.semiBold, fontSize: 11, color: "#1B7A43", marginTop: 4 },
  swapThumb: { width: 48, height: 48, borderRadius: 8, backgroundColor: "#FFFFFF" },

  pieceCard: {
    backgroundColor: colors.screen_background,
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: "#E8E2D6",
    marginTop: 10,
  },
  pieceTopRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 },
  pieceTitle: { fontFamily: typography.bold, fontSize: 15, color: colors.text_primary, flex: 1 },
  statusBadge: { paddingHorizontal: 9, paddingVertical: 4, borderRadius: 999 },
  statusInCloset: { backgroundColor: "#DCFCE7" },
  statusMissing: { backgroundColor: "#FFEDD5" },
  statusBadgeText: { fontFamily: typography.bold, fontSize: 11 },
  statusInClosetText: { color: "#166534" },
  statusMissingText: { color: "#9A3412" },
  pieceMeta: { fontFamily: typography.medium, fontSize: 12, color: colors.text_gray, marginTop: 4 },
  pieceNotes: { fontFamily: typography.regular, fontSize: 13, color: colors.text_gray, marginTop: 4, lineHeight: 18 },
  matchedRow: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 8 },
  matchedThumb: { width: 38, height: 38, borderRadius: 6, backgroundColor: "#FFFFFF" },
  matchedText: { fontFamily: typography.semiBold, fontSize: 12, color: "#1B7A43", flex: 1 },
  linkRow: { flexDirection: "row", gap: 8, marginTop: 10 },
  linkBtnDark: {
    flex: 1,
    backgroundColor: colors.text_primary,
    borderRadius: 10,
    paddingVertical: 9,
    alignItems: "center",
    marginTop: 8,
  },
  linkBtnDarkText: { fontFamily: typography.semiBold, fontSize: 12, color: "#FFFFFF" },
  linkBtnLight: {
    flex: 1,
    backgroundColor: "#FFFFFF",
    borderRadius: 10,
    paddingVertical: 9,
    alignItems: "center",
    borderWidth: 1,
    borderColor: "#E8E2D6",
    marginTop: 8,
  },
  linkBtnLightText: { fontFamily: typography.semiBold, fontSize: 12, color: colors.text_primary },

  verdictBanner: {
    backgroundColor: colors.screen_background,
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: "#E8E2D6",
    marginBottom: 10,
  },
  verdictTitle: { fontFamily: typography.bold, fontSize: 18, color: colors.text_primary },
  verdictReason: { fontFamily: typography.regular, fontSize: 13, color: colors.text_gray, marginTop: 4, lineHeight: 19 },
  metricsRow: { flexDirection: "row", gap: 8, marginTop: 10 },
  metricBox: {
    flex: 1,
    backgroundColor: colors.screen_background,
    borderRadius: 12,
    padding: 10,
    alignItems: "center",
    borderWidth: 1,
    borderColor: "#E8E2D6",
  },
  metricNum: { fontFamily: typography.bold, fontSize: 18, color: colors.text_primary },
  metricLbl: { fontFamily: typography.medium, fontSize: 11, color: colors.text_gray, marginTop: 2 },

  selectionBar: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 10,
  },
  selectionCount: { fontFamily: typography.semiBold, fontSize: 13, color: colors.text_primary },
  clearText: { fontFamily: typography.semiBold, fontSize: 13, color: colors.text_gray },
  closetGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  gridTile: {
    width: "31.5%",
    backgroundColor: colors.screen_background,
    borderRadius: 12,
    padding: 8,
    alignItems: "center",
    borderWidth: 1.5,
    borderColor: "#E8E2D6",
  },
  gridTileSelected: {
    borderColor: colors.text_primary,
    backgroundColor: colors.light_yellow,
  },
  gridTileImg: { width: 64, height: 64, borderRadius: 8, backgroundColor: "#FFFFFF" },
  gridTileTitle: { fontFamily: typography.semiBold, fontSize: 11, color: colors.text_primary, marginTop: 6 },
  gridTileColor: { fontFamily: typography.regular, fontSize: 10, color: colors.text_gray },

  buyCard: {
    backgroundColor: "#FFFFFF",
    borderRadius: 18,
    padding: 16,
    borderWidth: 1,
    borderColor: "#E8E2D6",
    marginBottom: 12,
  },
  buyTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 6 },
  priorityPill: { backgroundColor: colors.primary_yellow, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  priorityText: { fontFamily: typography.bold, fontSize: 11, color: colors.text_primary },
  unlockText: { fontFamily: typography.bold, fontSize: 12, color: "#1B7A43" },
  buyTitle: { fontFamily: typography.bold, fontSize: 16, color: colors.text_primary },
  buyMeta: { fontFamily: typography.medium, fontSize: 12, color: colors.text_gray, marginTop: 2, marginBottom: 6 },
  buyWhy: { fontFamily: typography.regular, fontSize: 13, color: colors.text_gray, lineHeight: 19, marginBottom: 12 },
  shopBtn: {
    backgroundColor: colors.text_primary,
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: "center",
  },
  shopBtnText: { fontFamily: typography.semiBold, fontSize: 13, color: "#FFFFFF" },
  tipCard: {
    backgroundColor: "#FFFFFF",
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: "#E8E2D6",
    marginBottom: 10,
  },
  tipTag: { fontFamily: typography.bold, fontSize: 10, color: colors.text_gray, letterSpacing: 0.7, marginBottom: 4 },
  tipTitle: { fontFamily: typography.bold, fontSize: 15, color: colors.text_primary, marginBottom: 4 },
  tipDetail: { fontFamily: typography.regular, fontSize: 13, color: colors.text_gray, lineHeight: 19 },
});
