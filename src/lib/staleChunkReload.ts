/**
 * Sau mỗi lần deploy, tên file JS (có mã hash) thay đổi. Tab đang mở sẵn (hoặc trang lấy từ cache)
 * vẫn xin file cũ → máy chủ trả về trang HTML thay vì JS → tải module lỗi → màn hình trắng.
 * Cách xử lý: phát hiện lỗi này và tự tải lại trang 1 lần để lấy phiên bản mới.
 */
const KEY = 'hkt-stale-chunk-reload-at';
const MIN_GAP_MS = 30_000; // tránh tải lại liên tục nếu lỗi không phải do phiên bản cũ

export function isChunkLoadError(err: unknown): boolean {
  const msg = String((err as { message?: string })?.message ?? err ?? '');
  return /dynamically imported module|Importing a module script failed|error loading dynamically|Failed to fetch dynamically|MIME type|ChunkLoadError|Unable to preload CSS/i.test(
    msg,
  );
}

/** Tải lại trang để lấy bản mới. Trả về false nếu vừa tải lại gần đây (không tải lại nữa). */
export function reloadForNewVersion(): boolean {
  let last = 0;
  try {
    last = Number(sessionStorage.getItem(KEY) || 0);
  } catch {
    /* bỏ qua */
  }
  if (Date.now() - last < MIN_GAP_MS) return false;
  try {
    sessionStorage.setItem(KEY, String(Date.now()));
  } catch {
    /* bỏ qua */
  }
  window.location.reload();
  return true;
}

/** Bọc hàm import() của trang: nếu tải lỗi do phiên bản cũ thì tự tải lại trang. */
export function withStaleReload<T>(load: () => Promise<T>): () => Promise<T> {
  return () =>
    load().catch((err) => {
      if (isChunkLoadError(err) && reloadForNewVersion()) {
        // Trang đang tải lại: giữ màn hình chờ, không ném lỗi
        return new Promise<T>(() => {});
      }
      throw err;
    });
}

/** Lắng nghe lỗi preload của Vite (CSS/JS phụ) */
export function installStaleChunkHandler() {
  window.addEventListener('vite:preloadError', (event) => {
    if (reloadForNewVersion()) event.preventDefault();
  });
}
