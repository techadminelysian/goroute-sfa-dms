import { ref, uploadBytes, getDownloadURL } from 'firebase/storage';
import { getFirebaseStorage } from './config';

export interface UploadCompanyLogoResult {
  success: boolean;
  url?: string;
  storageMode?: 'FIREBASE_STORAGE' | 'EMBEDDED_OPTIMIZED';
  error?: string;
}

const ALLOWED_IMAGE_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/svg+xml',
  'image/gif',
]);

const MAX_INPUT_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB raw upload limit
const MAX_STORAGE_DIRECT_BYTES = 2 * 1024 * 1024; // 2 MB Firebase Storage limit
const MAX_EMBEDDED_DATA_URI_CHARS = 120 * 1024; // ~90 KB binary, safely well below Firestore 1 MB limit

const getFileExtension = (file: File): string => {
  const fromName = file.name.split('.').pop()?.toLowerCase() || '';
  if (/^[a-z0-9]{2,5}$/.test(fromName)) return fromName;
  if (file.type === 'image/png') return 'png';
  if (file.type === 'image/webp') return 'webp';
  if (file.type === 'image/svg+xml') return 'svg';
  if (file.type === 'image/gif') return 'gif';
  return 'jpg';
};

const readFileAsDataUrl = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to read image file.'));
      }
    };
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });

const loadImageElement = (src: string): Promise<HTMLImageElement> =>
  new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not decode image file.'));
    img.src = src;
  });

/**
 * Resizes and compresses any image (PNG, JPG, WEBP, GIF, SVG) on an HTML5 canvas
 * into a crisp, compact data URI (PNG/WEBP/JPEG <= 120 KB) compatible with both
 * Web Portal <img> and Android Mobile App Coil / Glide / BitmapFactory.
 */
const optimizeImageToDataUri = async (file: File): Promise<string> => {
  const rawDataUrl = await readFileAsDataUrl(file);
  const img = await loadImageElement(rawDataUrl);

  const srcWidth = img.naturalWidth || img.width || 256;
  const srcHeight = img.naturalHeight || img.height || 256;

  const renderAtMaxDim = (maxDim: number, mimeType: string, quality?: number): string => {
    const scale = Math.min(1, maxDim / Math.max(srcWidth, srcHeight));
    const targetW = Math.max(1, Math.round(srcWidth * scale));
    const targetH = Math.max(1, Math.round(srcHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Browser canvas is unavailable for image optimization.');
    }

    ctx.clearRect(0, 0, targetW, targetH);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, targetW, targetH);

    return quality !== undefined ? canvas.toDataURL(mimeType, quality) : canvas.toDataURL(mimeType);
  };

  // Preserve transparency cleanly with PNG first at crisp 240px icon resolution
  const candidates: Array<{ maxDim: number; mime: string; quality?: number }> = [
    { maxDim: 240, mime: 'image/png' },
    { maxDim: 240, mime: 'image/webp', quality: 0.9 },
    { maxDim: 192, mime: 'image/webp', quality: 0.82 },
    { maxDim: 192, mime: 'image/png' },
    { maxDim: 160, mime: 'image/webp', quality: 0.78 },
    { maxDim: 160, mime: 'image/jpeg', quality: 0.85 },
    { maxDim: 128, mime: 'image/jpeg', quality: 0.75 },
  ];

  // For opaque JPEGs, prefer compact WebP/JPEG immediately so photo logos stay tiny
  const isOpaqueSource = file.type === 'image/jpeg' || file.type === 'image/jpg';
  const orderedCandidates = isOpaqueSource
    ? candidates.filter((c) => c.mime !== 'image/png').concat(candidates.filter((c) => c.mime === 'image/png'))
    : candidates;

  for (const cand of orderedCandidates) {
    const dataUrl = renderAtMaxDim(cand.maxDim, cand.mime, cand.quality);
    if (dataUrl.startsWith(`data:${cand.mime}`) && dataUrl.length <= MAX_EMBEDDED_DATA_URI_CHARS) {
      return dataUrl;
    }
  }

  return renderAtMaxDim(128, 'image/jpeg', 0.65);
};

/**
 * Uploads a Principal Company logo image to Firebase Storage under
 * `company_logos/{tenantId}/{companyKey}_{timestamp}.{ext}` and returns its download URL.
 * If Firebase Storage is blocked by bucket rules (e.g. `storage/unauthorized`) or CORS,
 * automatically falls back to a crisp, canvas-optimized <= 90 KB data URI so logo upload
 * succeeds seamlessly for both Web Portal and Android Mobile App.
 */
export const uploadCompanyLogo = async (
  file: File,
  companyKey: string,
  tenantId: string
): Promise<UploadCompanyLogoResult> => {
  if (!file) {
    return { success: false, error: 'No image file selected.' };
  }

  const normalizedType = (file.type || '').toLowerCase();
  if (normalizedType && !ALLOWED_IMAGE_TYPES.has(normalizedType)) {
    return {
      success: false,
      error: 'Unsupported file format. Please upload PNG, JPG, WEBP, GIF, or SVG.',
    };
  }

  if (file.size > MAX_INPUT_SIZE_BYTES) {
    return {
      success: false,
      error: 'Logo file exceeds 5 MB limit. Please choose a smaller image.',
    };
  }

  const storage = getFirebaseStorage();
  if (storage && file.size <= MAX_STORAGE_DIRECT_BYTES) {
    try {
      const safeTenant = (tenantId || 'tenant_default').replace(/[^a-zA-Z0-9_-]/g, '_');
      const safeKey = (companyKey || 'company').replace(/[^a-zA-Z0-9_-]/g, '_').toLowerCase();
      const ext = getFileExtension(file);
      const objectPath = `company_logos/${safeTenant}/${safeKey}_${Date.now()}.${ext}`;
      const storageRef = ref(storage, objectPath);

      await uploadBytes(storageRef, file, {
        contentType: file.type || 'image/png',
        cacheControl: 'public, max-age=31536000',
      });

      const downloadUrl = await getDownloadURL(storageRef);
      return { success: true, url: downloadUrl, storageMode: 'FIREBASE_STORAGE' };
    } catch (err: any) {
      const code = String(err?.code || '');
      const msg = String(err?.message || '').toLowerCase();
      const canFallback =
        code === 'storage/unauthorized' ||
        code === 'storage/unauthenticated' ||
        code === 'storage/unknown' ||
        code === 'storage/bucket-not-found' ||
        code === 'storage/retry-limit-exceeded' ||
        msg.includes('network') ||
        msg.includes('cors') ||
        msg.includes('unauthorized');

      if (!canFallback) {
        return {
          success: false,
          error: err?.message || 'Failed to upload company logo.',
        };
      }
      console.warn(
        `[StorageService] Firebase Storage upload blocked (${code || 'error'}); using optimized embedded logo fallback.`
      );
    }
  }

  try {
    const optimizedUrl = await optimizeImageToDataUri(file);
    return {
      success: true,
      url: optimizedUrl,
      storageMode: 'EMBEDDED_OPTIMIZED',
    };
  } catch (fallbackErr: any) {
    return {
      success: false,
      error:
        fallbackErr?.message ||
        'Could not process the selected image file. Please try another PNG, JPG, or WEBP image or paste a direct image URL below.',
    };
  }
};
