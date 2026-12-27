export type StyleAesthetic =
  | "Minimalist"
  | "Smart Casual"
  | "Streetwear"
  | "Classic"
  | "Athleisure"
  | "Bold & Trendy";

export interface UserProfile {
  id: string;
  name: string;
  email: string;
  aesthetic: StyleAesthetic;
  preferredFit: "Slim" | "Regular" | "Relaxed" | "Oversized";
  favoriteColors: string[];
  budgetTier: "Budget" | "Mid-Range" | "Premium";
  createdAt: string;
}

export interface StoredUserRecord {
  profile: UserProfile;
  passwordHash: string;
}
