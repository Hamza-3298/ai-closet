import React, { useState, useEffect, useCallback, useContext } from "react";
import { View, Text, StyleSheet, ScrollView, Alert, Image, Modal, TouchableOpacity, FlatList } from "react-native";
import { SafeAreaView, Edge } from "react-native-safe-area-context";
import * as ImagePicker from "expo-image-picker";
import { colors } from "../styles/colors";
import { typography } from "../styles/globalStyles";
import PressableFade from "../components/common/PressableFade";
import TryOnOptionSheet from "../components/virtualTryOn/TryOnOptionSheet";
import ContentSelectionBox from "../components/virtualTryOn/ContentSelectionBox";
import PhotoTipsSection from "../components/virtualTryOn/PhotoTipsSection";
import TryOnProgress from "../components/virtualTryOn/TryOnProgress";
import RecentlyTriedSection from "../components/virtualTryOn/RecentlyTriedSection";
import { virtualTryOn } from "../services/VirtualTryOn";
import { VirtualTryOnContext } from "../contexts/VirtualTryOnContext";
import { ClothingContext } from "../contexts/ClothingContext";
import { OutfitContext } from "../contexts/OutfitContext";
import { VirtualTryOnItem } from "../types/VirtualTryOn";
import { TryOnStackScreenProps } from "../types/navigation";
import DeleteModeHeader from "../components/common/DeleteModeHeader";
import DeleteButton from "../components/common/DeleteButton";

type Props = TryOnStackScreenProps<"VirtualTryOn">;

const VirtualTryOnScreen = ({ navigation }: Props) => {
  const [isOptionSheetVisible, setOptionSheetVisible] = useState(false);
  const [pickerModalMode, setPickerModalMode] = useState<"single" | "outfit" | null>(null);
  const [selectedOutfitUri, setSelectedOutfitUri] = useState<string>();
  const [selectedPhotoUri, setSelectedPhotoUri] = useState<string>();
  const [isProcessing, setIsProcessing] = useState(false);
  const [progress, setProgress] = useState(0);
  const [resultImageUri, setResultImageUri] = useState<string>();
  const [isPreviewFallback, setIsPreviewFallback] = useState(false);
  const [isSelectionMode, setIsSelectionMode] = useState(false);
  const [selectedItems, setSelectedItems] = useState<Set<string>>(new Set());

  const tryOnContext = useContext(VirtualTryOnContext);
  const clothingContext = useContext(ClothingContext);
  const outfitContext = useContext(OutfitContext);
  if (!tryOnContext) {
    return null;
  }
  const { recentTryOns, addTryOn, deleteHistoryItems } = tryOnContext;
  const closetItems = clothingContext?.clothingItems || [];
  const savedOutfits = outfitContext?.outfits || [];

  // Progress timer effect
  useEffect(() => {
    if (isProcessing) {
      const startTime = Date.now();
      const targetTime = startTime + 30000; // 30 seconds

      const intervalId = setInterval(() => {
        const currentTime = Date.now();
        const elapsed = currentTime - startTime;
        const percentage = Math.min((elapsed / 30000) * 95, 95); // Max 95% until API returns

        if (currentTime >= targetTime) {
          clearInterval(intervalId);
        } else {
          setProgress(percentage);
        }
      }, 100); // Update every 100ms for smooth animation

      return () => clearInterval(intervalId);
    }
  }, [isProcessing]);

  const pickImage = async () => {
    const permissionResult = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permissionResult.granted) {
      Alert.alert("Permission Required", "Permission to access gallery is required!");
      return null;
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      allowsEditing: false,
      aspect: [3, 4],
      quality: 1,
    });

    return !result.canceled ? result.assets[0].uri : null;
  };

  const handleOptionSelect = async (optionId: string) => {
    setOptionSheetVisible(false);

    // Add slight delay before showing picker to ensure smooth animation
    setTimeout(async () => {
      if (optionId === "discover") {
        const uri = await pickImage();
        if (uri) {
          setSelectedOutfitUri(uri);
          setResultImageUri(undefined);
          setIsPreviewFallback(false);
        }
      } else if (optionId === "single") {
        setPickerModalMode("single");
      } else if (optionId === "outfit") {
        setPickerModalMode("outfit");
      }
    }, 300);
  };

  const handlePhotoSelect = async () => {
    const uri = await pickImage();
    if (uri) {
      setSelectedPhotoUri(uri);
      setResultImageUri(undefined);
    }
  };

  // Handle try-on process
  const handleTryOn = useCallback(async () => {
    if (!selectedOutfitUri || !selectedPhotoUri) {
      Alert.alert("Missing Content", "Please select both an outfit and a photo to continue.");
      return;
    }

    setIsProcessing(true);
    setProgress(0);

    try {
      const response = await virtualTryOn({
        outfitImageUri: selectedOutfitUri,
        userPhotoUri: selectedPhotoUri,
      });

      setResultImageUri(response.resultImageUri);
      setIsPreviewFallback(Boolean(response.isPreviewFallback));
      setProgress(100);

      // Save to try-on history
      await addTryOn({
        tryOnType: "discover",
        newClothingImageUri: selectedOutfitUri,
        userPhotoUri: selectedPhotoUri,
        resultImageUri: response.resultImageUri,
      });
    } catch (error) {
      Alert.alert("Error", "Failed to process virtual try-on. Please try again.");
      console.error("Virtual try-on error:", error);
    } finally {
      setIsProcessing(false);
    }
  }, [selectedOutfitUri, selectedPhotoUri, addTryOn]);

  const handleRecentItemPress = (item: VirtualTryOnItem) => {
    setSelectedOutfitUri(item.newClothingImageUri);
    setSelectedPhotoUri(item.userPhotoUri);
    setResultImageUri(item.resultImageUri);
  };

  const handleLongPress = useCallback((item: VirtualTryOnItem) => {
    setIsSelectionMode(true);
    setSelectedItems(new Set([item.id]));
  }, []);

  const handleItemPress = useCallback(
    (item: VirtualTryOnItem) => {
      if (isSelectionMode) {
        setSelectedItems((prev) => {
          const newSet = new Set(prev);
          if (newSet.has(item.id)) {
            newSet.delete(item.id);
            // If no items are selected, exit selection mode
            if (newSet.size === 0) {
              setIsSelectionMode(false);
            }
          } else {
            newSet.add(item.id);
          }
          return newSet;
        });
      } else {
        // Normal item press handler
        setSelectedOutfitUri(item.newClothingImageUri);
        setSelectedPhotoUri(item.userPhotoUri);
        setResultImageUri(item.resultImageUri);
      }
    },
    [isSelectionMode]
  );

  const handleCancelSelection = useCallback(() => {
    setIsSelectionMode(false);
    setSelectedItems(new Set());
  }, []);

  const handleDelete = useCallback(() => {
    Alert.alert(
      "Delete History",
      `Are you sure you want to delete ${selectedItems.size} item${
        selectedItems.size > 1 ? "s" : ""
      } from your try-on history?`,
      [
        {
          text: "Cancel",
          style: "cancel",
        },
        {
          text: "Delete",
          style: "destructive",
          onPress: async () => {
            try {
              await deleteHistoryItems(selectedItems);
              setIsSelectionMode(false);
              setSelectedItems(new Set());
            } catch (error) {
              Alert.alert("Error", "Failed to delete items. Please try again.");
            }
          },
        },
      ]
    );
  }, [selectedItems, deleteHistoryItems]);

  const safeAreaEdges: Edge[] = ["top", "left", "right"];

  return (
    <SafeAreaView style={styles.container} edges={safeAreaEdges}>
      {/* Header */}
      {isSelectionMode ? (
        <DeleteModeHeader selectedCount={selectedItems.size} onCancel={handleCancelSelection} />
      ) : (
        <View style={styles.header}>
          <Text style={styles.title}>Virtual Try-On</Text>
        </View>
      )}

      <ScrollView style={[styles.content, isSelectionMode && styles.contentWithDelete]}>
        {/* Instructions */}
        <Text style={styles.instructions}>Select an outfit and upload your photo to see how it looks on you</Text>

        {/* Photo Tips Section */}
        <PhotoTipsSection />

        {/* Content Selection Area */}
        <View style={styles.selectionContainer}>
          <ContentSelectionBox
            title="Choose Outfit"
            iconName="checkroom"
            onPress={() => setOptionSheetVisible(true)}
            selectedImageUri={selectedOutfitUri}
          />
          <ContentSelectionBox
            title="Add Your Picture"
            iconName="add-a-photo"
            onPress={handlePhotoSelect}
            selectedImageUri={selectedPhotoUri}
          />
        </View>

        {/* Try-On Progress or Button */}
        {isProcessing ? (
          <TryOnProgress progress={progress} />
        ) : (
          !resultImageUri && (
            <PressableFade
              containerStyle={styles.tryOnButtonContainer}
              style={[styles.tryOnButton, (!selectedOutfitUri || !selectedPhotoUri) && styles.tryOnButtonDisabled]}
              onPress={handleTryOn}
              disabled={!selectedOutfitUri || !selectedPhotoUri}
            >
              <Text style={styles.tryOnButtonText}>Try It On!</Text>
            </PressableFade>
          )
        )}

        {/* Result Display */}
        {resultImageUri && (
          <View style={styles.resultContainer}>
            <Text style={styles.subtitle}>
              {isPreviewFallback ? "Studio Look Preview" : "Here's how it looks on you!"}
            </Text>
            {isPreviewFallback && selectedOutfitUri ? (
              <View style={styles.previewPair}>
                <Image source={{ uri: resultImageUri }} style={styles.previewHalf} resizeMode="cover" />
                <Image source={{ uri: selectedOutfitUri }} style={styles.previewGarment} resizeMode="contain" />
              </View>
            ) : (
              <Image source={{ uri: resultImageUri }} style={styles.resultImage} resizeMode="contain" />
            )}
            {isPreviewFallback && (
              <Text style={styles.previewNote}>
                Side-by-side Studio Preview. Add EXPO_PUBLIC_KWAI_ACCESS_KEY & SECRET_KEY for photorealistic AI garment warping.
              </Text>
            )}
            <PressableFade
              containerStyle={styles.regenerateButtonContainer}
              style={styles.regenerateButton}
              onPress={() => {
                setResultImageUri(undefined);
                handleTryOn();
              }}
            >
              <Text style={styles.regenerateButtonText}>Re-generate</Text>
            </PressableFade>
          </View>
        )}

        {/* Recently Tried Section */}
        {recentTryOns.length > 0 && (
          <RecentlyTriedSection
            items={recentTryOns}
            onItemPress={handleItemPress}
            onItemLongPress={handleLongPress}
            isSelectionMode={isSelectionMode}
            selectedItems={selectedItems}
          />
        )}
      </ScrollView>

      {/* Delete Button */}
      {isSelectionMode && <DeleteButton onDelete={handleDelete} selectedCount={selectedItems.size} />}

      <TryOnOptionSheet
        isVisible={isOptionSheetVisible}
        onClose={() => setOptionSheetVisible(false)}
        onSelect={handleOptionSelect}
      />

      <Modal
        visible={pickerModalMode !== null}
        animationType="slide"
        transparent
        onRequestClose={() => setPickerModalMode(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>
                {pickerModalMode === "single" ? "Pick From Your Closet" : "Pick a Saved Outfit"}
              </Text>
              <TouchableOpacity onPress={() => setPickerModalMode(null)}>
                <Text style={styles.modalClose}>Close</Text>
              </TouchableOpacity>
            </View>
            {pickerModalMode === "single" ? (
              <FlatList
                data={closetItems.filter(
                  (i) => Boolean(i.refinedWhiteBgUri || i.backgroundRemovedImageUri || i.imageUri)
                )}
                numColumns={3}
                keyExtractor={(item) => item.id}
                ListEmptyComponent={
                  <Text style={styles.emptyPickerText}>
                    No clothing photos in your Closet yet. Add a photo in the Closet tab first!
                  </Text>
                }
                renderItem={({ item }) => {
                  const uri = item.refinedWhiteBgUri || item.backgroundRemovedImageUri || item.imageUri;
                  return (
                    <TouchableOpacity
                      style={styles.pickerTile}
                      onPress={() => {
                        setSelectedOutfitUri(uri);
                        setResultImageUri(undefined);
                        setIsPreviewFallback(false);
                        setPickerModalMode(null);
                      }}
                    >
                      <Image source={{ uri }} style={styles.pickerImage} resizeMode="contain" />
                      <Text style={styles.pickerLabel} numberOfLines={1}>
                        {item.subcategory || item.category}
                      </Text>
                    </TouchableOpacity>
                  );
                }}
              />
            ) : (
              <FlatList
                data={savedOutfits.filter((o) => Boolean(o.imageUri))}
                numColumns={2}
                keyExtractor={(item) => item.id}
                ListEmptyComponent={
                  <Text style={styles.emptyPickerText}>
                    No saved outfits with images yet. Save an outfit in Outfits first!
                  </Text>
                }
                renderItem={({ item }) => (
                  <TouchableOpacity
                    style={styles.pickerTileOutfit}
                    onPress={() => {
                      setSelectedOutfitUri(item.imageUri);
                      setResultImageUri(undefined);
                      setIsPreviewFallback(false);
                      setPickerModalMode(null);
                    }}
                  >
                    <Image source={{ uri: item.imageUri }} style={styles.pickerImage} resizeMode="contain" />
                    <Text style={styles.pickerLabel} numberOfLines={1}>
                      {item.occasion[0] || item.tags[0] || "Saved Outfit"}
                    </Text>
                  </TouchableOpacity>
                )}
              />
            )}
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.screen_background,
  },
  header: {
    padding: 16,
    borderBottomWidth: 1,
    borderBottomColor: colors.divider_light,
  },
  title: {
    fontSize: 24,
    fontFamily: typography.bold,
    color: colors.text_primary,
  },
  content: {
    flex: 1,
    padding: 16,
  },
  instructions: {
    fontSize: 16,
    fontFamily: typography.regular,
    color: colors.text_gray,
    marginBottom: 16,
  },
  selectionContainer: {
    flexDirection: "row",
    marginHorizontal: -6,
    marginBottom: 24,
  },
  tryOnButtonContainer: {
    marginBottom: 24,
  },
  tryOnButton: {
    backgroundColor: colors.primary_yellow,
    paddingVertical: 16,
    borderRadius: 12,
    alignItems: "center",
  },
  tryOnButtonDisabled: {
    opacity: 0.5,
  },
  tryOnButtonText: {
    fontSize: 16,
    fontFamily: typography.bold,
    color: colors.text_primary,
  },
  resultContainer: {
    marginBottom: 24,
  },
  subtitle: {
    fontSize: 20,
    fontFamily: typography.medium,
    color: colors.text_primary,
    marginBottom: 12,
  },
  resultImage: {
    width: "100%",
    aspectRatio: 3 / 4,
    borderRadius: 12,
    marginBottom: 12,
    backgroundColor: colors.thumbnail_background,
  },
  regenerateButtonContainer: {
    width: "100%",
  },
  regenerateButton: {
    backgroundColor: colors.thumbnail_background,
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: "center",
  },
  regenerateButtonText: {
    fontSize: 14,
    fontFamily: typography.medium,
    color: colors.text_primary,
  },
  contentWithDelete: {
    paddingBottom: 80,
  },
  previewPair: {
    flexDirection: "row",
    gap: 10,
    marginBottom: 10,
  },
  previewHalf: {
    flex: 1,
    aspectRatio: 3 / 4,
    borderRadius: 12,
    backgroundColor: colors.thumbnail_background,
  },
  previewGarment: {
    flex: 1,
    aspectRatio: 3 / 4,
    borderRadius: 12,
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: "#EFEFEF",
  },
  previewNote: {
    fontSize: 12,
    fontFamily: typography.regular,
    color: colors.text_gray,
    marginBottom: 12,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.45)",
    justifyContent: "flex-end",
  },
  modalCard: {
    backgroundColor: colors.screen_background,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 16,
    maxHeight: "75%",
  },
  modalHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 12,
  },
  modalTitle: {
    fontFamily: typography.bold,
    fontSize: 18,
    color: colors.text_primary,
  },
  modalClose: {
    fontFamily: typography.semiBold,
    fontSize: 14,
    color: colors.text_primary,
  },
  pickerTile: {
    flex: 1 / 3,
    padding: 6,
    alignItems: "center",
  },
  pickerTileOutfit: {
    flex: 1 / 2,
    padding: 6,
    alignItems: "center",
  },
  pickerImage: {
    width: "100%",
    height: 100,
    backgroundColor: "#FFFFFF",
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#EFEFEF",
  },
  pickerLabel: {
    fontFamily: typography.medium,
    fontSize: 11,
    color: colors.text_gray,
    marginTop: 4,
  },
  emptyPickerText: {
    fontFamily: typography.regular,
    fontSize: 13,
    color: colors.text_gray,
    textAlign: "center",
    paddingVertical: 24,
  },
});

export default VirtualTryOnScreen;
