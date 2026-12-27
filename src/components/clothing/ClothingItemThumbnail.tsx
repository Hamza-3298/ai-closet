import React from "react";
import { Image, StyleSheet, Text, View } from "react-native";
import { MaterialIcons } from "@expo/vector-icons";
import { ClothingItem } from "../../types/ClothingItem";
import { colors } from "../../styles/colors";
import PressableFade from "../common/PressableFade";

type Props = {
  item: ClothingItem;
  onPress: () => void;
  onLongPress?: () => void;
  isSelectable?: boolean;
  isSelected?: boolean;
};

const ClothingItemThumbnail = ({ item, onPress, onLongPress, isSelectable, isSelected }: Props) => {
  const imageUri = item.refinedWhiteBgUri || item.backgroundRemovedImageUri || item.imageUri;

  return (
    <PressableFade
      containerStyle={styles.container}
      style={styles.pressableContent}
      onPress={onPress}
      onLongPress={onLongPress}
    >
      <View style={[styles.card, isSelected && styles.cardSelected]}>
        {imageUri ? (
          <Image
            source={{ uri: imageUri }}
            style={styles.image}
            resizeMode="contain"
          />
        ) : (
          <View style={styles.placeholder}>
            <MaterialIcons name="checkroom" size={24} color={colors.text_gray} />
            <Text style={styles.placeholderColor} numberOfLines={1}>
              {item.color[0] || "Essential"}
            </Text>
            <Text style={styles.placeholderSub} numberOfLines={2}>
              {item.subcategory || item.category}
            </Text>
          </View>
        )}
        {isSelectable && (
          <View style={styles.checkboxContainer}>
            <View style={[styles.checkbox, isSelected && styles.checkboxSelected]}>
              {isSelected && <MaterialIcons name="check" size={16} color={colors.screen_background} />}
            </View>
          </View>
        )}
      </View>
    </PressableFade>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1 / 3,
    aspectRatio: 1,
    padding: 6,
  },
  pressableContent: {
    flex: 1,
  },
  card: {
    flex: 1,
    backgroundColor: "#FFFFFF",
    borderRadius: 12,
    padding: 4,
    borderWidth: 1,
    borderColor: "#EFEFEF",
  },
  cardSelected: {
    borderColor: colors.primary_yellow,
  },
  image: {
    width: "100%",
    height: "100%",
  },
  placeholder: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 6,
    gap: 2,
  },
  placeholderColor: {
    fontSize: 11,
    fontWeight: "700",
    color: colors.text_primary,
  },
  placeholderSub: {
    fontSize: 10,
    color: colors.text_gray,
    textAlign: "center",
  },
  checkboxContainer: {
    position: "absolute",
    top: 8,
    right: 8,
  },
  checkbox: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: colors.thumbnail_background,
    borderWidth: 2,
    borderColor: colors.primary_yellow,
    alignItems: "center",
    justifyContent: "center",
  },
  checkboxSelected: {
    backgroundColor: colors.primary_yellow,
  },
});

export default ClothingItemThumbnail;
