import React, { useContext, useMemo, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Linking,
  ActivityIndicator,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { ClothingContext } from "../contexts/ClothingContext";
import { useAuth } from "../contexts/AuthContext";
import {
  askStylistQuestion,
  getPersonalizedStyleTips,
  getShoppingSuggestions,
} from "../services/StyleAdvisor";
import { colors } from "../styles/colors";
import { typography } from "../styles/globalStyles";

const QUICK_PROMPTS = [
  "What should I wear today?",
  "What should I buy next?",
  "How do I style better?",
];

export default function StylistScreen() {
  const { user } = useAuth();
  const clothingCtx = useContext(ClothingContext);
  const clothingItems = clothingCtx?.clothingItems || [];

  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState<string | null>(null);
  const [loadingAnswer, setLoadingAnswer] = useState(false);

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

  const handleShopSearch = (query: string) => {
    const url = `https://www.google.com/search?tbm=shop&q=${encodeURIComponent(query)}`;
    Linking.openURL(url).catch(() => {});
  };

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <ScrollView contentContainerStyle={styles.container}>
        <Text style={styles.pageTitle}>AI Stylist</Text>
        <Text style={styles.subtitle}>
          Personalized for {user?.name || "you"} ({user?.aesthetic || "Smart Casual"} •{" "}
          {user?.preferredFit || "Regular"} fit)
        </Text>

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
              placeholder="Ask anything about outfits, colors, or fit..."
              placeholderTextColor={colors.text_gray_light}
              value={question}
              onChangeText={setQuestion}
            />
            <TouchableOpacity style={styles.askBtn} onPress={() => handleAsk()}>
              <Text style={styles.askBtnText}>Ask</Text>
            </TouchableOpacity>
          </View>
          {loadingAnswer && <ActivityIndicator style={{ marginTop: 12 }} color={colors.text_primary} />}
          {answer && !loadingAnswer && (
            <View style={styles.answerBox}>
              <Text style={styles.answerText}>{answer}</Text>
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
                {item.combosUnlocked > 0 ? `+${item.combosUnlocked} new outfits` : "Foundation piece"}
              </Text>
            </View>
            <Text style={styles.buyTitle}>{item.title}</Text>
            <Text style={styles.buyMeta}>
              {item.category} • {item.recommendedColor}
            </Text>
            <Text style={styles.buyWhy}>{item.whyBuy}</Text>
            <TouchableOpacity
              style={styles.shopBtn}
              onPress={() => handleShopSearch(item.searchQuery)}
            >
              <Text style={styles.shopBtnText}>Find & Shop Online</Text>
            </TouchableOpacity>
          </View>
        ))}

        <Text style={styles.sectionHeader}>Style Better Every Day</Text>
        {styleTips.map((tip) => (
          <View key={tip.id} style={styles.tipCard}>
            <Text style={styles.tipTag}>{tip.tag.toUpperCase()}</Text>
            <Text style={styles.tipTitle}>{tip.title}</Text>
            <Text style={styles.tipDetail}>{tip.detail}</Text>
          </View>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.screen_background },
  container: { padding: 20, paddingBottom: 40 },
  pageTitle: { fontFamily: typography.bold, fontSize: 26, color: colors.text_primary },
  subtitle: { fontFamily: typography.regular, fontSize: 13, color: colors.text_gray, marginTop: 2, marginBottom: 16 },
  card: {
    backgroundColor: "#FFFFFF",
    borderRadius: 18,
    padding: 16,
    borderWidth: 1,
    borderColor: colors.border_gray_light,
    marginBottom: 20,
  },
  cardTitle: { fontFamily: typography.bold, fontSize: 16, color: colors.text_primary, marginBottom: 10 },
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
    borderColor: colors.border_gray_light,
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
    borderColor: colors.border_gray_light,
  },
  answerText: { fontFamily: typography.regular, fontSize: 13, color: colors.text_primary, lineHeight: 20 },
  sectionHeader: { fontFamily: typography.bold, fontSize: 18, color: colors.text_primary, marginBottom: 10, marginTop: 4 },
  buyCard: {
    backgroundColor: "#FFFFFF",
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: colors.border_gray_light,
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
    borderColor: colors.border_gray_light,
    marginBottom: 10,
  },
  tipTag: { fontFamily: typography.bold, fontSize: 10, color: colors.text_gray, letterSpacing: 0.7, marginBottom: 4 },
  tipTitle: { fontFamily: typography.bold, fontSize: 15, color: colors.text_primary, marginBottom: 4 },
  tipDetail: { fontFamily: typography.regular, fontSize: 13, color: colors.text_gray, lineHeight: 19 },
});
