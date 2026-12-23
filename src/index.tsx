import {
  ButtonItem,
  DialogButton,
  Menu,
  MenuItem,
  Focusable,
  NavEntryPositionPreferences, // NAV
  PanelSection,
  PanelSectionRow,
  TextField,
  showContextMenu,
  staticClasses,
} from "@decky/ui";
import { callable, definePlugin } from "@decky/api";
import { memo, useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

// ---------- типы ответов бэкенда

type R<T> = {
  ok: boolean;
  data?: T;
  error?: string;
  params?: Record<string, unknown>;
  detail?: string;
};

type Status = {
  attached: boolean;
  pid: number | null;
  name: string;
  appid: string | null;
  slot: number;
  slots: number[];
  types: string[];
  counts: Record<string, number>;
  total: number;
  truncated: string[];
  frozen: number;
  busy: boolean;
  can_undo: boolean;
  max_slots: number;
  mem_mb: number;
  mem_limit_mb: number;
  version?: string;
};
type Proc = { pid: number; name: string; appid: string | null; mb: number };
type Procs = { games: Proc[]; others: Proc[] };
type Row = { idx: number; type: string; addr: string; value: string | null; frozen: boolean };
type ScanInfo = { mb?: number; sec: number; truncated?: string[] };

const api = {
  status: callable<[], R<Status>>("status"),
  games: callable<[], R<Procs>>("games"),
  attach: callable<[number], R<null>>("attach"),
  firstScan: callable<[string], R<ScanInfo>>("first_scan"),
  nextScan: callable<[string, string], R<ScanInfo>>("next_scan"),
  undo: callable<[], R<null>>("undo"),
  reset: callable<[], R<null>>("reset"),
  setTypes: callable<[string[]], R<null>>("set_types"),
  setSlot: callable<[number], R<null>>("set_slot"),
  addSlot: callable<[], R<null>>("add_slot"),
  cover: callable<[string], R<string | null>>("cover"),
  cancel: callable<[], R<null>>("cancel"),
  results: callable<[number], R<Row[]>>("results"),
  write: callable<[string[][], string], R<number>>("write"),
  freeze: callable<[string[][], string], R<number>>("freeze"),
  unfreeze: callable<[string[][]], R<null>>("unfreeze"),
};

// ---------- язык: русский или английский (остальным показываем английский)

type Lang = "ru" | "en";

const STR: Record<Lang, Record<string, string>> = {
  ru: {
    game: "Игра",
    process: "Процесс",
    processN: "процесс {pid}",
    search: "Поиск",
    value: "Значение",
    valueHint: "Числа и дроби, можно с минусом",
    newSearch: "Новый поиск",
    filter: "Отсев",
    changed: "Изменилось",
    unchanged: "Не менялось",
    inc: "Больше",
    dec: "Меньше",
    undo: "Откат",
    reset: "Сброс",
    cancelScan: "Идёт поиск. Отменить",
    results: "Результаты",
    resultsN: "Результаты: {n}",
    emptyHint: "Введи значение, и нажми «Новый поиск»",
    tooMany: "Совпадений слишком много. Используйте «Отсев». Список появится, когда останется не больше {max}",
    memWarn: "Память поисков почти заполнена ({mb} из {max} МБ). Сбрось ненужные разделы",
    unreadable: "не читается",
    writeAll: "Изменить все",
    pad: "Кейпад",
    padClose: "Скрыть кейпад",
    showAllProcs: "Показать весь список",
    hideProcs: "Скрыть список",
    waiting: "Ожидание игры",
    retryHint: "Нажмите, чтобы повторить поиск",
    pickHint: "Нажми на карточку, чтобы выбрать. Если ничего не выбрано, действия идут на все результаты",
    writeSel: "Изменить ({n})",
    freezeSel: "Заморозить ({n})",
    unfreezeSel: "Разморозить ({n})",
    freezeAll: "Заморозить все",
    unfreezeAll: "Разморозить все ({n})",
    "msg.scan": "Просмотрено {mb} МБ за {sec} с.",
    "msg.done": "Готово за {sec} с.",
    "msg.truncated": "Слишком много совпадений у типов: {types}. Отключи их и повтори поиск.",
    "msg.written": "Записано в {n} адресов",
    "msg.frozen": "Заморожено адресов: {n}",
    "msg.unfrozen": "Всё разморожено",
    "err.busy": "Предыдущая операция ещё выполняется",
    "err.no_process": "Процесс уже не существует",
    "err.not_attached": "Игра не подключена",
    "err.process_gone": "Процесс игры завершился",
    "err.bad_value": "Значение не подходит ни к одному из выбранных типов",
    "err.no_scan": "Сначала выполни «Новый поиск»",
    "err.bad_mode": "Неизвестный режим отсева",
    "err.nothing_to_undo": "Нечего отменять",
    "err.unknown_type": "Неизвестный тип значения",
    "err.no_types": "Нужен хотя бы один тип",
    "err.bad_slot": "Нет такого поиска",
    "err.max_slots": "Достигнут максимум разделов",
    "err.memory_full": "Память поисков заполнена. Сбрось ненужные разделы",
    "err.no_result": "Нет результата с таким номером",
    "err.too_many": "Результатов {total}, лимит {limit}. Сначала сделай отсев",
    "err.unreadable": "Адрес не читается",
    "err.cancelled": "Отменено",
    "err.internal": "Непредвиденная ошибка",
  },
  en: {
    game: "Game",
    process: "Process",
    processN: "process {pid}",
    search: "Search",
    value: "Value",
    valueHint: "Numbers and decimals, minus allowed",
    newSearch: "New search",
    filter: "Filter",
    changed: "Changed",
    unchanged: "Unchanged",
    inc: "Increased",
    dec: "Decreased",
    undo: "Undo",
    reset: "Reset",
    cancelScan: "Searching. Cancel",
    results: "Results",
    resultsN: "Results: {n}",
    emptyHint: "Enter a value and press “New search”",
    tooMany: "Too many matches. Change the value in the game and press “Filter”. The list appears when {max} or fewer remain.",
    memWarn: "Search memory is almost full ({mb} of {max} MB). Reset unused searches",
    unreadable: "unreadable",
    writeAll: "Write to all",
    pad: "Keypad",
    padClose: "Hide keypad",
    showAllProcs: "Show all processes",
    hideProcs: "Hide full list",
    waiting: "Waiting for a game",
    retryHint: "Tap to search again",
    pickHint: "Tap a card to select it. With nothing selected, actions apply to all results",
    writeSel: "Write ({n})",
    freezeSel: "Freeze ({n})",
    unfreezeSel: "Unfreeze ({n})",
    freezeAll: "Freeze all",
    unfreezeAll: "Unfreeze all ({n})",
    "msg.scan": "Scanned {mb} MB in {sec} s.",
    "msg.done": "Done in {sec} s.",
    "msg.truncated": "Too many matches for types: {types}. Turn them off and search again.",
    "msg.written": "Written to {n} addresses",
    "msg.frozen": "Frozen addresses: {n}",
    "msg.unfrozen": "All unfrozen",
    "err.busy": "The previous operation is still running",
    "err.no_process": "The process no longer exists",
    "err.not_attached": "No game connected",
    "err.process_gone": "The game process has exited",
    "err.bad_value": "The value does not fit any of the selected types",
    "err.no_scan": "Run “New search” first",
    "err.bad_mode": "Unknown filter mode",
    "err.nothing_to_undo": "Nothing to undo",
    "err.unknown_type": "Unknown value type",
    "err.no_types": "At least one type is required",
    "err.bad_slot": "No such search",
    "err.max_slots": "Maximum number of searches reached",
    "err.memory_full": "Search memory is full. Reset unused searches",
    "err.no_result": "No result with that number",
    "err.too_many": "{total} results, the limit is {limit}. Filter them first",
    "err.unreadable": "Address is not readable",
    "err.cancelled": "Cancelled",
    "err.internal": "Unexpected error",
  },
};

// Язык Steam, а если узнать не удалось, язык браузера клиента.
function detectLang(): Lang {
  const w = window as any;
  const cands: string[] = [];
  try {
    const a = w.LocalizationManager?.m_rgLocalesToUse;
    if (Array.isArray(a)) cands.push(...a.map(String));
  } catch {
    /* дальше */
  }
  try {
    if (navigator.language) cands.push(navigator.language);
  } catch {
    /* дальше */
  }
  const first = (cands.find((c) => c) ?? "en").toLowerCase();
  return first.startsWith("ru") || first === "russian" ? "ru" : "en";
}

function fmt(s: string, p?: Record<string, unknown>): string {
  return p ? s.replace(/\{(\w+)\}/g, (_, k) => String(p[k] ?? "")) : s;
}

// ---------- мелочи

const MAX_ROWS = 30;
const ALL_TYPES = ["int8", "int16", "int32", "int64", "float32", "float64"];
const SHORT: Record<string, string> = {
  int8: "i8", int16: "i16", int32: "i32", int64: "i64", float32: "f32", float64: "f64",
};
const rowStyle = { display: "flex", gap: 8, width: "100%", padding: "3px 0", boxSizing: "border-box" } as const;
const btnStyle = { flex: 1, minWidth: 0, padding: "8px 4px", fontSize: 13 } as const;

// Цвета. Для плоской карточки вместо градиента: "rgba(46,196,182,0.16)".
const ICON_SIZE = 52; // высота маленького значка игры (запасной вариант)
const COVER_H = 64; // высота обложки на карточке игры
const ACCENT = "#2ec4b6";
const CARD_BG = "linear-gradient(135deg, rgba(46,196,182,0.22), rgba(26,159,255,0.18))";
const pillStyle = {
  padding: "2px 9px",
  borderRadius: 10,
  fontSize: 12,
  background: "rgba(46,196,182,0.18)",
} as const;
const resultStyle = {
  width: "100%",
  height: "auto",
  minWidth: 0,
  padding: "8px 12px",
  textAlign: "left",
  margin: "3px 0",
} as const;
// Свои стили кнопок: лёгкий фон, цветные буквы у включённого, рамка при фокусе стиком.
// !important нужен, потому что Steam сам перекрашивает кнопки при фокусе.
const PULSE = true; // false: свечение при фокусе и пульсация рун выключены

const LETHE_CSS = `
#lethe-root .lethe-btn { position: relative !important; min-height: 0 !important; transition: none !important; background: rgba(255,255,255,0.07) !important; border-radius: 8px !important; color: ${ACCENT} !important; }
#lethe-root .lethe-btn.gpfocus, #lethe-root .lethe-btn:focus, #lethe-root .lethe-btn:focus-visible { outline: none !important; opacity: 1 !important; background: rgba(255,255,255,0.13) !important; color: #9ff5ea !important; box-shadow: inset 0 0 0 2px rgba(255,255,255,0.85) !important; }
#lethe-root .lethe-on { font-weight: 600; }
#lethe-root svg.lethe-ico, #lethe-root svg.lethe-ico * { stroke: currentColor !important; fill: none !important; }
#lethe-root button svg.lethe-ico:not(.lethe-rune) { color: inherit !important; }
#lethe-root svg.lethe-snow, #lethe-root svg.lethe-snow * { fill: none !important; stroke: ${ACCENT} !important; }
#lethe-root .lethe-rune { width: 18px; height: 18px; display: block; }
#lethe-root .lethe-sel { box-shadow: inset 0 0 0 2px ${ACCENT} !important; }
#lethe-root .lethe-sel.gpfocus, #lethe-root .lethe-sel:focus { box-shadow: inset 0 0 0 2px ${ACCENT}, inset 0 0 0 4px rgba(255,255,255,0.85) !important; }
#lethe-root .lethe-sel::after { content: ""; position: absolute; inset: 0; border-radius: 8px; box-shadow: inset 0 0 0 2px ${ACCENT}; pointer-events: none; }
#lethe-root .lethe-game { position: relative !important; display: flex !important; align-items: center; gap: 14px; width: 100%; min-height: 0 !important; height: auto !important; padding: 12px 14px !important; text-align: left !important; border-radius: 12px !important; border-left: 3px solid ${ACCENT} !important; background: ${CARD_BG} !important; color: #e7ecf1 !important; box-sizing: border-box; transition: none !important; }
#lethe-root .lethe-game.gpfocus, #lethe-root .lethe-game:focus { outline: none !important; box-shadow: inset 0 0 0 2px rgba(255,255,255,0.85) !important; }
${PULSE ? `@keyframes lethe-pulse { 0%, 100% { color: ${ACCENT}; filter: drop-shadow(0 0 0 rgba(46,196,182,0)); } 50% { color: #8af0ff; filter: drop-shadow(0 0 5px rgba(26,159,255,0.95)) drop-shadow(0 0 2px rgba(138,240,255,0.8)); } }
@keyframes lethe-glow { 0%, 100% { filter: drop-shadow(0 0 0 rgba(46,196,182,0)); } 50% { filter: drop-shadow(0 0 5px rgba(46,196,182,0.95)) drop-shadow(0 0 2px rgba(138,240,255,0.8)); } }
#lethe-root .lethe-on .lethe-rune { animation: lethe-pulse 2.8s ease-in-out infinite; }
#lethe-root .lethe-btn.gpfocus .lethe-rune, #lethe-root .lethe-btn:focus .lethe-rune, #lethe-root .lethe-btn:hover .lethe-rune { animation: lethe-pulse 1.1s ease-in-out infinite; }
#lethe-root .lethe-btn.gpfocus .lethe-label, #lethe-root .lethe-btn:focus .lethe-label, #lethe-root .lethe-btn:hover .lethe-label, #lethe-root .lethe-game.gpfocus .lethe-label, #lethe-root .lethe-game:focus .lethe-label, #lethe-root .lethe-btn.gpfocus svg:not(.lethe-rune), #lethe-root .lethe-btn:focus svg:not(.lethe-rune), #lethe-root .lethe-btn:hover svg:not(.lethe-rune), #lethe-root .lethe-game.gpfocus svg { animation: lethe-glow 1.1s ease-in-out infinite; }` : ""}
#lethe-root .lethe-row { display: flex !important; gap: 6px !important; width: 100% !important; padding: 3px 0 !important; box-sizing: border-box !important; }
#lethe-root .lethe-chip { height: 30px !important; padding: 0 !important; display: flex !important; align-items: center; justify-content: center; box-sizing: border-box !important; }
#lethe-root .lethe-slot { flex: 0 0 calc((100% - 30px) / 6) !important; width: calc((100% - 30px) / 6) !important; min-width: 0 !important; max-width: none !important; margin: 0 !important; height: 30px !important; padding: 0 !important; display: flex !important; align-items: center; justify-content: center; box-sizing: border-box !important; }
#lethe-root .lethe-slot svg { display: block; }
`;

const SnowIcon = () => (
  <svg className="lethe-snow" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke={ACCENT} strokeWidth="2" strokeLinecap="round">
    <path d="M12 2v20M4.2 7l15.6 10M4.2 17L19.8 7M9.5 4.5L12 7l2.5-2.5M9.5 19.5L12 17l2.5 2.5" />
  </svg>
);

// Выбор «Показать весь список» должен переживать закрытие панели, поэтому хранится вне компонента.
let SHOW_ALL = false;

const dividerStyle = {
  height: 1,
  width: "100%",
  margin: "8px 0 4px",
  background: "linear-gradient(90deg, transparent, rgba(46,196,182,0.7), transparent)",
} as const;
// Обложки уже найденных игр, чтобы не просить бэкенд повторно
const COVERS: Record<string, string | null> = {};
const rowKey = (r: { type: string; addr: string }) => `${r.type}|${r.addr}`;

const validNum = (v: string) => /\d/.test(v);

const steamApps = () => (window as any).appStore;

// У ярлыков вне Steam SteamGameId 64-битный, а Steam знает их по старшим 32 битам.
// Уменьшаем обложку ступенями вдвое: за один шаг браузер даёт зубцы на мелких деталях.
function smoothScale(src: string, targetH: number): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        let w = img.naturalWidth;
        let h = img.naturalHeight;
        if (!w || !h || h <= targetH) {
          resolve(src);
          return;
        }
        let cur: CanvasImageSource = img;
        while (h > targetH) {
          const nh = Math.max(targetH, Math.round(h / 2));
          const nw = Math.max(1, Math.round((w * nh) / h));
          const c = document.createElement("canvas");
          c.width = nw;
          c.height = nh;
          const ctx = c.getContext("2d");
          if (!ctx) {
            resolve(src);
            return;
          }
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = "high";
          ctx.drawImage(cur, 0, 0, nw, nh);
          cur = c;
          w = nw;
          h = nh;
        }
        resolve((cur as HTMLCanvasElement).toDataURL("image/png"));
      } catch {
        resolve(src);
      }
    };
    img.onerror = () => resolve(src);
    img.src = src;
  });
}

function appid32(appid: string): number {
  const b = BigInt(appid);
  return b > 0xffffffffn ? Number(b >> 32n) : Number(b);
}

function gameTitle(p: { appid: string | null; name: string }): string {
  if (p.appid) {
    try {
      const ov = steamApps()?.GetAppOverviewByAppID?.(appid32(p.appid));
      if (ov?.display_name) return ov.display_name as string;
    } catch {
      /* берём имя процесса */
    }
  }
  return p.name;
}

function iconUrl(appid: string | null): string | null {
  if (!appid) return null;
  try {
    const ov = steamApps()?.GetAppOverviewByAppID?.(appid32(appid));
    const local = ov && steamApps()?.GetIconURLForApp?.(ov);
    if (local) return local as string;
  } catch {
    /* пробуем сетевой значок */
  }
  if (BigInt(appid) <= 0xffffffffn) {
    return `https://cdn.cloudflare.steamstatic.com/steam/apps/${appid}/capsule_sm_120.jpg`;
  }
  return null;
}

// Руны Старшего футарка ᚠ ᚢ ᚦ ᚨ ᚱ ᚲ нарисованы значками: так они выглядят одинаково на любом шрифте.
const RUNE_PATHS = [
  "M8 4v16M8 9l8-4M8 14l8-4",
  "M8 20V4l8 6v10",
  "M8 4v16M8 8l7 4-7 4",
  "M8 4v16M8 6l8 4M8 11l8 4",
  "M8 4v16M8 4l8 4-8 5 8 7",
  "M16 5l-8 7 8 7",
];
const RuneIcon = ({ n }: { n: number }) => (
  <svg className="lethe-ico lethe-rune" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d={RUNE_PATHS[n]} />
  </svg>
);

// Подпись кнопки: на неё вешается свечение при фокусе.
const L = ({ children }: { children?: ReactNode }) => <span className="lethe-label">{children}</span>;

const PlusIcon = () => (
  <svg className="lethe-ico" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
    <path d="M12 5v14M5 12h14" />
  </svg>
);

const ChevronIcon = () => (
  <svg className="lethe-ico" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ opacity: 0.6, flex: "0 0 auto" }}>
    <path d="M7 10l5 5 5-5" />
  </svg>
);

// Крест Мары: четыре малых креста, связанные диагоналями (знак Мораны).
const MoranaIcon = () => (
  <svg viewBox="5.4 5.4 13.2 13.2" width="1em" height="1em" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
    <path d="M7.22 7.22L16.78 16.78M16.78 7.22L7.22 16.78M7.22 10.32L10.32 7.22M13.68 7.22L16.78 10.32M7.22 13.68L10.32 16.78M13.68 16.78L16.78 13.68" />
  </svg>
);

// Поле только для чисел. Вынесено в memo-компонент: пока значение не поменялось,
// перерисовка родителя его не трогает, и цифры с экранной клавиатуры не теряются.
type NumFieldProps = {
  label: string;
  description: string;
  value: string;
  onChange: (v: string) => void;
  onType: () => void;
};
const NumField = memo(function NumField(p: NumFieldProps) {
  return (
    <TextField
      label={p.label}
      description={p.description}
      value={p.value}
      onChange={(e: { target: { value: string } }) => {
        p.onType();
        const v = e.target.value.replace(/,/g, ".");
        if (/^-?\d*\.?\d*$/.test(v)) p.onChange(v);
      }}
    />
  );
});

// Цифровая панель на кнопках: работает от касания и от кнопок Deck, экранная клавиатура Steam не нужна (да и от неё одни проблемы).
const PAD_KEYS = [
  ["1", "2", "3"],
  ["4", "5", "6"],
  ["7", "8", "9"],
  ["-", "0", "."],
];
const padStyle = { flex: 1, minWidth: 0, padding: "10px 4px", fontSize: 16 } as const;

function applyKey(cur: string, k: string): string {
  if (k === "back") return cur.slice(0, -1);
  if (k === "clear") return "";
  if (k === "-") return cur.startsWith("-") ? cur.slice(1) : "-" + cur;
  if (k === ".") {
    if (cur.includes(".")) return cur;
    return cur === "" || cur === "-" ? cur + "0." : cur + ".";
  }
  return cur.length < 24 ? cur + k : cur;
}

const BackIcon = () => (
  <svg className="lethe-ico" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M9 5h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-6-7z" />
    <path d="M12 9.5l5 5M17 9.5l-5 5" />
  </svg>
);

const ClearIcon = () => (
  <svg className="lethe-ico" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M4 7h16M9 7V4h6v3M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M10 11v6M14 11v6" />
  </svg>
);

// Ширина двух нижних клавиш: 36% ряда каждая (меньше число = уже клавиши)
const PAD_WIDE = "0 0 36%";

function NumPad(p: { onKey: (k: string) => void }) {
  const key = (k: string) => (
    <DialogButton key={k} className="lethe-btn" style={padStyle} onClick={() => p.onKey(k)}>
      <L>{k}</L>
    </DialogButton>
  );
  return (
    <>
      {PAD_KEYS.map((row, i) => (
        <PanelSectionRow key={i}>
          <Focusable
            style={rowStyle}
            flow-children="horizontal"
            navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X} // NAV
          >
            {row.map((k) => key(k))}
          </Focusable>
        </PanelSectionRow>
      ))}
      <PanelSectionRow>
        <Focusable
          style={{ ...rowStyle, justifyContent: "center" }}
          flow-children="horizontal"
          navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X} // NAV
        >
          <DialogButton className="lethe-btn" style={{ ...padStyle, flex: PAD_WIDE }} onClick={() => p.onKey("back")}>
            <BackIcon />
          </DialogButton>
          <DialogButton className="lethe-btn" style={{ ...padStyle, flex: PAD_WIDE }} onClick={() => p.onKey("clear")}>
            <ClearIcon />
          </DialogButton>
        </Focusable>
      </PanelSectionRow>
      <PanelSectionRow>
        <div style={dividerStyle} />
      </PanelSectionRow>
    </>
  );
}

// ---------- интерфейс

function Content() {
  const [lang] = useState<Lang>(detectLang);
  const t = (k: string, p?: Record<string, unknown>) => fmt(STR[lang][k] ?? STR.en[k] ?? k, p);
  const errText = (r: R<unknown>) =>
    r.error === "internal"
      ? `${t("err.internal")}: ${r.detail ?? ""}`
      : t(`err.${r.error ?? "internal"}`, r.params);

  const [st, setSt] = useState<Status | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [procs, setProcs] = useState<Procs>({ games: [], others: [] });
  const [value, setValue] = useState("");
  const [newValue, setNewValue] = useState("");
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [mine, setMine] = useState(false);
  const [pad, setPad] = useState<"value" | "new" | null>(null);
  const [sel, setSel] = useState<string[]>([]);
  const [showAll, setShowAllState] = useState(SHOW_ALL);
  const setShowAll = (v: boolean) => {
    SHOW_ALL = v;
    setShowAllState(v);
  };
  const alive = useRef(true);
  const tick = useRef(0);
  const typingUntil = useRef(0);
  const last = useRef({ st: "", rows: "", procs: "" });
  const onType = useCallback(() => {
    typingUntil.current = Date.now() + 2500;
  }, []);

  // обновляем состояние только если данные реально изменились
  function putSt(v: Status) {
    const j = JSON.stringify(v);
    if (j !== last.current.st) {
      last.current.st = j;
      setSt(v);
    }
  }
  function putRows(v: Row[]) {
    const j = JSON.stringify(v);
    if (j !== last.current.rows) {
      last.current.rows = j;
      setRows(v);
    }
  }
  function putProcs(v: Procs) {
    const j = JSON.stringify(v);
    if (j !== last.current.procs) {
      last.current.procs = j;
      setProcs(v);
    }
  }

  async function loadProcs() {
    const g = await api.games();
    if (!alive.current || !g.ok || !g.data) return null;
    putProcs(g.data);
    return g.data;
  }

  async function refresh() {
    const r = await api.status();
    if (!alive.current || !r.ok || !r.data) return;
    putSt(r.data);
    tick.current += 1;
    if (r.data.attached && tick.current % 5 === 0) loadProcs(); // список процессов обновляем изредка
    if (!r.data.attached) {
      putRows([]);
      // игра ещё не найдена или закрылась: ищем и подключаемся сами
      const g = await loadProcs();
      if (g && g.games.length > 0) {
        await api.attach(g.games[0].pid);
        const r2 = await api.status();
        if (alive.current && r2.ok && r2.data) putSt(r2.data);
      }
      return;
    }
    if (r.data.total > 0 && r.data.total <= MAX_ROWS) {
      const rr = await api.results(MAX_ROWS);
      if (alive.current && rr.ok && rr.data) putRows(rr.data);
    } else {
      putRows([]);
    }
  }

  useEffect(() => {
    alive.current = true;
    refresh();
    loadProcs();
    // пока человек вводит число, фоновое обновление молчит (чтобы точно не мерцало)
    const timer = setInterval(() => {
      if (Date.now() > typingUntil.current) refresh();
    }, 1500);
    return () => {
      alive.current = false;
      clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // keepSel: действия над выбранными карточками выбор не сбрасывают, всё остальное сбрасывает
  const curAppid = st?.appid ?? null;
  const [cover, setCover] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    if (!curAppid) setCover(null);
    else if (curAppid in COVERS) setCover(COVERS[curAppid]);
    else {
      api.cover(curAppid).then(async (r) => {
        const raw = r.ok && r.data ? r.data : null;
        const v = raw ? await smoothScale(raw, COVER_H * 2) : null;
        COVERS[curAppid] = v;
        if (!cancelled) setCover(v);
      });
    }
    return () => {
      cancelled = true;
    };
  }, [curAppid]);

  async function act<T>(p: Promise<R<T>>, okMsg?: (d: T) => string, keepSel = false) {
    setErr("");
    setMsg("");
    if (!keepSel) setSel([]);
    setMine(true);
    try {
      const r = await p;
      if (!r.ok) setErr(errText(r));
      else if (okMsg && r.data !== undefined) setMsg(okMsg(r.data as T));
    } finally {
      setMine(false);
      await refresh();
    }
  }

  const scanMsg = (d: ScanInfo) =>
    (d.mb
      ? t("msg.scan", { mb: d.mb, sec: d.sec.toFixed(1) })
      : t("msg.done", { sec: d.sec.toFixed(1) })) +
    (d.truncated && d.truncated.length
      ? " " + t("msg.truncated", { types: d.truncated.map((x) => SHORT[x]).join(", ") })
      : "");

  // ---------- игра не найдена
  if (!st || !st.attached) {
    return (
      <div id="lethe-root">
        <style>{LETHE_CSS}</style>
        <PanelSection>
          <PanelSectionRow>
            <DialogButton className="lethe-game" onClick={() => refresh()}>
              <div className="lethe-label" style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontWeight: 600, fontSize: 16 }}>{t("waiting")}</div>
                <div style={{ fontSize: 12, opacity: 0.65 }}>{t("retryHint")}</div>
              </div>
            </DialogButton>
          </PanelSectionRow>
        </PanelSection>
      </div>
    );
  }

  const busy = mine || st.busy;
  const noResults = st.total === 0;
  const hasValue = validNum(value);
  const list = [...procs.games, ...(showAll ? procs.others : [])];
  if (!list.some((p) => p.pid === st.pid)) {
    list.unshift({ pid: st.pid ?? 0, name: st.name, appid: st.appid, mb: 0 });
  }
  const icon = iconUrl(st.appid);

  // Меню выбора процесса: нажатие на карточку игры. Последний пункт раскрывает или сворачивает полный список.
  const openProcessMenu = (e: { currentTarget: unknown }) => {
    showContextMenu(
      <Menu label={t("process")}>
        {list.map((p) => (
          <MenuItem key={p.pid} onSelected={() => act(api.attach(p.pid))}>
            {`${p.pid === st.pid ? "\u25CF " : ""}${gameTitle(p)}${p.mb ? ` (${p.mb} MB)` : ""}`}
          </MenuItem>
        ))}
        <MenuItem onSelected={() => setShowAll(!showAll)}>{showAll ? t("hideProcs") : t("showAllProcs")}</MenuItem>
      </Menu>,
      e.currentTarget as EventTarget,
    );
  };

  // выбранные карточки; если ничего не выбрано, действия идут на все результаты
  const selected = rows.filter((r) => sel.includes(rowKey(r)));
  const targets = selected.map((r) => [r.type, r.addr]);
  const nSel = selected.length;
  const frozenInScope = nSel === 0 ? st.frozen : selected.filter((r) => r.frozen).length;

  return (
    <div id="lethe-root">
      <style>{LETHE_CSS}</style>
      <PanelSection>
        <PanelSectionRow>
          <DialogButton className="lethe-game" disabled={busy} onClick={openProcessMenu}>
            {cover ? (
              <img
                src={cover}
                style={{ height: COVER_H, borderRadius: 6, flex: "0 0 auto" }}
                onError={(e: { currentTarget: unknown }) => {
                  (e.currentTarget as HTMLImageElement).style.display = "none";
                }}
              />
            ) : (
              icon && (
                <img
                  src={icon}
                  style={{ height: ICON_SIZE, borderRadius: 8, flex: "0 0 auto" }}
                  onError={(e: { currentTarget: unknown }) => {
                    (e.currentTarget as HTMLImageElement).style.display = "none";
                  }}
                />
              )
            )}
            <div className="lethe-label" style={{ minWidth: 0, flex: 1 }}>
              <div style={{ fontWeight: 600, fontSize: 16 }}>{gameTitle({ appid: st.appid, name: st.name })}</div>
              <div style={{ fontSize: 12, opacity: 0.65 }}>{t("processN", { pid: st.pid })}</div>
            </div>
            <ChevronIcon />
          </DialogButton>
        </PanelSectionRow>
        <PanelSectionRow>
          <div style={dividerStyle} />
        </PanelSectionRow>
        <PanelSectionRow>
          <Focusable className="lethe-row" flow-children="horizontal">
            {st.slots.map((count, i) => (
              <DialogButton
                key={i}
                className={`lethe-btn lethe-slot${st.slot === i ? " lethe-on" : ""}`}
                style={{ opacity: st.slot === i || count > 0 ? 1 : 0.45 }}
                disabled={busy}
                onClick={() => act(api.setSlot(i))}
              >
                <RuneIcon n={i} />
              </DialogButton>
            ))}
            {st.slots.length < st.max_slots && (
              <DialogButton className="lethe-btn lethe-slot" disabled={busy} onClick={() => act(api.addSlot())}>
                <PlusIcon />
              </DialogButton>
            )}
          </Focusable>
        </PanelSectionRow>
        <PanelSectionRow>
          <Focusable style={{ ...rowStyle, gap: 6 }} flow-children="horizontal">
            {ALL_TYPES.map((ty) => {
              const on = st.types.includes(ty);
              return (
                <DialogButton
                  key={ty}
                  className={`lethe-btn lethe-chip${on ? " lethe-on" : ""}`}
                  style={{ ...btnStyle, fontSize: 12, opacity: on ? 1 : 0.5 }}
                  disabled={busy}
                  onClick={() => {
                    const next = on ? st.types.filter((x) => x !== ty) : [...st.types, ty];
                    if (next.length > 0) act(api.setTypes(next));
                  }}
                >
                  <L>{SHORT[ty]}</L>
                </DialogButton>
              );
            })}
          </Focusable>
        </PanelSectionRow>
        <PanelSectionRow>
          <NumField
            label={t("value")}
            description={t("valueHint")}
            value={value}
            onChange={setValue}
            onType={onType}
          />
        </PanelSectionRow>
        <PanelSectionRow>
          <Focusable style={rowStyle} flow-children="horizontal">
            <DialogButton className="lethe-btn" style={btnStyle} onClick={() => setPad(pad === "value" ? null : "value")}>
              <L>{pad === "value" ? t("padClose") : t("pad")}</L>
            </DialogButton>
          </Focusable>
        </PanelSectionRow>
        {pad === "value" && (
          <NumPad onKey={(k) => setValue((v) => applyKey(v, k))} />
        )}
        <PanelSectionRow>
          <Focusable style={rowStyle} flow-children="horizontal">
            <DialogButton
              className="lethe-btn"
              style={btnStyle}
              disabled={busy || !hasValue}
              onClick={() => act(api.firstScan(value), scanMsg)}
            >
              <L>{t("newSearch")}</L>
            </DialogButton>
            <DialogButton
              className="lethe-btn"
              style={btnStyle}
              disabled={busy || noResults || !hasValue}
              onClick={() => act(api.nextScan("exact", value), scanMsg)}
            >
              <L>{t("filter")}</L>
            </DialogButton>
          </Focusable>
        </PanelSectionRow>
        {!noResults && (
          <PanelSectionRow>
            <Focusable style={rowStyle} flow-children="horizontal">
              <DialogButton
                className="lethe-btn"
                style={btnStyle}
                disabled={busy || !hasValue}
                onClick={() => act(api.write(targets, value), (n) => t("msg.written", { n }), true)}
              >
                <L>{nSel ? t("writeSel", { n: nSel }) : t("writeAll")}</L>
              </DialogButton>
              <DialogButton
                className="lethe-btn"
                style={btnStyle}
                disabled={busy}
                onClick={() => act(api.freeze(targets, ""), (n) => t("msg.frozen", { n }), true)}
              >
                <L>{nSel ? t("freezeSel", { n: nSel }) : t("freezeAll")}</L>
              </DialogButton>
            </Focusable>
          </PanelSectionRow>
        )}
        {!noResults && frozenInScope > 0 && (
          <PanelSectionRow>
            <Focusable style={rowStyle} flow-children="horizontal">
              <DialogButton
                className="lethe-btn"
                style={btnStyle}
                disabled={busy}
                onClick={() => act(api.unfreeze(targets), () => t("msg.unfrozen"), true)}
              >
                <L>{nSel ? t("unfreezeSel", { n: frozenInScope }) : t("unfreezeAll", { n: frozenInScope })}</L>
              </DialogButton>
            </Focusable>
          </PanelSectionRow>
        )}
        <PanelSectionRow>
          <Focusable style={rowStyle} flow-children="horizontal">
            <DialogButton
              className="lethe-btn"
              style={btnStyle}
              disabled={busy || !st.can_undo}
              onClick={() => act(api.undo())}
            >
              <L>{t("undo")}</L>
            </DialogButton>
            <DialogButton
              className="lethe-btn"
              style={btnStyle}
              disabled={busy || noResults}
              onClick={() => act(api.reset())}
            >
              <L>{t("reset")}</L>
            </DialogButton>
          </Focusable>
        </PanelSectionRow>
        {st.busy && (
          <PanelSectionRow>
            <ButtonItem layout="below" onClick={() => api.cancel()}>
              {t("cancelScan")}
            </ButtonItem>
          </PanelSectionRow>
        )}
        {err && (
          <PanelSectionRow>
            <div style={{ color: "#ff6b6b" }}>{err}</div>
          </PanelSectionRow>
        )}
        {msg && (
          <PanelSectionRow>
            <div style={{ color: ACCENT }}>{msg}</div>
          </PanelSectionRow>
        )}
      </PanelSection>

      <PanelSection title={noResults ? t("results") : t("resultsN", { n: st.total })}>
        {noResults && (
          <PanelSectionRow>
            <div style={{ opacity: 0.7 }}>{t("emptyHint")}</div>
          </PanelSectionRow>
        )}
        {!noResults && (
          <PanelSectionRow>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              {Object.entries(st.counts).map(([ty, n]) => (
                <span key={ty} style={pillStyle}>{`${SHORT[ty]} · ${n}`}</span>
              ))}
            </div>
          </PanelSectionRow>
        )}
        {st.mem_mb >= st.mem_limit_mb * 0.8 && (
          <PanelSectionRow>
            <div style={{ fontSize: 12, color: "#ffb454" }}>
              {t("memWarn", { mb: Math.round(st.mem_mb), max: st.mem_limit_mb })}
            </div>
          </PanelSectionRow>
        )}
        {st.total > MAX_ROWS && (
          <PanelSectionRow>
            <div style={{ opacity: 0.7 }}>{t("tooMany", { max: MAX_ROWS })}</div>
          </PanelSectionRow>
        )}
        {rows.length > 0 && (
          <PanelSectionRow>
            <div style={{ fontSize: 12, opacity: 0.6 }}>{t("pickHint")}</div>
          </PanelSectionRow>
        )}
        {rows.map((r) => {
          const key = rowKey(r);
          const on = sel.includes(key);
          return (
            <PanelSectionRow key={key}>
              <DialogButton
                className={`lethe-btn${on ? " lethe-sel" : ""}`}
                style={resultStyle}
                disabled={busy}
                onClick={() => setSel(on ? sel.filter((k) => k !== key) : [...sel, key])}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 10, width: "100%" }}>
                  <span style={{ ...pillStyle, minWidth: 30, textAlign: "center" }}>{SHORT[r.type]}</span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 18, fontWeight: 600 }}>{r.value ?? t("unreadable")}</div>
                    <div style={{ fontSize: 11, color: "#8b95a1" }}>{r.addr}</div>
                  </div>
                  {r.frozen && <SnowIcon />}
                </div>
              </DialogButton>
            </PanelSectionRow>
          );
        })}
      </PanelSection>
      {st.version && (
        <div style={{ textAlign: "center", fontSize: 11, opacity: 0.4, padding: "6px 0 10px" }}>
          {`Morana v${st.version}`}
        </div>
      )}
    </div>
  );
}

export default definePlugin(() => ({
  name: "Morana",
  titleView: (
    <div className={staticClasses.Title} style={{ color: "#35c4d8" }}>
      Morana
    </div>
  ),
  content: <Content />,
  icon: <MoranaIcon />,
  onDismount() {},
}));
