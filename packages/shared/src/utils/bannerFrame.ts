/** First-screen banner frame. Width divided by height, matching the phone slot. */
export const LOGIN_BANNER_WIDTH_OVER_HEIGHT = 16 / 5;
export const LOGIN_BANNER_STORAGE_PATH = 'login_banner/current.jpg';
export const LOGIN_BANNER_MIN_ZOOM = 1;
export const LOGIN_BANNER_MAX_ZOOM = 4;

export interface BannerSourceRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface BannerPlacement {
  left: number;
  top: number;
  width: number;
  height: number;
  source: BannerSourceRect;
}

function positive(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

/**
 * Cover-fit an image in the preview, then apply zoom and pan.
 * Zoom 1 fills the frame. Pan is in preview pixels and is clamped so the frame stays covered.
 * `source` is the rectangle of the original image that the frame shows.
 */
export function bannerPlacement(
  imageWidth: number,
  imageHeight: number,
  viewWidth: number,
  viewHeight: number,
  zoom: number,
  panX: number,
  panY: number,
): BannerPlacement | null {
  if (![imageWidth, imageHeight, viewWidth, viewHeight].every(positive)) return null;
  const clampedZoom = Math.min(LOGIN_BANNER_MAX_ZOOM, Math.max(LOGIN_BANNER_MIN_ZOOM, Number.isFinite(zoom) ? zoom : LOGIN_BANNER_MIN_ZOOM));
  const cover = Math.max(viewWidth / imageWidth, viewHeight / imageHeight);
  const width = imageWidth * cover * clampedZoom;
  const height = imageHeight * cover * clampedZoom;
  const maxPanX = Math.max(0, (width - viewWidth) / 2);
  const maxPanY = Math.max(0, (height - viewHeight) / 2);
  const clampedPanX = Math.min(maxPanX, Math.max(-maxPanX, Number.isFinite(panX) ? panX : 0));
  const clampedPanY = Math.min(maxPanY, Math.max(-maxPanY, Number.isFinite(panY) ? panY : 0));
  const left = (viewWidth - width) / 2 + clampedPanX;
  const top = (viewHeight - height) / 2 + clampedPanY;
  const scale = width / imageWidth;
  return {
    left,
    top,
    width,
    height,
    source: {
      x: -left / scale,
      y: -top / scale,
      width: viewWidth / scale,
      height: viewHeight / scale,
    },
  };
}
