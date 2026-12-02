/**
 * Lịch sử thao tác ↔ Google Sheets (sheet LICH_SU_THAO_TAC)
 *
 * - Chỉ THÊM dòng, không bao giờ xoá / ghi đè → máy này không làm mất lịch sử của máy khác.
 * - Ghi: thao tác mới được gửi lên sau vài giây (gom lại), lỗi thì tự gửi lại.
 * - Đọc: khi mở tab "Lịch sử thao tác" mới tải các dòng mới nhất từ sheet về (không nằm trong lần tải chính).
 *
 * Cột A–L: id | Thời gian | Module | Nhân viên | Mã NV | Chức vụ | Thao tác | Đối tượng | NPP / Khách hàng
 *          | Tóm tắt | Nội dung chi tiết | Dữ liệu (JSON để web đọc lại)
 */
import { toSheetDateTime } from './sheetDate';
import { postSheetsJson } from './googleSheetsService';
import { sheetsRequestHeaders } from '@/stores/appSettingsStore';
import { actionLabels, useModuleAuditStore, type ModuleAuditLog } from '@/stores/moduleAuditStore';
import { useOrderLogStore } from '@/stores/orderLogStore';
import type { OrderAuditLog } from '@/types/hoaKhangThanh';

export const AUDIT_SHEET = 'LICH_SU_THAO_TAC';
export const AUDIT_HEADER = [
  'id',
  'Thời gian',
  'Module',
  'Nhân viên',
  'Mã NV',
  'Chức vụ',
  'Thao tác',
  'Đối tượng',
  'NPP / Khách hàng',
  'Tóm tắt',
  'Nội dung chi tiết',
  'Dữ liệu (JSON)',
];

const MODULE_LABELS: Record<string, string> = {
  hoa: 'Danh sách hoa',
  ncc: 'Danh sách NCC',
  npp: 'Danh sách NPP',
  'don-hang-ncc': 'Đơn hàng NCC',
  'ton-kho': 'Tồn kho',
  'nhan-vien': 'Nhân viên',
  'thu-chi': 'Thu chi',
  'cong-no': 'Công nợ',
};

/** Giữ trên máy tối đa bấy nhiêu dòng mỗi loại (đủ cho màn hình lịch sử) */
const LOCAL_CAP = 1500;
const CELL_MAX = 45000; // ô Google Sheets tối đa 50.000 ký tự
const SYNCED_KEY = 'hkt-audit-synced-ids';

// ---------- id đã lên sheet (lưu trên máy để không gửi trùng) ----------
let synced: Set<string> | null = null;
function syncedIds(): Set<string> {
  if (synced) return synced;
  try {
    synced = new Set(JSON.parse(localStorage.getItem(SYNCED_KEY) || '[]'));
  } catch {
    synced = new Set();
  }
  return synced;
}
function saveSynced() {
  try {
    // chỉ cần nhớ các id còn trên máy
    const live = new Set([
      ...useOrderLogStore.getState().logs.map((l) => l.id),
      ...useModuleAuditStore.getState().logs.map((l) => l.id),
    ]);
    const keep = [...syncedIds()].filter((id) => live.has(id));
    synced = new Set(keep);
    localStorage.setItem(SYNCED_KEY, JSON.stringify(keep));
  } catch {
    /* bỏ qua */
  }
}

function clip(text: string, max = CELL_MAX): string {
  return text.length > max ? `${text.slice(0, max - 20)}… (đã rút gọn)` : text;
}

/** Bản ghi đơn hàng: chỉ giữ phần chi tiết mặt hàng cần cho màn hình chi tiết (cho nhẹ) */
function slimOrderLog(l: OrderAuditLog) {
  const { snapshot, ...rest } = l;
  const items = (snapshot?.items || []).map((i) => ({
    flowerCode: i.flowerCode,
    flowerName: i.flowerName,
    quantity: i.quantity,
    unitPrice: i.unitPrice,
    amount: i.amount,
  }));
  return { ...rest, ...(items.length ? { snapshot: { items } } : {}) };
}

function orderRow(l: OrderAuditLog): unknown[] {
  let json = JSON.stringify({ k: 'order', ...slimOrderLog(l) });
  if (json.length > CELL_MAX) json = JSON.stringify({ k: 'order', ...l, snapshot: undefined, diff: undefined });
  return [
    l.id,
    toSheetDateTime(l.timestamp),
    'Đơn hàng',
    l.performerName || '',
    l.performerCode || '',
    l.performerRole || '',
    l.actionLabel || l.action || '',
    l.orderCode || '',
    l.distributorName || '',
    clip(l.summary || ''),
    clip(l.details || ''),
    clip(json),
  ];
}

function moduleRow(l: ModuleAuditLog): unknown[] {
  const action = actionLabels[l.action] || l.action;
  const changes = (l.changes || []).map((c) => `${c.field}: ${c.before} → ${c.after}`).join(' | ');
  let json = JSON.stringify({ k: 'module', ...l });
  if (json.length > CELL_MAX) {
    // Thay đổi quá dài (vd. cả danh sách mặt hàng) → rút gọn từng giá trị
    const short = (v: string) => (v.length > 300 ? `${v.slice(0, 300)}…` : v);
    json = JSON.stringify({ k: 'module', ...l, changes: l.changes.map((c) => ({ ...c, before: short(c.before), after: short(c.after) })) });
  }
  return [
    l.id,
    toSheetDateTime(l.timestamp),
    MODULE_LABELS[l.module] || l.module,
    l.performer || '',
    l.performerCode || '',
    '',
    action,
    l.record || '',
    '',
    clip(`${action} ${l.record || ''}`.trim()),
    clip(changes),
    clip(json),
  ];
}

// ---------- Gửi lên sheet ----------
let timer: ReturnType<typeof setTimeout> | null = null;
let inFlight = false;
let retryMs = 15_000;

function pendingRows(): { ids: string[]; rows: unknown[][] } {
  const done = syncedIds();
  const ids: string[] = [];
  const rows: unknown[][] = [];
  // cũ trước, mới sau → sheet xếp theo thời gian, dòng cuối là mới nhất
  const all: { ts: string; id: string; row: () => unknown[] }[] = [
    ...useOrderLogStore
      .getState()
      .logs.filter((l) => l.id && !l.id.startsWith('log-seed-') && !done.has(l.id))
      .map((l) => ({ ts: l.timestamp, id: l.id, row: () => orderRow(l) })),
    ...useModuleAuditStore
      .getState()
      .logs.filter((l) => l.id && !done.has(l.id))
      .map((l) => ({ ts: l.timestamp, id: l.id, row: () => moduleRow(l) })),
  ].sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0));
  for (const x of all) {
    ids.push(x.id);
    rows.push(x.row());
  }
  return { ids, rows };
}

export async function flushAuditLogs(): Promise<void> {
  if (inFlight) return;
  const { ids, rows } = pendingRows();
  if (rows.length === 0) return;
  inFlight = true;
  try {
    // gửi từng đợt 300 dòng cho gọn
    for (let i = 0; i < rows.length; i += 300) {
      const result = await postSheetsJson('/api/google-sheets/sync-rows', {
        tables: [{ sheet: AUDIT_SHEET, upserts: rows.slice(i, i + 300), deletes: [] }],
      });
      if (!result.success || (result.data?.missing || []).includes(AUDIT_SHEET)) {
        throw new Error(result.error || `Chưa có sheet ${AUDIT_SHEET}`);
      }
      ids.slice(i, i + 300).forEach((id) => syncedIds().add(id));
      saveSynced();
    }
    retryMs = 15_000;
  } catch (e) {
    console.warn('[audit] Gửi lịch sử lên Google Sheets lỗi, sẽ thử lại:', e);
    schedule(retryMs);
    retryMs = Math.min(retryMs * 2, 5 * 60_000);
  } finally {
    inFlight = false;
  }
}

function schedule(delay = 3000) {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    void flushAuditLogs();
  }, delay);
}

let started = false;
/** Gọi 1 lần sau khi dữ liệu trên máy đã nạp xong */
export function initAuditSheetSync() {
  if (started) return;
  started = true;
  useOrderLogStore.subscribe((s, prev) => s.logs !== prev.logs && schedule());
  useModuleAuditStore.subscribe((s, prev) => s.logs !== prev.logs && schedule());
  schedule(8000); // gửi phần lịch sử cũ còn trên máy (nếu chưa gửi)
}

// ---------- Tải từ sheet ----------
let lastFetch = 0;
let fetching: Promise<{ success: boolean; count: number; error?: string }> | null = null;

/** Tải lịch sử mới nhất trên sheet về, gộp với lịch sử trên máy. */
export function fetchAuditHistory(force = false) {
  if (fetching) return fetching;
  if (!force && Date.now() - lastFetch < 30_000) return Promise.resolve({ success: true, count: 0 });
  fetching = (async () => {
    try {
      const res = await fetch('/api/google-sheets/history', { headers: sheetsRequestHeaders() });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data?.error ? JSON.stringify(data.error) : `Mã ${res.status}`);
      const orderLogs: OrderAuditLog[] = [];
      const moduleLogs: ModuleAuditLog[] = [];
      for (const r of (data.values || []) as unknown[][]) {
        const raw = String(r[11] ?? '').trim();
        if (!raw.startsWith('{')) continue;
        try {
          const { k, ...log } = JSON.parse(raw);
          if (!log.id) continue;
          if (k === 'order') orderLogs.push(log as OrderAuditLog);
          else if (k === 'module') moduleLogs.push(log as ModuleAuditLog);
        } catch {
          /* bỏ qua dòng hỏng */
        }
      }
      // Đánh dấu đã có trên sheet trước khi gộp (tránh gửi ngược lại)
      [...orderLogs, ...moduleLogs].forEach((l) => syncedIds().add(l.id));
      const merge = <T extends { id: string; timestamp: string }>(local: T[], remote: T[]) => {
        const byId = new Map<string, T>();
        for (const l of remote) byId.set(l.id, l);
        for (const l of local) byId.set(l.id, l); // bản trên máy (đầy đủ hơn) được ưu tiên
        return [...byId.values()].sort((a, b) => (a.timestamp < b.timestamp ? 1 : -1)).slice(0, LOCAL_CAP);
      };
      useOrderLogStore.setState((s) => ({ logs: merge(s.logs, orderLogs) }));
      useModuleAuditStore.setState((s) => ({ logs: merge(s.logs, moduleLogs) }));
      saveSynced();
      lastFetch = Date.now();
      return { success: true, count: orderLogs.length + moduleLogs.length };
    } catch (e) {
      console.warn('[audit] Không tải được lịch sử từ Google Sheets:', e);
      return { success: false, count: 0, error: e instanceof Error ? e.message : String(e) };
    } finally {
      fetching = null;
    }
  })();
  return fetching;
}
