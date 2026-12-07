/** What the portal takes as a picture for the standard material list (its material_picture_upload job). */
export const PICTURE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export const MAX_PICTURE = 5 * 1024 * 1024;

/** Why a file can't be a picture, as the API's error code, or null: checked before it is sent. */
export function pictureProblem(file: { type: string; size: number }): "unsupported_image" | "picture_too_big" | null {
  if (!(PICTURE_TYPES as readonly string[]).includes(file.type)) return "unsupported_image";
  if (file.size > MAX_PICTURE) return "picture_too_big";
  return null;
}

/** A file's bytes in Base64, as the upload route takes them. */
export function base64Of(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/** What reading a shop's page found (material_from_link). */
export interface Found {
  url: string;
  site: string;
  title: string | null;
  picture: string | null;
  priceCents: number | null;
  currency: string | null;
}

/** The form's fields a find fills: the English name only when it is empty, the price only in euros. */
export function fromFound(found: Found, current: { nameEn: string }) {
  return {
    link: found.url,
    ...(found.title && !current.nameEn.trim() ? { nameEn: found.title.slice(0, 200) } : {}),
    ...(found.priceCents !== null && (found.currency ?? "EUR").toUpperCase() === "EUR"
      ? { price: (found.priceCents / 100).toFixed(2) }
      : {}),
    ...(found.picture ? { picture: found.picture } : {}),
  };
}
