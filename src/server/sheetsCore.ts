/**
 * Lõi đọc/ghi Google Sheets bằng service account (private key trong biến môi trường).
 * Không phụ thuộc Node: dùng Web Crypto + fetch nên chạy được trên
 *  - Vite dev / Vercel (Node, qua googleSheetsHandler.ts)
 *  - Cloudflare Pages Functions (functions/api/google-sheets/[[path]].ts)
 */
import { buildSheetTables, type SheetSyncBody } from '../lib/sheetTables.js';

export interface SheetsEnv {
  GOOGLE_PRIVATE_KEY?: string;
  GOOGLE_CLIENT_EMAIL?: string;
  VITE_GOOGLE_SPREADSHEET_ID?: string;
  VITE_GOOGLE_SPREADSHEET_URL?: string;
  VITE_GOOGLE_SPREADSHEET_TITLE?: string;
  [key: string]: unknown;
}

export interface SheetsConfig {
  spreadsheetId: string;
  spreadsheetUrl: string;
  title: string;
  clientEmail: string;
  privateKey: string;
}

const DEFAULT_SPREADSHEET_ID = '1iFYENcKF-9y5y_cfsmSjZyfbITMl1aIYwYgPL6i9vnQ';
const DEFAULT_CLIENT_EMAIL = 'ca-nhan@h161-508101.iam.gserviceaccount.com';

export function resolveSheetsConfig(env: SheetsEnv): SheetsConfig {
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const spreadsheetId = str(env.VITE_GOOGLE_SPREADSHEET_ID) || DEFAULT_SPREADSHEET_ID;
  return {
    spreadsheetId,
    spreadsheetUrl:
      str(env.VITE_GOOGLE_SPREADSHEET_URL) || `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit?gid=0#gid=0`,
    title: str(env.VITE_GOOGLE_SPREADSHEET_TITLE) || 'HOA_KHANG_THANH',
    clientEmail: str(env.GOOGLE_CLIENT_EMAIL) || DEFAULT_CLIENT_EMAIL,
    // Biến môi trường thường lưu xuống dòng dạng "\n"; bỏ cả dấu ngoặc kép bao ngoài nếu có
    privateKey: str(env.GOOGLE_PRIVATE_KEY).replace(/^"|"$/g, '').replace(/\\n/g, '\n'),
  };
}

/** ID Google Sheet hợp lệ: chữ, số, '-' và '_' (thường dài 44 ký tự) */
export function isValidSpreadsheetId(id?: string | null): boolean {
  return /^[A-Za-z0-9_-]{20,100}$/.test((id || '').trim());
}

/**
 * Dùng ID Google Sheet do app gửi lên (header X-Spreadsheet-Id, đặt ở module Cài đặt).
 * Không có / không hợp lệ thì giữ ID mặc định trong biến môi trường.
 * Sheet phải được chia sẻ cho email tài khoản dịch vụ thì mới đọc/ghi được.
 */
/** Đọc JSON từ Request (Worker / Pages); hỗ trợ body nén gzip (header X-Body-Encoding: gzip) */
export async function readRequestJson(request: Request): Promise<unknown> {
  if ((request.headers.get('X-Body-Encoding') || '').toLowerCase() === 'gzip' && request.body) {
    const text = await new Response(request.body.pipeThrough(new DecompressionStream('gzip'))).text();
    return text ? JSON.parse(text) : {};
  }
  const text = await request.text();
  return text ? JSON.parse(text) : {};
}

export function applySpreadsheetOverride(cfg: SheetsConfig, id?: string | null): SheetsConfig {
  const clean = (id || '').trim();
  if (!isValidSpreadsheetId(clean) || clean === cfg.spreadsheetId) return cfg;
  return { ...cfg, spreadsheetId: clean, spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${clean}/edit` };
}

// ---------- Token Google (JWT RS256 ký bằng Web Crypto) ----------

const tokenCache = new Map<string, { token: string; expiresAt: number }>();

function base64UrlFromBytes(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
}

const base64UrlFromString = (s: string) => base64UrlFromBytes(new TextEncoder().encode(s));

function pemToDer(pem: string): ArrayBuffer {
  const b64 = pem.replace(/-----(BEGIN|END)[^-]+-----/g, '').replace(/\s+/g, '');
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

export async function getAccessToken(cfg: SheetsConfig): Promise<string> {
  if (!cfg.privateKey) throw new Error('Thiếu GOOGLE_PRIVATE_KEY trong biến môi trường.');
  const now = Math.floor(Date.now() / 1000);
  const cached = tokenCache.get(cfg.clientEmail);
  if (cached && now < cached.expiresAt - 60) return cached.token;

  const header = base64UrlFromString(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = base64UrlFromString(
    JSON.stringify({
      iss: cfg.clientEmail,
      scope: 'https://www.googleapis.com/auth/spreadsheets',
      aud: 'https://oauth2.googleapis.com/token',
      exp: now + 3600,
      iat: now,
    }),
  );
  const signInput = `${header}.${claims}`;

  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToDer(cfg.privateKey),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(signInput));
  const jwt = `${signInput}.${base64UrlFromBytes(new Uint8Array(sig))}`;

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: jwt }),
  });
  const data = (await res.json()) as { access_token?: string };
  if (!res.ok || !data.access_token) throw new Error(`Google OAuth2 Error: ${JSON.stringify(data)}`);

  tokenCache.set(cfg.clientEmail, { token: data.access_token, expiresAt: now + 3500 });
  return data.access_token;
}

// ---------- Xử lý 3 API ----------

const PULL_RANGES = [
  'DANH_SACH_HOA!A2:G',
  'NHA_PHAN_PHOI!A2:H',
  'NHA_CUNG_CAP!A2:K',
  'DON_HANG!A2:S',
  'NHAN_VIEN!A2:L',
  'THU_CHI!A2:I',
  'TON_KHO!A2:K',
  'CHI_TIET_DON_HANG!A2:N',
  'DON_NHAP_NCC!A2:L',
  'CONG_NO_NPP!A2:J',
  'CONG_NO_NCC!A2:J',
  'CONG_NO!A2:J',
  'TON_NGAY!A2:H',
  'PHAN_QUYEN!A2:D',
  'NUT_CHI_PHI!A2:G',
];

export interface ApiResult {
  status: number;
  body: unknown;
}

/**
 * GET  /api/google-sheets/status
 * POST /api/google-sheets/sync-all
 * GET  /api/google-sheets/pull-all
 */
// Cache metadata sheet danh sách bảng (5 phút) để tăng tốc độ ghi dữ liệu
let cachedSheetsMeta: {
  spreadsheetId: string;
  sheets: Array<{ properties: { sheetId: number; title: string; gridProperties: { rowCount: number; columnCount: number } } }>;
  timestamp: number;
} | null = null;

export async function handleSheetsApi(
  method: string,
  pathname: string,
  readJson: () => Promise<unknown>,
  cfg: SheetsConfig,
): Promise<ApiResult> {
  const path = pathname.replace(/\/+$/, '');
  const api = `https://sheets.googleapis.com/v4/spreadsheets/${cfg.spreadsheetId}`;

  try {
    if (method === 'GET' && path === '/api/google-sheets/status') {
      const token = await getAccessToken(cfg);
      const metaRes = await fetch(api, { headers: { Authorization: `Bearer ${token}` } });
      const meta = (await metaRes.json()) as {
        properties?: { title: string };
        sheets?: Array<{ properties: { sheetId: number; title: string; gridProperties?: { rowCount: number; columnCount: number } } }>;
      };
      if (!metaRes.ok) return { status: 500, body: { success: false, error: meta } };
      return {
        status: 200,
        body: {
          success: true,
          connected: true,
          spreadsheetId: cfg.spreadsheetId,
          title: meta.properties?.title || cfg.title,
          url: cfg.spreadsheetUrl,
          clientEmail: cfg.clientEmail,
          sheets: (meta.sheets || []).map((s) => ({
            id: s.properties.sheetId,
            title: s.properties.title,
            rowCount: s.properties.gridProperties?.rowCount || 0,
            columnCount: s.properties.gridProperties?.columnCount || 0,
          })),
        },
      };
    }

    // Lịch sử thao tác: chỉ đọc khi mở tab Lịch sử (không nằm trong pull-all cho nhẹ)
    // Sheet chỉ thêm dòng ở cuối → lấy HISTORY_LIMIT dòng cuối là các thao tác mới nhất
    if (method === 'GET' && path === '/api/google-sheets/history') {
      const HISTORY_LIMIT = 1500;
      const token = await getAccessToken(cfg);
      const auth = { headers: { Authorization: `Bearer ${token}` } };
      const colRes = await fetch(`${api}/values/${encodeURIComponent("'LICH_SU_THAO_TAC'!A:A")}`, auth);
      const col = (await colRes.json()) as { values?: unknown[][]; error?: unknown };
      if (!colRes.ok) return { status: 200, body: { success: true, values: [], total: 0, missingSheet: true } };
      const n = (col.values || []).length; // gồm dòng tiêu đề
      if (n <= 1) return { status: 200, body: { success: true, values: [], total: 0 } };
      const start = Math.max(2, n - HISTORY_LIMIT + 1);
      const res = await fetch(`${api}/values/${encodeURIComponent(`'LICH_SU_THAO_TAC'!A${start}:L${n}`)}`, auth);
      const data = (await res.json()) as { values?: unknown[][] };
      if (!res.ok) return { status: 500, body: { success: false, error: data } };
      return { status: 200, body: { success: true, values: data.values || [], total: n - 1 } };
    }

    if (method === 'POST' && path === '/api/google-sheets/sync-all') {
      const token = await getAccessToken(cfg);
      const batchData = buildSheetTables(((await readJson()) || {}) as SheetSyncBody);

      if (batchData.length === 0) {
        return {
          status: 200,
          body: { success: true, totalUpdatedCells: 0, updatedSheetsCount: 0, timestamp: new Date().toISOString() },
        };
      }

      // Tận dụng cache metadata (hợp lệ 5 phút) để tăng tốc ghi, tránh gọi GET thừa
      const now = Date.now();
      let metaSheets = cachedSheetsMeta && cachedSheetsMeta.spreadsheetId === cfg.spreadsheetId && now - cachedSheetsMeta.timestamp < 300000
        ? cachedSheetsMeta.sheets
        : null;

      if (!metaSheets) {
        const metaRes = await fetch(`${api}?fields=sheets.properties`, { headers: { Authorization: `Bearer ${token}` } });
        const meta = (await metaRes.json()) as {
          sheets?: Array<{ properties: { sheetId: number; title: string; gridProperties: { rowCount: number; columnCount: number } } }>;
        };
        if (!metaRes.ok) return { status: 500, body: { success: false, error: meta } };
        metaSheets = meta.sheets || [];
        cachedSheetsMeta = { spreadsheetId: cfg.spreadsheetId, sheets: metaSheets, timestamp: now };
      }

      const requests: unknown[] = [];
      for (const table of batchData) {
        const title = table.range.split('!')[0];
        let sheet = metaSheets.find((s) => s.properties.title === title)?.properties;
        if (!sheet) {
          // Thử refresh metadata một lần nếu chưa thấy trong cache
          const refreshRes = await fetch(`${api}?fields=sheets.properties`, { headers: { Authorization: `Bearer ${token}` } });
          const refreshMeta = (await refreshRes.json()) as {
            sheets?: Array<{ properties: { sheetId: number; title: string; gridProperties: { rowCount: number; columnCount: number } } }>;
          };
          if (refreshMeta.sheets) {
            metaSheets = refreshMeta.sheets;
            cachedSheetsMeta = { spreadsheetId: cfg.spreadsheetId, sheets: metaSheets, timestamp: Date.now() };
            sheet = metaSheets.find((s) => s.properties.title === title)?.properties;
          }
        }

        if (!sheet) {
          // Tự tạo sheet mới nếu chưa có trên Spreadsheet
          const addRes = await fetch(`${api}:batchUpdate`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({
              requests: [
                {
                  addSheet: {
                    properties: {
                      title,
                      gridProperties: { rowCount: 100, columnCount: 12, frozenRowCount: 1 },
                    },
                  },
                },
              ],
            }),
          });
          const addData = (await addRes.json()) as { replies?: Array<{ addSheet?: { properties: any } }> };
          if (addData.replies?.[0]?.addSheet?.properties) {
            sheet = addData.replies[0].addSheet.properties;
            metaSheets.push({ properties: sheet as any });
            cachedSheetsMeta = { spreadsheetId: cfg.spreadsheetId, sheets: metaSheets, timestamp: Date.now() };
          } else {
            throw new Error(`Không tìm thấy và không thể tạo sheet ${title}`);
          }
        }
        if (!sheet) throw new Error(`Không tìm thấy sheet ${title}`);
        const requiredRows = table.values.length + 1;
        if (requiredRows > sheet.gridProperties.rowCount) {
          requests.push({
            appendDimension: { sheetId: sheet.sheetId, dimension: 'ROWS', length: requiredRows - sheet.gridProperties.rowCount },
          });
        }
        // Xóa các dòng cũ thừa ở cuối (khi dữ liệu mới ít dòng hơn), chỉ trong các cột của bảng.
        // Bỏ qua nếu bảng rỗng để tránh xóa trắng sheet khi app chưa có dữ liệu.
        const width = table.values.reduce((m, row) => Math.max(m, row.length), 0);
        const hasData = table.values.some((row) => row.some((v) => v !== '' && v !== null && v !== undefined));
        if (hasData && width > 0 && sheet.gridProperties.rowCount > requiredRows) {
          requests.push({
            updateCells: {
              range: { sheetId: sheet.sheetId, startRowIndex: requiredRows, startColumnIndex: 0, endColumnIndex: width },
              fields: 'userEnteredValue',
            },
          });
        }
        requests.push({
          updateCells: {
            range: { sheetId: sheet.sheetId, startRowIndex: 1 },
            rows: table.values.map((row) => ({
              values: row.map((value) => ({
                userEnteredValue: typeof value === 'number' ? { numberValue: value } : { stringValue: String(value ?? '') },
              })),
            })),
            fields: 'userEnteredValue',
          },
        });
      }

      const updateRes = await fetch(`${api}:batchUpdate`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ requests }),
      });
      const updateResult = await updateRes.json();
      if (!updateRes.ok) return { status: 500, body: { success: false, error: updateResult } };

      return {
        status: 200,
        body: {
          success: true,
          totalUpdatedCells: batchData.reduce((sum, t) => sum + t.values.reduce((n, row) => n + row.length, 0), 0),
          updatedSheetsCount: batchData.length,
          timestamp: new Date().toISOString(),
        },
      };
    }

    if (method === 'POST' && path === '/api/google-sheets/sync-rows') {
      return await handleSyncRows(((await readJson()) || {}) as SyncRowsBody, cfg, api);
    }

    if (method === 'GET' && path === '/api/google-sheets/pull-all') {
      const token = await getAccessToken(cfg);
      const metaRes = await fetch(`${api}?fields=sheets.properties.title`, { headers: { Authorization: `Bearer ${token}` } });
      const meta = (await metaRes.json()) as {
        sheets?: Array<{ properties: { title: string } }>;
      };
      const existingTitles = new Set((meta.sheets || []).map((s) => s.properties.title));
      const validRanges = PULL_RANGES.filter((r) => existingTitles.has(r.split('!')[0]));
      const rangeParam = validRanges.map((r) => `ranges=${encodeURIComponent(r)}`).join('&');
      const resData = await fetch(`${api}/values:batchGet?${rangeParam}`, { headers: { Authorization: `Bearer ${token}` } });
      const result = (await resData.json()) as { valueRanges?: Array<{ range: string; values?: unknown[][] }> };
      if (!resData.ok) return { status: 500, body: { success: false, error: result } };
      return { status: 200, body: { success: true, valueRanges: result.valueRanges || [] } };
    }

    return { status: 404, body: { success: false, error: 'API không tồn tại' } };
  } catch (error) {
    console.error('[GoogleSheets Error]:', error);
    return { status: 500, body: { success: false, error: error instanceof Error ? error.message : String(error) } };
  }
}


// ---------- Ghi theo dòng (chỉ gửi dòng mới / đổi / xoá) ----------

export interface SyncRowsTable {
  /** Tên sheet, vd 'DON_HANG' */
  sheet: string;
  /** Dòng cần thêm mới hoặc ghi đè; cột A là id */
  upserts: unknown[][];
  /** id các dòng cần xoá */
  deletes: string[];
}
export interface SyncRowsBody {
  tables?: SyncRowsTable[];
}

type SheetProps = { sheetId: number; title: string; gridProperties: { rowCount: number; columnCount: number } };

async function loadSheetsMeta(cfg: SheetsConfig, api: string, token: string, force = false): Promise<SheetProps[]> {
  const now = Date.now();
  if (!force && cachedSheetsMeta && cachedSheetsMeta.spreadsheetId === cfg.spreadsheetId && now - cachedSheetsMeta.timestamp < 300000) {
    return cachedSheetsMeta.sheets.map((s) => s.properties);
  }
  const res = await fetch(`${api}?fields=sheets.properties`, { headers: { Authorization: `Bearer ${token}` } });
  const meta = (await res.json()) as { sheets?: Array<{ properties: SheetProps }> };
  if (!res.ok) throw new Error(`Không đọc được danh sách sheet: ${JSON.stringify(meta).slice(0, 200)}`);
  cachedSheetsMeta = { spreadsheetId: cfg.spreadsheetId, sheets: meta.sheets || [], timestamp: now };
  return (meta.sheets || []).map((s) => s.properties);
}

const cellValue = (value: unknown) => ({
  userEnteredValue: typeof value === 'number' && Number.isFinite(value) ? { numberValue: value } : { stringValue: String(value ?? '') },
});

/**
 * Nhận các dòng thay đổi của từng sheet, tìm vị trí theo cột A (id) rồi trong MỘT lần ghi:
 * ghi đè dòng đã có, xoá dòng bị xoá (và dòng trùng id), thêm dòng mới vào cuối.
 * Mỗi lần chỉ tốn 1 lượt đọc cột A (+ danh sách sheet, có cache 5 phút) và 1 lượt ghi.
 */
async function handleSyncRows(body: SyncRowsBody, cfg: SheetsConfig, api: string): Promise<ApiResult> {
  const tables = (body.tables || []).filter((t) => t && t.sheet && ((t.upserts || []).length > 0 || (t.deletes || []).length > 0));
  if (tables.length === 0) return { status: 200, body: { success: true, updated: 0, appended: 0, deleted: 0, missing: [] } };

  const token = await getAccessToken(cfg);
  let metaSheets = await loadSheetsMeta(cfg, api, token);
  if (tables.some((t) => !metaSheets.find((m) => m.title === t.sheet))) metaSheets = await loadSheetsMeta(cfg, api, token, true);
  const missing = tables.filter((t) => !metaSheets.find((m) => m.title === t.sheet)).map((t) => t.sheet);
  const work = tables.filter((t) => !missing.includes(t.sheet));
  if (work.length === 0) return { status: 200, body: { success: true, updated: 0, appended: 0, deleted: 0, missing } };

  // 1 lượt đọc: cột A của các sheet cần ghi
  const q = work.map((t) => `ranges=${encodeURIComponent(`'${t.sheet}'!A:A`)}`).join('&');
  const colRes = await fetch(`${api}/values:batchGet?${q}&majorDimension=COLUMNS`, { headers: { Authorization: `Bearer ${token}` } });
  const colData = (await colRes.json()) as { valueRanges?: Array<{ values?: unknown[][] }> };
  if (!colRes.ok) return { status: 500, body: { success: false, error: colData } };

  const updateReqs: unknown[] = [];
  const deleteReqs: Array<{ sheetId: number; rowIndex: number }> = [];
  const appendReqs: unknown[] = [];
  let updated = 0;
  let appended = 0;
  let deleted = 0;

  work.forEach((t, i) => {
    const props = metaSheets.find((m) => m.title === t.sheet)!;
    const colA = (colData.valueRanges?.[i]?.values?.[0] || []) as unknown[];
    // id → các chỉ số dòng (0-based), bỏ dòng tiêu đề (dòng 1)
    const rowsById = new Map<string, number[]>();
    colA.forEach((v, idx) => {
      if (idx === 0) return;
      const id = String(v ?? '').trim();
      if (!id) return;
      const list = rowsById.get(id);
      if (list) list.push(idx);
      else rowsById.set(id, [idx]);
    });

    const toDelete = new Set<number>();
    const newRows: unknown[][] = [];
    for (const row of t.upserts || []) {
      const id = String(row[0] ?? '').trim();
      if (!id) continue;
      const found = rowsById.get(id);
      if (found && found.length > 0) {
        updateReqs.push({
          updateCells: {
            start: { sheetId: props.sheetId, rowIndex: found[0], columnIndex: 0 },
            rows: [{ values: row.map(cellValue) }],
            fields: 'userEnteredValue',
          },
        });
        updated++;
        found.slice(1).forEach((r) => toDelete.add(r)); // dòng trùng id → xoá bớt
      } else {
        newRows.push(row);
      }
    }
    for (const rawId of t.deletes || []) {
      const id = String(rawId ?? '').trim();
      (rowsById.get(id) || []).forEach((r) => toDelete.add(r));
    }
    toDelete.forEach((r) => deleteReqs.push({ sheetId: props.sheetId, rowIndex: r }));
    deleted += toDelete.size;
    if (newRows.length > 0) {
      appendReqs.push({
        appendCells: { sheetId: props.sheetId, rows: newRows.map((r) => ({ values: r.map(cellValue) })), fields: 'userEnteredValue' },
      });
      appended += newRows.length;
    }
  });

  // Thứ tự: ghi đè (vị trí còn đúng) → xoá từ dưới lên → thêm vào cuối
  deleteReqs.sort((a, b) => (a.sheetId === b.sheetId ? b.rowIndex - a.rowIndex : a.sheetId - b.sheetId));
  const requests = [
    ...updateReqs,
    ...deleteReqs.map((d) => ({
      deleteDimension: { range: { sheetId: d.sheetId, dimension: 'ROWS', startIndex: d.rowIndex, endIndex: d.rowIndex + 1 } },
    })),
    ...appendReqs,
  ];
  if (requests.length > 0) {
    const res = await fetch(`${api}:batchUpdate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ requests }),
    });
    const out = await res.json();
    if (!res.ok) return { status: 500, body: { success: false, error: out } };
    // Số dòng của sheet đã đổi → làm mới cache danh sách sheet ở lần sau
    if (deleteReqs.length > 0 || appendReqs.length > 0) cachedSheetsMeta = null;
  }
  return { status: 200, body: { success: true, updated, appended, deleted, missing, timestamp: new Date().toISOString() } };
}
