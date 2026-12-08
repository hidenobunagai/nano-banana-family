import { isHeicFile, resolveMimeType } from "@/utils/imageMime";

/** Shown when a browser cannot decode a HEIC photo (e.g. Chrome on Windows). */
export const HEIC_READ_ERROR =
  "HEIC形式の写真はこのブラウザで読み込めませんでした。iPhoneの「設定 → カメラ → フォーマット」で「互換性優先」を選ぶか、写真をJPEGに書き出してからお試しください。";

/**
 * Image optimization utilities for automatic resizing
 */

export interface ResizeOptions {
  maxWidth?: number;
  maxHeight?: number;
  quality?: number;
  maxFileSizeMB?: number;
}

const DEFAULT_OPTIONS: Required<ResizeOptions> = {
  maxWidth: 1920,
  maxHeight: 1920,
  quality: 0.85,
  maxFileSizeMB: 2,
};

/**
 * Resize an image file while maintaining aspect ratio
 */
export async function resizeImage(file: File, options: ResizeOptions = {}): Promise<File> {
  const opts = { ...DEFAULT_OPTIONS, ...options };

  const heic = isHeicFile(file);

  if (!resolveMimeType(file) && !heic) {
    // Keep original messages: non-image vs unsupported format
    if (!file.type.startsWith("image/")) {
      throw new Error("ファイルが画像ではありません。");
    }
    throw new Error("サポートされていない画像形式です。JPG、PNG、WebP、HEIC形式をご利用ください。");
  }

  // For files from cloud storage (Google Drive, etc.) on Android,
  // we need to ensure the file is fully loaded before processing
  try {
    // Read the file completely to ensure it's accessible
    await file.arrayBuffer();
  } catch {
    // If reading fails, it might be a network/permission issue
    throw new Error(
      "ファイルの読み込みに失敗しました。ネットワーク接続とファイルへのアクセス許可を確認してください。",
    );
  }

  return new Promise((resolve, reject) => {
    const img = new Image();
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");

    if (!ctx) {
      reject(new Error("Canvas context を取得できませんでした。"));
      return;
    }

    const objectUrl = URL.createObjectURL(file);
    let timeoutId: ReturnType<typeof setTimeout> | undefined;

    const clearResources = () => {
      if (timeoutId !== undefined) {
        clearTimeout(timeoutId);
        timeoutId = undefined;
      }
      URL.revokeObjectURL(objectUrl);
    };

    timeoutId = setTimeout(() => {
      clearResources();
      reject(new Error("画像の読み込みがタイムアウトしました。"));
    }, 10000); // 10 second timeout

    img.onload = () => {
      clearResources();

      try {
        // Calculate new dimensions while maintaining aspect ratio
        const { width: newWidth, height: newHeight } = calculateNewDimensions(
          img.width,
          img.height,
          opts.maxWidth,
          opts.maxHeight,
        );

        // If no resizing is needed and file size is acceptable, return original.
        // HEIC never takes this shortcut: it must be converted to JPEG first,
        // because the server only accepts JPG/PNG/WebP.
        if (
          !heic &&
          newWidth === img.width &&
          newHeight === img.height &&
          file.size <= opts.maxFileSizeMB * 1024 * 1024
        ) {
          resolve(file);
          return;
        }

        // Set canvas dimensions
        canvas.width = newWidth;
        canvas.height = newHeight;

        // Use high-quality image smoothing
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";

        // Draw and resize the image
        ctx.drawImage(img, 0, 0, newWidth, newHeight);

        // Convert to blob (HEIC becomes JPEG: the canvas cannot encode HEIC,
        // and JPEG is what the server accepts)
        const outputType = heic ? "image/jpeg" : file.type;
        const outputName = heic ? file.name.replace(/\.[^.]+$/, ".jpg") : file.name;
        canvas.toBlob(
          (blob) => {
            if (!blob) {
              reject(new Error("画像の圧縮に失敗しました。"));
              return;
            }

            // Create new file with optimized image
            const optimizedFile = new File([blob], outputName, {
              type: outputType,
              lastModified: Date.now(),
            });

            resolve(optimizedFile);
          },
          outputType,
          opts.quality,
        );
      } catch (error) {
        reject(error);
      }
    };

    img.onerror = () => {
      clearResources();
      reject(new Error(heic ? HEIC_READ_ERROR : "画像の読み込みに失敗しました。"));
    };

    // Load the image
    img.src = objectUrl;
  });
}

/**
 * Calculate new dimensions while maintaining aspect ratio
 */
function calculateNewDimensions(
  originalWidth: number,
  originalHeight: number,
  maxWidth: number,
  maxHeight: number,
): { width: number; height: number } {
  // If image is already smaller than max dimensions, keep original size
  if (originalWidth <= maxWidth && originalHeight <= maxHeight) {
    return { width: originalWidth, height: originalHeight };
  }

  const aspectRatio = originalWidth / originalHeight;

  let newWidth = maxWidth;
  let newHeight = maxWidth / aspectRatio;

  // If height exceeds max height, adjust based on height instead
  if (newHeight > maxHeight) {
    newHeight = maxHeight;
    newWidth = maxHeight * aspectRatio;
  }

  return {
    width: Math.round(newWidth),
    height: Math.round(newHeight),
  };
}
