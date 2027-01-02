import type { Question } from '../types';
import { Capacitor } from '@capacitor/core';
import { Media } from '@capacitor-community/media';

export type QuestionImageFormat = '9:16' | '16:9';

export interface SaveCapabilities {
  isCapacitorNative: boolean;
  platform: string;
  isAndroid: boolean;
  isMobileBrowser: boolean;
  hasGalleryPlugin: boolean;
  hasFilesystemPlugin: boolean;
  hasSharePlugin: boolean;
  canWebShareFiles: boolean;
}

export type SaveMethod =
  | 'capacitor-gallery'
  | 'capacitor-filesystem'
  | 'capacitor-share'
  | 'web-share'
  | 'download';

export interface SaveImageResult {
  success: boolean;
  method: SaveMethod;
  filename: string;
  message: string;
}

export function buildQuestionImageFilename(
  question: Pick<Question, 'categoryId' | 'number'>,
  format: QuestionImageFormat,
  showCorrectAnswer: boolean
): string {
  const cat = String(question.categoryId || '001').replace(/[^a-zA-Z0-9_-]/g, '');
  const num = String(question.number || 1).padStart(3, '0');
  const ratio = format === '9:16' ? '9x16' : '16x9';
  const suffix = showCorrectAnswer ? '-answer' : '';
  return `khyali-quiz-${cat}-q${num}-${ratio}${suffix}.png`;
}

export function detectSaveCapabilities(): SaveCapabilities {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return {
      isCapacitorNative: false,
      platform: 'web',
      isAndroid: false,
      isMobileBrowser: false,
      hasGalleryPlugin: false,
      hasFilesystemPlugin: false,
      hasSharePlugin: false,
      canWebShareFiles: false,
    };
  }

  const isCapacitorNative = Capacitor.isNativePlatform();
  const platform = isCapacitorNative ? Capacitor.getPlatform() : 'web';
  const ua = navigator.userAgent || '';
  const isAndroid = platform === 'android' || /Android/i.test(ua);
  const isMobileBrowser =
    !isCapacitorNative && /Android|iPhone|iPad|iPod|Mobile/i.test(ua);

  let canWebShareFiles = false;
  try {
    if (typeof navigator.share === 'function' && typeof navigator.canShare === 'function') {
      const probe = new File([new Uint8Array([137, 80, 78, 71])], 'probe.png', {
        type: 'image/png',
      });
      canWebShareFiles = navigator.canShare({ files: [probe] });
    }
  } catch {
    canWebShareFiles = false;
  }

  return {
    isCapacitorNative,
    platform,
    isAndroid,
    isMobileBrowser,
    hasGalleryPlugin: isCapacitorNative && typeof Media.savePhoto === 'function',
    hasFilesystemPlugin: false,
    hasSharePlugin: false,
    canWebShareFiles,
  };
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('PNG image data could not be read.'));
    };
    reader.onerror = () => reject(new Error('Failed to read PNG image data.'));
    reader.readAsDataURL(blob);
  });
}

export function downloadPngBlob(blob: Blob, filename: string): SaveImageResult {
  const url = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.rel = 'noopener';
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  }
  return {
    success: true,
    method: 'download',
    filename,
    message: `PNG image downloaded as ${filename}.`,
  };
}

async function getOrCreateAlbumIdentifier(albumName: string): Promise<string> {
  const findAlbum = async (): Promise<string | undefined> => {
    const response = await Media.getAlbums();
    return response.albums.find(
      (album) => album.name.toLowerCase() === albumName.toLowerCase()
    )?.identifier;
  };

  const existing = await findAlbum();
  if (existing) return existing;

  await Media.createAlbum({ name: albumName });
  const created = await findAlbum();
  if (!created) {
    throw new Error('The Khyali Quiz Studio photo album could not be created.');
  }
  return created;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === 'string' && error) return error;
  return 'Android could not save this PNG to the Gallery. Please try again.';
}

/**
 * Saves native-app images through the registered Capacitor Media plugin.
 * Browser users get Web Share where supported, otherwise a regular PNG download.
 */
export async function savePngToGalleryOrDevice(
  blob: Blob,
  filename: string,
  title = 'Khyali Quiz Studio Question',
  options?: { preferShareSheet?: boolean }
): Promise<SaveImageResult> {
  const caps = detectSaveCapabilities();

  if (caps.isCapacitorNative) {
    try {
      const path = await blobToDataUrl(blob);
      const albumIdentifier = caps.isAndroid
        ? await getOrCreateAlbumIdentifier('Khyali Quiz Studio')
        : undefined;

      await Media.savePhoto({
        path,
        ...(albumIdentifier ? { albumIdentifier } : {}),
        ...(caps.isAndroid ? { fileName: filename.replace(/\.png$/i, '') } : {}),
      });

      return {
        success: true,
        method: 'capacitor-gallery',
        filename,
        message: `Saved to your device Gallery in the Khyali Quiz Studio album: ${filename}`,
      };
    } catch (error) {
      // Never report a successful download as a successful Gallery save in the native app.
      return {
        success: false,
        method: 'capacitor-gallery',
        filename,
        message: `Gallery save failed: ${errorMessage(error)}`,
      };
    }
  }

  if ((caps.isMobileBrowser || options?.preferShareSheet) && caps.canWebShareFiles) {
    try {
      const file = new File([blob], filename, { type: 'image/png' });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ title, files: [file] });
        return {
          success: true,
          method: 'web-share',
          filename,
          message: `Shared ${filename}. Choose “Save image” in the share menu.`,
        };
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        return {
          success: false,
          method: 'web-share',
          filename,
          message: 'Save cancelled. You can try again or use Download PNG.',
        };
      }
      // A browser share failure falls back to a normal PNG download.
    }
  }

  return downloadPngBlob(blob, filename);
}
