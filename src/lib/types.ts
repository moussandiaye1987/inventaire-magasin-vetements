export type Role = "employee" | "manager";

export type Profile = {
  id: string;
  store_id: string;
  full_name: string;
  email: string | null;
  role: Role;
  active: boolean;
};

export type Store = { id: string; name: string; currency: string };

export type CatalogVariant = {
  variant_id: string;
  store_id: string;
  internal_ref: string;
  color: string | null;
  size: string;
  sale_price: number | null;
  photo_url: string | null;
  unit_weight_g: number | null;
  product_id: string;
  garment_type: string;
  model_name: string;
  brand: string | null;
  barcodes: string[];
};

export type StockRow = CatalogVariant & { quantity: number; reserved: number; available: number };

export type SaveCountResult = {
  status: "saved" | "conflict";
  quantity: number | null;
  version: number | null;
  updated_by: string | null;
  updated_at: string | null;
};

export const SPECIAL_SIZES = ["Taille unique", "Sans taille"] as const;

export function variantLabel(v: Pick<CatalogVariant, "color" | "size">) {
  return [v.color, v.size].filter(Boolean).join(" · ");
}
