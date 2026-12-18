/* ============================================================
   Ajustes — ventana de configuración (bandeja → Ajustes).
   Vanilla JS sin dependencias. Habla con Rust vía __TAURI__.core.invoke;
   cada cambio persiste en Rust y emite el evento que ya usaba la
   bandeja, así el gadget se actualiza en vivo.
   Soporta i18n (es/en) desde la misma config.lang del gadget.
   ============================================================ */

"use strict";

const tauri = window.__TAURI__;
const invoke = tauri ? tauri.core.invoke : null;

// ---------------------------------------------------------------------------
// i18n (ventana Ajustes) — mismo esquema que el gadget: data-i18n + t().
// ---------------------------------------------------------------------------

const I18N = {
  es: {
    title: "Ajustes",
    secGeneral: "General",
    langName: "Idioma",
    langDesc: "Idioma de la interfaz del launcher.",
    autoName: "Iniciar con Windows",
    autoDesc: "Abre Cardynox automáticamente al iniciar sesión.",
    refreshName: "Actualizar juegos",
    refreshDesc: "Vuelve a buscar juegos instalados (Steam, launchers y carpetas).",
    refreshBtn: "Buscar ahora",
    refreshDone: "¡Listo!",
    secLooks: "Apariencia",
    opacityName: "Opacidad",
    opacityDesc: "Transparencia de los fondos. El texto y las portadas se mantienen legibles.",
    sizeName: "Tamaño",
    sizeDesc: "Tamaño del gadget relativo a la pantalla. Se re-ajusta solo al cambiar de monitor.",
    accentName: "Color",
    accentDesc: "Color de acento del gadget (bordes, sombras y botones).",
    hiddenName: "Ocultar UI",
    hiddenDesc: "Elementos del gadget que podés ocultar para un look más limpio.",
    glowName: "Modo sin transparencia",
    glowDesc: "Dibuja una luz ovalada del color de acento detrás del launcher y quita toda transparencia de la UI (buscador, paneles y portadas) para que se lea bien sobre escritorios con muchas cosas. Oculto por defecto.",
    hiddenItems: [
      "Icono de arrastrar ventana",
      "Filtro",
      "Botones inferiores",
      "Conteo de juegos",
      "Botones de navegación",
    ],
    secLibrary: "Biblioteca",
    sgdbDesc:
      "Base de datos comunitaria de carátulas. Fuente opcional de portadas para juegos que el buscador de Steam no encuentra. Se configura con tu propia API key.",
    sgdbOff: "Desactivada",
    sgdbOn: "Activa",
    sgdbBtn: "Configurar…",
    blockedName: "Juegos bloqueados",
    blockedDesc: "Juegos que sacaste del launcher. Podés verlos y volver a habilitarlos.",
    blockedBtn: "Abrir lista",
    exclName: "Carpetas excluidas",
    exclDesc:
      "Carpetas donde el launcher no buscará juegos (Steam, launchers y escaneo de carpetas).",
    exclAdd: "Agregar carpeta…",
    errPrefix: "Error: ",
  },
  en: {
    title: "Settings",
    secGeneral: "General",
    langName: "Language",
    langDesc: "Language of the launcher interface.",
    autoName: "Start with Windows",
    autoDesc: "Opens Cardynox automatically when you sign in.",
    refreshName: "Refresh games",
    refreshDesc: "Scans again for installed games (Steam, launchers and folders).",
    refreshBtn: "Search now",
    refreshDone: "Done!",
    secLooks: "Appearance",
    opacityName: "Opacity",
    opacityDesc: "Transparency of the backgrounds. Text and covers stay readable.",
    sizeName: "Size",
    sizeDesc: "Widget size relative to the screen. Re-adjusts itself when you change monitors.",
    accentName: "Color",
    accentDesc: "Accent color of the widget (borders, shadows and buttons).",
    hiddenName: "Hide UI",
    hiddenDesc: "Widget elements you can hide for a cleaner look.",
    glowName: "No-transparency mode",
    glowDesc: "Draws an oval accent-colored light behind the launcher and removes all UI transparency (search, panels and covers) so content reads well on cluttered desktops. Hidden by default.",
    hiddenItems: [
      "Window drag icon",
      "Filter",
      "Bottom buttons",
      "Game count",
      "Navigation buttons",
    ],
    secLibrary: "Library",
    sgdbDesc:
      "Community database of game covers. Optional cover source for games the Steam store search can't find. Configured with your own API key.",
    sgdbOff: "Disabled",
    sgdbOn: "Enabled",
    sgdbBtn: "Configure…",
    blockedName: "Blocked games",
    blockedDesc: "Games you removed from the launcher. View them and re-enable them.",
    blockedBtn: "Open list",
    exclName: "Excluded folders",
    exclDesc:
      "Folders where the launcher won't search for games (Steam, launchers and folder scanning).",
    exclAdd: "Add folder…",
    errPrefix: "Error: ",
  },
  pt: {
    title: "Configurações",
    secGeneral: "Geral",
    langName: "Idioma",
    langDesc: "Idioma da interface do launcher.",
    autoName: "Iniciar com o Windows",
    autoDesc: "Abre o Cardynox automaticamente ao iniciar a sessão.",
    refreshName: "Atualizar jogos",
    refreshDesc: "Busca novamente os jogos instalados (Steam, launchers e pastas).",
    refreshBtn: "Buscar agora",
    refreshDone: "Pronto!",
    secLooks: "Aparência",
    opacityName: "Opacidade",
    opacityDesc: "Transparência dos fundos. O texto e as capas permanecem legíveis.",
    sizeName: "Tamanho",
    sizeDesc: "Tamanho do widget relativo à tela. Readapta-se sozinho ao trocar de monitor.",
    accentName: "Cor",
    accentDesc: "Cor de destaque do widget (bordas, sombras e botões).",
    hiddenName: "Ocultar UI",
    hiddenDesc: "Elementos do widget que você pode ocultar para um visual mais limpo.",
    glowName: "Modo sem transparência",
    glowDesc: "Desenha uma luz oval da cor de destaque atrás do launcher e remove toda transparência da UI (busca, painéis e capas) para ficar legível em áreas de trabalho com muitas coisas. Oculto por padrão.",
    hiddenItems: [
      "Ícone de arrastar janela",
      "Filtro",
      "Botões inferiores",
      "Contagem de jogos",
      "Botões de navegação",
    ],
    secLibrary: "Biblioteca",
    sgdbDesc:
      "Banco de dados comunitário de capas. Fonte opcional de capas para jogos que a busca da Steam não encontra. Configurado com sua própria API key.",
    sgdbOff: "Desativada",
    sgdbOn: "Ativa",
    sgdbBtn: "Configurar…",
    blockedName: "Jogos bloqueados",
    blockedDesc: "Jogos que você removeu do launcher. Pode vê-los e reativá-los.",
    blockedBtn: "Abrir lista",
    exclName: "Pastas excluídas",
    exclDesc:
      "Pastas onde o launcher não buscará jogos (Steam, launchers e varredura de pastas).",
    exclAdd: "Adicionar pasta…",
    errPrefix: "Erro: ",
  },
  ja: {
    title: "設定",
    secGeneral: "一般",
    langName: "言語",
    langDesc: "ランチャーのインターフェースの言語。",
    autoName: "Windows と一緒に起動",
    autoDesc: "サインイン時に Cardynox を自動的に開きます。",
    refreshName: "ゲームを更新",
    refreshDesc: "インストール済みのゲーム（Steam、ランチャー、フォルダ）を再検索します。",
    refreshBtn: "今すぐ検索",
    refreshDone: "完了！",
    secLooks: "外観",
    opacityName: "不透明度",
    opacityDesc: "背景の透明度。テキストとカバーは読みやすく残ります。",
    sizeName: "サイズ",
    sizeDesc: "画面に対するウィジェットのサイズ。モニター変更時に自動で再調整されます。",
    accentName: "色",
    accentDesc: "ウィジェットのアクセント色（枠、影、ボタン）。",
    hiddenName: "UI を隠す",
    hiddenDesc: "すっきり見せるために隠せるウィジェット要素。",
    glowName: "不透明モード",
    glowDesc: "ランチャーの背面にアクセント色の楕円光を描き、UI の透明（検索、パネル、カバー）をすべて取り除くため、物が多いデスクトップでも読みやすくなります。既定では非表示。",
    hiddenItems: [
      "ウィンドウドラッグアイコン",
      "フィルター",
      "下部ボタン",
      "ゲーム数",
      "ナビゲーションボタン",
    ],
    secLibrary: "ライブラリ",
    sgdbDesc:
      "ゲームカバーのコミュニティデータベース。Steam の検索で見つからないゲーム用の任意のカバーソース。自分の API key で設定します。",
    sgdbOff: "無効",
    sgdbOn: "有効",
    sgdbBtn: "設定…",
    blockedName: "ブロックしたゲーム",
    blockedDesc: "ランチャーから外したゲーム。確認して再有効化できます。",
    blockedBtn: "リストを開く",
    exclName: "除外フォルダ",
    exclDesc:
      "ランチャーがゲームを検索しないフォルダ（Steam、ランチャー、フォルダスキャン）。",
    exclAdd: "フォルダを追加…",
    errPrefix: "エラー: ",
  },
  zh: {
    title: "设置",
    secGeneral: "常规",
    langName: "语言",
    langDesc: "启动器界面的语言。",
    autoName: "随 Windows 启动",
    autoDesc: "登录时自动打开 Cardynox。",
    refreshName: "刷新游戏",
    refreshDesc: "重新搜索已安装的游戏（Steam、启动器和文件夹）。",
    refreshBtn: "立即搜索",
    refreshDone: "完成！",
    secLooks: "外观",
    opacityName: "不透明度",
    opacityDesc: "背景的透明度。文字和封面保持清晰可读。",
    sizeName: "大小",
    sizeDesc: "小部件相对屏幕的大小。切换显示器时自动重新调整。",
    accentName: "颜色",
    accentDesc: "小部件的强调色（边框、阴影和按钮）。",
    hiddenName: "隐藏界面",
    hiddenDesc: "可以隐藏以获得更简洁外观的小部件元素。",
    glowName: "无透明模式",
    glowDesc: "在启动器背后绘制强调色的椭圆光，并移除所有界面透明（搜索、面板和封面），以便在桌面内容较多时也能清晰阅读。默认隐藏。",
    hiddenItems: [
      "窗口拖动图标",
      "筛选",
      "底部按钮",
      "游戏计数",
      "导航按钮",
    ],
    secLibrary: "库",
    sgdbDesc:
      "游戏封面的社区数据库。用于 Steam 搜索找不到的游戏的可选封面来源。使用你自己的 API key 配置。",
    sgdbOff: "已停用",
    sgdbOn: "已启用",
    sgdbBtn: "配置…",
    blockedName: "已屏蔽的游戏",
    blockedDesc: "你从启动器移除的游戏。可以查看并重新启用。",
    blockedBtn: "打开列表",
    exclName: "排除的文件夹",
    exclDesc:
      "启动器不会搜索游戏的文件夹（Steam、启动器和文件夹扫描）。",
    exclAdd: "添加文件夹…",
    errPrefix: "错误：",
  },
};

let lang = "es";

function t(key) {
  const d = I18N[lang] || I18N.es;
  return d[key] !== undefined ? d[key] : (I18N.es[key] !== undefined ? I18N.es[key] : key);
}

function tf(tpl, vars) {
  return String(tpl).replace(/\{(\w+)\}/g, (m, k) => (vars && vars[k] !== undefined ? vars[k] : m));
}

// ---------------------------------------------------------------------------
// Constantes de apariencia (mismas claves que Rust / ui/app.js)
// ---------------------------------------------------------------------------

const ACCENT_ORDER = [
  "violeta", "rojo", "verde", "azul", "blanco",
  "gris", "naranja", "amarillo", "cian", "rosa",
];

// Nombre canónico (persistido) → triple RGB. Mismo mapa que ui/app.js.
const ACCENT_RGB = {
  violeta: "124, 134, 255",
  rojo: "239, 68, 68",
  verde: "52, 211, 153",
  azul: "96, 165, 250",
  blanco: "255, 255, 255",
  gris: "156, 163, 175",
  naranja: "251, 146, 60",
  amarillo: "250, 204, 21",
  cian: "34, 211, 238",
  rosa: "244, 114, 182",
};

const ACCENT_LABELS = {
  es: {
    violeta: "Violeta", rojo: "Rojo", verde: "Verde", azul: "Azul", blanco: "Blanco",
    gris: "Gris", naranja: "Naranja", amarillo: "Amarillo", cian: "Cian", rosa: "Rosa",
  },
  en: {
    violeta: "Violet", rojo: "Red", verde: "Green", azul: "Blue", blanco: "White",
    gris: "Gray", naranja: "Orange", amarillo: "Yellow", cian: "Cyan", rosa: "Pink",
  },
  pt: {
    violeta: "Violeta", rojo: "Vermelho", verde: "Verde", azul: "Azul", blanco: "Branco",
    gris: "Cinza", naranja: "Laranja", amarillo: "Amarelo", cian: "Ciano", rosa: "Rosa",
  },
  ja: {
    violeta: "バイオレット", rojo: "赤", verde: "緑", azul: "青", blanco: "白",
    gris: "グレー", naranja: "オレンジ", amarillo: "黄色", cian: "シアン", rosa: "ピンク",
  },
  zh: {
    violeta: "紫罗兰", rojo: "红", verde: "绿", azul: "蓝", blanco: "白",
    gris: "灰", naranja: "橙", amarillo: "黄", cian: "青", rosa: "粉",
  },
};

// ---------------------------------------------------------------------------
// Estado
// ---------------------------------------------------------------------------

let cfg = null;            // config del gadget (get_gadget_config)
let excluded = [];         // rutas excluidas (display)
let sgdbActive = false;
let errTimer = 0;

const $ = (sel) => document.querySelector(sel);

function showErr(msg) {
  const el = $("#err");
  el.textContent = tf("errPrefix", {}) + msg;
  el.hidden = false;
  clearTimeout(errTimer);
  errTimer = setTimeout(() => { el.hidden = true; }, 4500);
}

// ---------------------------------------------------------------------------
// i18n en vivo
// ---------------------------------------------------------------------------

function applyLang(l) {
  lang = I18N[l] ? l : "es";
  document.documentElement.lang = lang;
  // El título de la ventana sigue al idioma (barra de título / tarea).
  document.title = t("title") + " · Cardynox Launcher";
  for (const el of document.querySelectorAll("[data-i18n]")) {
    el.textContent = t(el.dataset.i18n);
  }
  // Contenido dinámico dependiente del idioma:
  renderSwatches();
  renderHidden();
  renderExcluded();
  updateSgdbStatus();
  // Segmented control de idioma refleja el estado.
  setSegActive($("#lang-seg"), "lang", lang);
}

// ---------------------------------------------------------------------------
// Controles genéricos
// ---------------------------------------------------------------------------

function setSegActive(seg, attr, value) {
  if (!seg) return;
  for (const b of seg.querySelectorAll("button")) {
    b.classList.toggle("active", b.dataset[attr] === String(value));
  }
}

function setAccentVars(name) {
  const rgb = ACCENT_RGB[name];
  if (rgb) document.documentElement.style.setProperty("--accent-rgb", rgb);
}

function renderSwatches() {
  const wrap = $("#swatches");
  wrap.innerHTML = "";
  const labels = ACCENT_LABELS[lang] || ACCENT_LABELS.es;
  for (const name of ACCENT_ORDER) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "swatch" + (cfg && cfg.accent === name ? " active" : "");
    b.style.background = `rgb(${ACCENT_RGB[name]})`;
    b.title = labels[name] || name;
    b.addEventListener("click", () => {
      invoke("set_accent", { name }).catch((e) => showErr(String(e)));
      setAccentVars(name);
      for (const s of wrap.querySelectorAll(".swatch")) s.classList.toggle("active", s === b);
    });
    b.dataset.name = name;
    wrap.append(b);
  }
}

function renderHidden() {
  const grid = $("#hidden-grid");
  grid.innerHTML = "";
  const items = t("hiddenItems");
  const hidden = (cfg && cfg.hidden_ui) || [];
  for (let i = 0; i < items.length; i++) {
    const chip = document.createElement("label");
    chip.className = "hidden-chip";
    const span = document.createElement("span");
    span.textContent = items[i];
    // El switch va como <span> (no <label>): el chip entero es un <label>
    // que hace forward del click al checkbox — un solo toggle por click.
    const sw = document.createElement("span");
    sw.className = "switch";
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = !!hidden[i];
    const idx = i;
    cb.addEventListener("change", () => {
      invoke("set_ui_hidden", { idx, hidden: cb.checked }).catch((e) => showErr(String(e)));
    });
    const track = document.createElement("span");
    track.className = "track";
    sw.append(cb, track);
    chip.append(span, sw);
    grid.append(chip);
  }
}

function updateSgdbStatus() {
  const pill = $("#sgdb-status");
  pill.textContent = sgdbActive ? t("sgdbOn") : t("sgdbOff");
  pill.className = "pill " + (sgdbActive ? "on" : "off");
}

// ---------------------------------------------------------------------------
// Exclusiones: carpetas donde no se buscan juegos
// ---------------------------------------------------------------------------

/** Lista las carpetas excluidas (chica, abajo del botón). Se oculta si no hay
    ninguna. Incluye entradas viejas de discos (ej. "C:\") por si quedaron en
    la config — así se pueden quitar con la ✕. */
function renderExcluded() {
  const listEl = $("#excl-list");
  listEl.innerHTML = "";
  listEl.hidden = excluded.length === 0;
  for (const f of excluded) {
    const item = document.createElement("div");
    item.className = "excl-item";
    const path = document.createElement("span");
    path.className = "path";
    path.textContent = f;
    path.title = f;
    const x = document.createElement("button");
    x.type = "button";
    x.className = "x";
    x.textContent = "✕";
    x.title = f;
    x.addEventListener("click", () => {
      invoke("remove_excluded_path", { path: f }).catch((e) => showErr(String(e)));
    });
    item.append(path, x);
    listEl.append(item);
  }
}

async function loadExcluded() {
  try {
    excluded = (await invoke("get_excluded_paths")) || [];
    renderExcluded();
  } catch (e) {
    showErr(String(e));
  }
}

// ---------------------------------------------------------------------------
// Init
// ---------------------------------------------------------------------------

async function init() {
  if (!invoke) return; // preview en browser: sin IPC

  // --- Estado inicial ---
  try {
    cfg = await invoke("get_gadget_config");
  } catch (e) {
    showErr(String(e));
    return;
  }

  applyLang(cfg.lang || "es");

  // Opacidad (segmented).
  const opSeg = $("#opacity-seg");
  setSegActive(opSeg, "pct", cfg.opacity);
  for (const b of opSeg.querySelectorAll("button")) {
    b.addEventListener("click", () => {
      const pct = Number(b.dataset.pct);
      invoke("set_opacity", { pct }).catch((e) => showErr(String(e)));
      setSegActive(opSeg, "pct", pct);
    });
  }

  // Idioma (segmented): persiste en la config y re-etiqueta TODAS las
  // ventanas en vivo vía el evento cardynox:set-lang.
  const langSeg = $("#lang-seg");
  for (const b of langSeg.querySelectorAll("button")) {
    b.addEventListener("click", () => {
      const code = b.dataset.lang;
      invoke("set_lang_code", { code }).catch((e) => showErr(String(e)));
      setSegActive(langSeg, "lang", code);
      applyLang(code);
    });
  }

  // Tamaño (slider, live como el popup viejo).
  const slider = $("#size-slider");
  const val = $("#size-val");
  const pct0 = Math.round((cfg.size_pct ?? 0.75) * 100);
  slider.value = String(pct0);
  val.textContent = pct0 + "%";
  slider.addEventListener("input", () => {
    val.textContent = slider.value + "%";
    invoke("set_size_pct", { pct: Number(slider.value) / 100 }).catch((e) => showErr(String(e)));
  });

  // Color.
  setAccentVars(cfg.accent);

  // Ocultar UI.
  renderHidden();

  // Fondo luminoso (luz de acento detrás del gadget).
  $("#glow-toggle").checked = !!cfg.glow_bg;
  setOpacityEnabled(!cfg.glow_bg);
  $("#glow-toggle").addEventListener("change", (e) => {
    setOpacityEnabled(!e.target.checked);
    invoke("set_glow_bg", { enabled: e.target.checked }).catch((err) => showErr(String(err)));
  });

  // Autostart.
  try {
    $("#autostart-toggle").checked = await invoke("get_autostart");
    $("#autostart-toggle").addEventListener("change", (e) => {
      invoke("set_autostart", { enabled: e.target.checked }).catch((err) => showErr(String(err)));
    });
  } catch (e) {
    showErr(String(e));
  }

  // SteamGridDB: estado + abrir ventana.
  try {
    sgdbActive = !!(await invoke("get_sgdb_key"));
    updateSgdbStatus();
  } catch { /* sin key → desactivada */ }
  $("#btn-sgdb").addEventListener("click", () => {
    invoke("open_sgdb_window").catch((e) => showErr(String(e)));
  });

  // Juegos bloqueados.
  $("#btn-blocked").addEventListener("click", () => {
    invoke("open_blocked_window").catch((e) => showErr(String(e)));
  });

  // Actualizar juegos.
  const btnRefresh = $("#btn-refresh");
  btnRefresh.addEventListener("click", () => {
    const original = t("refreshBtn");
    invoke("refresh_games").catch((e) => showErr(String(e)));
    btnRefresh.textContent = t("refreshDone");
    setTimeout(() => { btnRefresh.textContent = original; }, 1600);
  });

  // Exclusiones: carpetas.
  await loadExcluded();
  $("#btn-add-excl").addEventListener("click", async () => {
    try {
      const p = await invoke("pick_folder");
      if (p) await invoke("add_excluded_path", { path: p });
      await loadExcluded();
    } catch (e) {
      showErr(String(e));
    }
  });

  // Cerrar: el botón vive en la bandeja del sistema (última opción).

  // --- Cambios en vivo desde otras ventanas (idioma / acento) ---
  if (tauri && tauri.event) {
    tauri.event.listen("cardynox:set-lang", (e) => applyLang(e.payload));
    tauri.event.listen("cardynox:set-accent", (e) => {
      setAccentVars(e.payload);
      if (cfg) cfg.accent = e.payload;
      for (const s of $("#swatches").querySelectorAll(".swatch")) {
        s.classList.toggle("active", s.dataset.name === e.payload);
      }
    });
    // "Fondo luminoso" cambiado en vivo (payload: boolean).
    tauri.event.listen("cardynox:set-glow-bg", (e) => {
      $("#glow-toggle").checked = !!e.payload;
      setOpacityEnabled(!e.payload);
      if (cfg) cfg.glow_bg = !!e.payload;
    });
  }
}

/** Con el "Modo sin transparencia" prendido, la Opacidad queda desactivada
    (griseada y sin pointer-events): el modo ya fuerza la UI a opacidad plena,
    así que cambiarla no tendría efecto. Al apagarlo vuelve a ser editable. */
function setOpacityEnabled(enabled) {
  const seg = $("#opacity-seg");
  if (!seg) return;
  // Inline (no por clase): immune a un CSS viejo servido desde la caché
  // del WebView2; el gris siempre aplica mientras el modo esté prendido.
  seg.style.opacity = enabled ? "" : "0.45";
  seg.style.pointerEvents = enabled ? "" : "none";
  for (const b of seg.querySelectorAll("button")) b.disabled = !enabled;
  const row = seg.closest(".row");
  if (row) row.style.opacity = enabled ? "" : "0.6";
}

init();