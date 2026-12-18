/* ============================================================
   Ventana "Juegos bloqueados" — lista los juegos sacados del launcher y
   permite re-habilitarlos. Sin dependencias: HTML + CSS + JS vanilla. Habla
   con Rust vía window.__TAURI__.core.invoke. Soporta i18n (es/en) desde la
   misma config.lang del gadget.
   ============================================================ */

"use strict";

const tauri = window.__TAURI__;
const invoke = tauri ? tauri.core.invoke : null;

// ---------------------------------------------------------------------------
// i18n — mismo esquema que el gadget y SGDB: data-i18n* + t()/tf().
// ---------------------------------------------------------------------------
const I18N = {
  es: {
    title: "Juegos bloqueados",
    sub: "Juegos que sacaste del launcher. Podés re-habilitarlos desde acá.",
    empty: "No hay juegos bloqueados.",
    enable: "Habilitar",
    enabling: "…",
    statusOk: "“{name}” re-habilitado.",
    statusDiscarded: "“{name}” eliminado de la lista.",
    readErr: "No se pudo leer la lista: {err}",
    errGeneric: "Ocurrió un error: {err}",
    dlgTitle: "El juego ya no está instalado",
    dlgBody: "El juego ya no está instalado en la ruta original. Se eliminará de esta lista; instalalo de nuevo y volvelo a agregar desde el botón “Agregar”.",
    cancel: "Cancelar",
    accept: "Aceptar",
    srcOther: "Otro",
    plat_steam: "Steam",
    plat_epic: "Epic",
    plat_gog: "GOG",
    plat_ea: "EA",
    plat_ubisoft: "Ubisoft",
    plat_battle: "Battle.net",
    plat_rockstar: "Rockstar",
    plat_amazon: "Amazon",
    plat_itch: "itch.io",
    plat_heroic: "Heroic",
    plat_xbox: "Xbox",
    plat_other: "Otros",
    prunedTitle: "Juegos eliminados de la lista",
    prunedBody: "Estos juegos ya no existen en el equipo: se borraron de la lista (y su portada personalizada):",
    prunedOk: "Aceptar",
  },
  en: {
    title: "Blocked games",
    sub: "Games you removed from the launcher. You can re-enable them here.",
    empty: "No blocked games.",
    enable: "Enable",
    enabling: "…",
    statusOk: "“{name}” re-enabled.",
    statusDiscarded: "“{name}” removed from the list.",
    readErr: "Could not read the list: {err}",
    errGeneric: "An error occurred: {err}",
    dlgTitle: "The game is no longer installed",
    dlgBody: "The game is no longer installed at its original path. It will be removed from this list; install it again and add it back from the “Add” button.",
    cancel: "Cancel",
    accept: "Accept",
    srcOther: "Other",
    plat_steam: "Steam",
    plat_epic: "Epic",
    plat_gog: "GOG",
    plat_ea: "EA",
    plat_ubisoft: "Ubisoft",
    plat_battle: "Battle.net",
    plat_rockstar: "Rockstar",
    plat_amazon: "Amazon",
    plat_itch: "itch.io",
    plat_heroic: "Heroic",
    plat_xbox: "Xbox",
    plat_other: "Other",
    prunedTitle: "Games removed from the list",
    prunedBody: "These games no longer exist on this PC. They were removed from the list (and their custom cover):",
    prunedOk: "Accept",
  },
  pt: {
    title: "Jogos bloqueados",
    sub: "Jogos que você removeu do launcher. Pode reativá-los aqui.",
    empty: "Não há jogos bloqueados.",
    enable: "Reativar",
    enabling: "…",
    statusOk: "“{name}” reativado.",
    statusDiscarded: "“{name}” removido da lista.",
    readErr: "Não foi possível ler a lista: {err}",
    errGeneric: "Ocorreu um erro: {err}",
    dlgTitle: "O jogo não está mais instalado",
    dlgBody: "O jogo não está mais instalado no caminho original. Ele será removido desta lista; instale-o novamente e adicione-o de volta pelo botão “Adicionar”.",
    cancel: "Cancelar",
    accept: "Aceitar",
    srcOther: "Outro",
    plat_steam: "Steam",
    plat_epic: "Epic",
    plat_gog: "GOG",
    plat_ea: "EA",
    plat_ubisoft: "Ubisoft",
    plat_battle: "Battle.net",
    plat_rockstar: "Rockstar",
    plat_amazon: "Amazon",
    plat_itch: "itch.io",
    plat_heroic: "Heroic",
    plat_xbox: "Xbox",
    plat_other: "Outros",
    prunedTitle: "Jogos removidos da lista",
    prunedBody: "Estes jogos já não existem no PC: foram removidos da lista (e sua capa personalizada):",
    prunedOk: "Aceitar",
  },
  ja: {
    title: "ブロックしたゲーム",
    sub: "ランチャーから外したゲーム。ここで再有効化できます。",
    empty: "ブロックしたゲームはありません。",
    enable: "有効化",
    enabling: "…",
    statusOk: "「{name}」を再有効化しました。",
    statusDiscarded: "「{name}」をリストから削除しました。",
    readErr: "リストを読み取れませんでした：{err}",
    errGeneric: "エラーが発生しました：{err}",
    dlgTitle: "そのゲームはインストールされていません",
    dlgBody: "そのゲームは元のパスにインストールされていません。このリストから削除されます。再インストールして「追加」ボタンから戻してください。",
    cancel: "キャンセル",
    accept: "OK",
    srcOther: "その他",
    plat_steam: "Steam",
    plat_epic: "Epic",
    plat_gog: "GOG",
    plat_ea: "EA",
    plat_ubisoft: "Ubisoft",
    plat_battle: "Battle.net",
    plat_rockstar: "Rockstar",
    plat_amazon: "Amazon",
    plat_itch: "itch.io",
    plat_heroic: "Heroic",
    plat_xbox: "Xbox",
    plat_other: "その他",
    prunedTitle: "リストから削除されたゲーム",
    prunedBody: "これらのゲームはもう PC に存在しません：リスト（とカスタムカバー）から削除されました：",
    prunedOk: "OK",
  },
  zh: {
    title: "已屏蔽的游戏",
    sub: "你从启动器移除的游戏。可在此重新启用。",
    empty: "没有已屏蔽的游戏。",
    enable: "启用",
    enabling: "…",
    statusOk: "已重新启用“{name}”。",
    statusDiscarded: "已将“{name}”从列表中删除。",
    readErr: "无法读取列表：{err}",
    errGeneric: "发生错误：{err}",
    dlgTitle: "该游戏已不再安装",
    dlgBody: "该游戏已不在原路径安装。它将从此列表中删除；请重新安装后通过“添加”按钮加回。",
    cancel: "取消",
    accept: "接受",
    srcOther: "其他",
    plat_steam: "Steam",
    plat_epic: "Epic",
    plat_gog: "GOG",
    plat_ea: "EA",
    plat_ubisoft: "Ubisoft",
    plat_battle: "Battle.net",
    plat_rockstar: "Rockstar",
    plat_amazon: "Amazon",
    plat_itch: "itch.io",
    plat_heroic: "Heroic",
    plat_xbox: "Xbox",
    plat_other: "其他",
    prunedTitle: "已从列表删除的游戏",
    prunedBody: "这些游戏在这台电脑上已不存在：已从列表（及其自定义封面）中删除：",
    prunedOk: "接受",
  },
};

let lang = "es";

function t(key) {
  const d = I18N[lang] || I18N.es;
  return key in d ? d[key] : key;
}
function tf(template, vars) {
  let s = t(template);
  for (const [k, v] of Object.entries(vars)) s = s.split("{" + k + "}").join(String(v));
  return s;
}

function applyLang(l) {
  lang = I18N[l] ? l : "es";
  document.documentElement.lang = lang;
  document.title = t("title") + " · Cardynox Launcher";
  for (const el of document.querySelectorAll("[data-i18n]")) el.textContent = t(el.dataset.i18n);
  render(); // re-dibuja con los labels nuevos (plataformas, botones)
  // El cuerpo del cartel de purga se arma a mano → re-armarlo en el idioma nuevo.
  if (!prunedEl.hidden && prunedNames.length) showPrunedNotice(prunedNames);
}

// ---------------------------------------------------------------------------
// Estado
// ---------------------------------------------------------------------------
let blocked = [];        // juegos bloqueados actuales (BloquedGame[])
let pendingId = null;    // id del juego que espera el cartel "no instalado"
let prunedNames = [];    // nombres purgados en la última apertura (para i18n)

const listEl = document.getElementById("list");
const emptyEl = document.getElementById("empty");
const statusEl = document.getElementById("status");
const overlayEl = document.getElementById("confirm");
const prunedEl = document.getElementById("pruned");
const prunedBodyEl = document.getElementById("pruned-body");

function initials(name) {
  const parts = (name || "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

function platformLabel(source) {
  const s = (source || "").toLowerCase();
  let key = null;
  if (s === "steam" || s === "demo") key = "steam";
  else if (s === "epic") key = "epic";
  else if (s === "gog") key = "gog";
  else if (s === "ea" || s === "origin") key = "ea";
  else if (s === "ubisoft" || s === "uplay") key = "ubisoft";
  else if (s === "battle" || s === "blizzard") key = "battle";
  else if (s === "rockstar") key = "rockstar";
  else if (s === "amazon" || s === "prime") key = "amazon";
  else if (s === "itch") key = "itch";
  else if (s === "heroic") key = "heroic";
  else if (s === "xbox") key = "xbox";
  else if (s === "manual" || s === "folder" || s === "registry" || s === "dir" || s === "unknown" || s === "") key = "other";
  if (key && t("plat_" + key)) return t("plat_" + key);
  return source || t("srcOther");
}

function showStatus(text, kind) {
  statusEl.textContent = text || "";
  statusEl.classList.toggle("ok", kind === "ok");
  statusEl.classList.toggle("err", kind === "err");
}

/** Dibuja la lista (idempotente: se re-llama al cambiar de idioma). */
function render() {
  listEl.innerHTML = "";
  for (const g of blocked) {
    const row = document.createElement("div");
    row.className = "row";
    row.dataset.id = g.id;

    const cover = document.createElement("div");
    cover.className = "cover init";
    cover.textContent = initials(g.name || g.id);

    const info = document.createElement("div");
    info.className = "info";
    const name = document.createElement("div");
    name.className = "name";
    name.textContent = g.name || g.id;
    name.title = g.name || g.id;
    const src = document.createElement("div");
    src.className = "src";
    src.textContent = platformLabel(g.source);
    info.append(name, src);

    const btn = document.createElement("button");
    btn.className = "enable";
    btn.textContent = t("enable");
    btn.addEventListener("click", () => enableGame(g, row, btn));

    row.append(cover, info, btn);
    listEl.appendChild(row);
  }
  emptyEl.hidden = blocked.length > 0;
}

async function load() {
  if (!invoke) return;
  // Purga automática al abrir: los juegos que ya no existen en su ruta
  // original se sacan de la lista negra (y pierden su portada customizada,
  // lo hace Rust) y se avisa con el cartel informativo.
  try {
    const pr = await invoke("prune_blocked_games");
    if (pr && Array.isArray(pr.removed) && pr.removed.length) {
      showPrunedNotice(pr.removed);
    }
  } catch { /* si la purga falla, la lista se muestra igual */ }
  try {
    blocked = await invoke("get_blocked_games");
    render();
  } catch (e) {
    showStatus(tf("readErr", { err: e }), "err");
  }
}

function removeRow(id, statusText, kind) {
  blocked = blocked.filter((g) => g.id !== id);
  const el = listEl.querySelector(`[data-id="${CSS.escape(id)}"]`);
  if (el) el.remove();
  emptyEl.hidden = blocked.length > 0;
  if (statusText) showStatus(statusText, kind);
}

// ---------------------------------------------------------------------------
// Re-habilitar / descartar
// ---------------------------------------------------------------------------
async function enableGame(g, row, btn) {
  if (!invoke) return;
  btn.disabled = true;
  btn.textContent = t("enabling");
  try {
    const res = await invoke("unblock_game", { id: g.id });
    if (res && res.reenabled) {
      removeRow(g.id, tf("statusOk", { name: g.name || g.id }), "ok");
      return;
    }
    // No está instalado → no lo tocó Rust; pedirle confirmación al usuario.
    pendingId = g.id;
    showConfirm();
  } catch (e) {
    showStatus(tf("errGeneric", { err: e }), "err");
    btn.disabled = false;
    btn.textContent = t("enable");
  }
}

function showConfirm() {
  overlayEl.hidden = false;
}
function hideConfirm() {
  overlayEl.hidden = true;
  pendingId = null;
}

function showPrunedNotice(names) {
  prunedNames = names;
  prunedBodyEl.textContent =
    t("prunedBody") + "\n" + names.map((n) => "· " + n).join("\n");
  prunedEl.hidden = false;
}
function hidePrunedNotice() {
  prunedEl.hidden = true;
}

async function acceptDiscard() {
  if (!invoke || !pendingId) return hideConfirm();
  const id = pendingId;
  const name = (blocked.find((g) => g.id === id) || {}).name || id;
  try {
    await invoke("discard_blocked", { id });
    removeRow(id, tf("statusDiscarded", { name }), "ok");
  } catch (e) {
    showStatus(tf("errGeneric", { err: e }), "err");
  }
  hideConfirm();
}

// ---------------------------------------------------------------------------
// Arranque: idioma + datos + eventos
// ---------------------------------------------------------------------------
if (invoke) {
  invoke("get_gadget_config")
    .then((cfg) => applyLang(cfg.lang || "es"))
    .catch(() => {});
  tauri.event.listen("cardynox:set-lang", (e) => applyLang(e.payload));
  load();
} else {
  // Preview en browser: sin datos (se ve la estructura + estado vacío).
  emptyEl.hidden = false;
}

document.getElementById("dlg-cancel").addEventListener("click", hideConfirm);
document.getElementById("dlg-accept").addEventListener("click", acceptDiscard);
overlayEl.addEventListener("click", (e) => { if (e.target === overlayEl) hideConfirm(); });
document.getElementById("pruned-ok").addEventListener("click", hidePrunedNotice);
prunedEl.addEventListener("click", (e) => { if (e.target === prunedEl) hidePrunedNotice(); });
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  if (!overlayEl.hidden) hideConfirm();
  if (!prunedEl.hidden) hidePrunedNotice();
});
