import React, { useState } from "react";
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useAuth } from "../contexts/AuthContext";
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
const BUDGETS: UserProfile["budgetTier"][] = ["Budget", "Mid-Range", "Premium"];

export default function AuthScreen() {
  const { signIn, signUp, cloudApiUrl, setCloudApiUrl } = useAuth();
  const [mode, setMode] = useState<"signup" | "signin">("signup");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [aesthetic, setAesthetic] = useState<StyleAesthetic>("Smart Casual");
  const [preferredFit, setPreferredFit] = useState<UserProfile["preferredFit"]>("Regular");
  const [budgetTier, setBudgetTier] = useState<UserProfile["budgetTier"]>("Mid-Range");
  const [showCloudConfig, setShowCloudConfig] = useState(false);
  const [cloudUrlInput, setCloudUrlInput] = useState(cloudApiUrl);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async () => {
    setError(null);
    setSubmitting(true);
    try {
      if (cloudUrlInput.trim() !== cloudApiUrl) {
        await setCloudApiUrl(cloudUrlInput);
      }
      const res =
        mode === "signup"
          ? await signUp({ name, email, password, aesthetic, preferredFit, budgetTier })
          : await signIn(email, password);
      if (!res.ok) {
        setError(res.error || "Authentication failed.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
          <View style={styles.brandBlock}>
            <View style={styles.badge}>
              <Text style={styles.badgeText}>AI CLOSET STUDIO</Text>
            </View>
            <Text style={styles.title}>Your Daily iPhone Stylist</Text>
            <Text style={styles.subtitle}>
              Digitize your wardrobe onto crisp white studio cards, explore every outfit combination,
              and get tailored advice on what to wear and buy.
            </Text>
          </View>

          <View style={styles.toggleRow}>
            <TouchableOpacity
              style={[styles.toggleBtn, mode === "signup" && styles.toggleBtnActive]}
              onPress={() => {
                setMode("signup");
                setError(null);
              }}
            >
              <Text style={[styles.toggleText, mode === "signup" && styles.toggleTextActive]}>
                Create Account
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.toggleBtn, mode === "signin" && styles.toggleBtnActive]}
              onPress={() => {
                setMode("signin");
                setError(null);
              }}
            >
              <Text style={[styles.toggleText, mode === "signin" && styles.toggleTextActive]}>
                Sign In
              </Text>
            </TouchableOpacity>
          </View>

          <View style={styles.card}>
            {mode === "signup" && (
              <View style={styles.fieldGroup}>
                <Text style={styles.label}>Your Name</Text>
                <TextInput
                  style={styles.input}
                  placeholder="e.g. Alex"
                  placeholderTextColor={colors.text_gray_light}
                  value={name}
                  onChangeText={setName}
                  autoCapitalize="words"
                />
              </View>
            )}

            <View style={styles.fieldGroup}>
              <Text style={styles.label}>Email</Text>
              <TextInput
                style={styles.input}
                placeholder="you@example.com"
                placeholderTextColor={colors.text_gray_light}
                value={email}
                onChangeText={setEmail}
                keyboardType="email-address"
                autoCapitalize="none"
              />
            </View>

            <View style={styles.fieldGroup}>
              <Text style={styles.label}>Password</Text>
              <TextInput
                style={styles.input}
                placeholder="At least 4 characters"
                placeholderTextColor={colors.text_gray_light}
                value={password}
                onChangeText={setPassword}
                secureTextEntry
              />
            </View>

            {mode === "signup" && (
              <>
                <View style={styles.fieldGroup}>
                  <Text style={styles.label}>Your Style Vibe</Text>
                  <View style={styles.chipWrap}>
                    {AESTHETICS.map((item) => (
                      <TouchableOpacity
                        key={item}
                        style={[styles.chip, aesthetic === item && styles.chipActive]}
                        onPress={() => setAesthetic(item)}
                      >
                        <Text style={[styles.chipText, aesthetic === item && styles.chipTextActive]}>
                          {item}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </View>

                <View style={styles.fieldGroup}>
                  <Text style={styles.label}>Preferred Fit</Text>
                  <View style={styles.chipWrap}>
                    {FITS.map((fit) => (
                      <TouchableOpacity
                        key={fit}
                        style={[styles.chip, preferredFit === fit && styles.chipActive]}
                        onPress={() => setPreferredFit(fit)}
                      >
                        <Text style={[styles.chipText, preferredFit === fit && styles.chipTextActive]}>
                          {fit}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </View>

                <View style={styles.fieldGroup}>
                  <Text style={styles.label}>Shopping Budget</Text>
                  <View style={styles.chipWrap}>
                    {BUDGETS.map((tier) => (
                      <TouchableOpacity
                        key={tier}
                        style={[styles.chip, budgetTier === tier && styles.chipActive]}
                        onPress={() => setBudgetTier(tier)}
                      >
                        <Text style={[styles.chipText, budgetTier === tier && styles.chipTextActive]}>
                          {tier}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </View>
              </>
            )}

            {error && <Text style={styles.errorText}>{error}</Text>}

            <TouchableOpacity style={styles.submitBtn} onPress={handleSubmit} disabled={submitting}>
              {submitting ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Text style={styles.submitText}>
                  {mode === "signup" ? "Create My Closet" : "Sign In"}
                </Text>
              )}
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.cloudToggleBtn}
              onPress={() => setShowCloudConfig((v) => !v)}
            >
              <Text style={styles.cloudToggleText}>
                {cloudApiUrl
                  ? "Cloudflare Sync Connected (Change URL)"
                  : "Using Local Mode (Tap to Connect Cloudflare)"}
              </Text>
            </TouchableOpacity>

            {showCloudConfig && (
              <View style={styles.cloudBox}>
                <Text style={styles.label}>Cloudflare Worker URL</Text>
                <TextInput
                  style={styles.input}
                  placeholder="https://ai-closet-api.your-subdomain.workers.dev"
                  placeholderTextColor={colors.text_gray_light}
                  value={cloudUrlInput}
                  onChangeText={setCloudUrlInput}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
              </View>
            )}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.screen_background },
  flex: { flex: 1 },
  container: { padding: 20, paddingBottom: 40 },
  brandBlock: { marginTop: 12, marginBottom: 20 },
  badge: {
    alignSelf: "flex-start",
    backgroundColor: colors.primary_yellow,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    marginBottom: 10,
  },
  badgeText: { fontFamily: typography.bold, fontSize: 11, color: colors.text_primary, letterSpacing: 0.8 },
  title: { fontFamily: typography.bold, fontSize: 28, color: colors.text_primary, marginBottom: 6 },
  subtitle: { fontFamily: typography.regular, fontSize: 14, color: colors.text_gray, lineHeight: 20 },
  toggleRow: {
    flexDirection: "row",
    backgroundColor: colors.thumbnail_background,
    borderRadius: 12,
    padding: 4,
    marginBottom: 16,
  },
  toggleBtn: { flex: 1, paddingVertical: 10, alignItems: "center", borderRadius: 10 },
  toggleBtnActive: { backgroundColor: "#FFFFFF" },
  toggleText: { fontFamily: typography.medium, fontSize: 14, color: colors.text_gray },
  toggleTextActive: { fontFamily: typography.bold, color: colors.text_primary },
  card: {
    backgroundColor: "#FFFFFF",
    borderRadius: 18,
    padding: 18,
    borderWidth: 1,
    borderColor: colors.border_gray_light,
  },
  fieldGroup: { marginBottom: 14 },
  label: { fontFamily: typography.semiBold, fontSize: 13, color: colors.text_primary, marginBottom: 6 },
  input: {
    backgroundColor: colors.screen_background,
    borderWidth: 1,
    borderColor: colors.border_gray_light,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontFamily: typography.regular,
    fontSize: 15,
    color: colors.text_primary,
  },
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
  errorText: {
    fontFamily: typography.medium,
    fontSize: 13,
    color: colors.primary_red,
    marginBottom: 12,
  },
  submitBtn: {
    backgroundColor: colors.text_primary,
    borderRadius: 14,
    paddingVertical: 15,
    alignItems: "center",
    marginTop: 4,
  },
  submitText: { fontFamily: typography.bold, fontSize: 16, color: "#FFFFFF" },
  cloudToggleBtn: {
    marginTop: 14,
    alignItems: "center",
    paddingVertical: 6,
  },
  cloudToggleText: {
    fontFamily: typography.medium,
    fontSize: 12,
    color: colors.text_gray,
    textDecorationLine: "underline",
  },
  cloudBox: {
    marginTop: 8,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: colors.border_gray_light,
  },
});
