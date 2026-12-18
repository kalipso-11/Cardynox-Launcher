/* ============================================================
   SteamGridDB — configuración de la API key (ventana desde la bandeja).
   Sin dependencias: HTML + CSS + JS vanilla. Habla con Rust vía
   window.__TAURI__.core.invoke. El tráfico a SGDB lo hace Rust, no el WebView.
   Soporta i18n (es/en) desde la misma config.lang del gadget.
   ============================================================ */

"use strict";

const tauri = window.__TAURI__;
const invoke = tauri ? tauri.core.invoke : null;

// ---------------------------------------------------------------------------
// i18n (ventana SGDB) — mismo esquema que el gadget: data-i18n* + t()/tf().
// Los mensajes de check_sgdb_key ya vienen traducidos desde Rust (le pasamos
// el idioma activo en cada invocación).
// ---------------------------------------------------------------------------

const I18N = {
  es: {
    sub: "Configuración de carátulas automáticas",
    whyH: "¿Para qué sirve?",
    whyA: "SteamGridDB es una base de datos comunitaria de carátulas y arte de juegos. En Cardynox funciona como fuente ",
    whyB: "secundaria",
    whyC: ": cuando un juego ",
    whyD: "no",
    whyE: "está en tu biblioteca de Steam y el buscador del store (que no requiere key) tampoco lo encuentra, SGDB busca su portada vertical para mostrarla en la tarjeta.",
    whyMuted: "Es opcional. Los juegos de Steam ya traen su portada; SGDB solo completa las que les faltan a los demás.",
    howH: "Cómo crear tu key",
    step1a: "Creá una cuenta gratuita en",
    step1b: ".",
    step2a: "Después de crear la cuenta, entrá a",
    step2b: "para generar y ver tu API key.",
    step3: "Copiala y pegala abajo.",
    limitsA: "Límite del plan gratuito: ~500 peticiones por hora. El launcher hace muy pocas consultas y guarda caché local, así que sobra holgura. La key se guarda",
    onlyWord: "solo",
    limitsB: "en tu equipo (carpeta de configuración) y nunca se distribuye.",
    statusOff: "SGDB desactivado",
    statusOn: "SGDB activo (key {key})",
    keyPh: "Pegá tu API key de SteamGridDB",
    toggleTitle: "Mostrar / ocultar",
    btnSave: "Guardar y activar",
    btnTest: "Probar",
    btnDisable: "Desactivar",
    readErr: "No se pudo leer el estado actual: {err}",
    testing: "Probando la key…",
    savedMsg: "Key guardada. Se aplicará a las portadas que aún faltan.",
    disabledMsg: "SGDB desactivado.",
    browserErr: "No se pudo abrir el navegador: {err}",
    browserOnly: "Esta ventana solo funciona dentro del launcher.",
  },
  en: {
    sub: "Automatic cover settings",
    whyH: "What is it for?",
    whyA: "SteamGridDB is a community database of game covers and art. In Cardynox it works as a ",
    whyB: "secondary",
    whyC: " source: when a game ",
    whyD: "is not",
    whyE: " in your Steam library and the store search (which needs no key) can't find it either, SGDB looks for its vertical cover to show it on the card.",
    whyMuted: "It is optional. Steam games already have their cover; SGDB only fills in the ones the others are missing.",
    howH: "How to create your key",
    step1a: "Create a free account on",
    step1b: ".",
    step2a: "After creating your account, go to",
    step2b: "to generate and view your API key.",
    step3: "Copy it and paste it below.",
    limitsA: "Free plan limit: ~500 requests per hour. The launcher makes very few queries and keeps a local cache, so there's plenty of headroom. The key is stored",
    onlyWord: "only",
    limitsB: "on your machine (config folder) and never distributed.",
    statusOff: "SGDB disabled",
    statusOn: "SGDB enabled (key {key})",
    keyPh: "Paste your SteamGridDB API key",
    toggleTitle: "Show / hide",
    btnSave: "Save and enable",
    btnTest: "Test",
    btnDisable: "Disable",
    readErr: "Could not read the current state: {err}",
    testing: "Testing the key…",
    savedMsg: "Key saved. It will apply to the covers still missing.",
    disabledMsg: "SGDB disabled.",
    browserErr: "Could not open the browser: {err}",
    browserOnly: "This window only works inside the launcher.",
  },
  pt: {
    sub: "Configuração de capas automáticas",
    whyH: "Para que serve?",
    whyA: "SteamGridDB é um banco de dados comunitário de capas e artes de jogos. No Cardynox funciona como fonte ",
    whyB: "secundária",
    whyC: ": quando um jogo ",
    whyD: "não",
    whyE: " está na sua biblioteca da Steam e a busca da loja (que não exige key) também não o encontra, o SGDB procura a capa vertical para mostrar no cartão.",
    whyMuted: "É opcional. Os jogos da Steam já trazem capa; o SGDB só completa as que faltam nos demais.",
    howH: "Como criar sua key",
    step1a: "Crie uma conta gratuita em",
    step1b: ".",
    step2a: "Depois de criar a conta, entre em",
    step2b: "para gerar e ver sua API key.",
    step3: "Copie e cole abaixo.",
    limitsA: "Limite do plano gratuito: ~500 requisições por hora. O launcher faz poucas consultas e guarda cache local, sobra folga. A key é guardada",
    onlyWord: "apenas",
    limitsB: "no seu PC (pasta de configuração) e nunca é distribuída.",
    statusOff: "SGDB desativado",
    statusOn: "SGDB ativo (key {key})",
    keyPh: "Cole sua API key do SteamGridDB",
    toggleTitle: "Mostrar / ocultar",
    btnSave: "Salvar e ativar",
    btnTest: "Testar",
    btnDisable: "Desativar",
    readErr: "Não foi possível ler o estado atual: {err}",
    testing: "Testando a key…",
    savedMsg: "Key salva. Será aplicada às capas que ainda faltam.",
    disabledMsg: "SGDB desativado.",
    browserErr: "Não foi possível abrir o navegador: {err}",
    browserOnly: "Esta janela só funciona dentro do launcher.",
  },
  ja: {
    sub: "自動カバーの設定",
    whyH: "何のため？",
    whyA: "SteamGridDB はゲームカバーと ART のコミュニティデータベースです。Cardynox では ",
    whyB: "第2",
    whyC: " のソースとして機能：ゲームが Steam ライブラリに ",
    whyD: "なく",
    whyE: "、ストア検索（key 不要）でも見つからない場合、SGDB が縦カバーを探してカードに表示します。",
    whyMuted: "任意です。Steam のゲームはカバーを備えており、SGDB は足りないものだけ補完します。",
    howH: "Key の作り方",
    step1a: "無料アカウントを作成：",
    step1b: "。",
    step2a: "アカウント作成後、",
    step2b: "へ行って API key を生成・確認します。",
    step3: "コピーして下に貼り付け。",
    limitsA: "無料プランの制限：時間あたり約500リクエスト。ランチャーのクエリはごく少数でローカルキャッシュもあるため余裕があります。Key は",
    onlyWord: "ローカル",
    limitsB: "（設定フォルダ）のみに保存され、配布されることはありません。",
    statusOff: "SGDB 無効",
    statusOn: "SGDB 有効（key {key}）",
    keyPh: "SteamGridDB の API key を貼り付け",
    toggleTitle: "表示 / 非表示",
    btnSave: "保存して有効化",
    btnTest: "テスト",
    btnDisable: "無効化",
    readErr: "現在の状態を読み取れませんでした：{err}",
    testing: "Key をテスト中…",
    savedMsg: "Key を保存しました。まだ足りないカバーに適用されます。",
    disabledMsg: "SGDB を無効にしました。",
    browserErr: "ブラウザを開けませんでした：{err}",
    browserOnly: "このウィンドウはランチャー内でのみ動作します。",
  },
  zh: {
    sub: "自动封面设置",
    whyH: "有什么用？",
    whyA: "SteamGridDB 是游戏封面和艺术的社区数据库。在 Cardynox 中作为 ",
    whyB: "次要",
    whyC: " 来源：当游戏 ",
    whyD: "不在",
    whyE: " 你的 Steam 库中且商店搜索（无需 key）也找不到时，SGDB 会查找其竖版封面显示在卡片上。",
    whyMuted: "可选。Steam 游戏自带封面；SGDB 只补全缺失的。",
    howH: "如何创建 key",
    step1a: "创建免费账户：",
    step1b: "。",
    step2a: "创建账户后，前往",
    step2b: "生成并查看你的 API key。",
    step3: "复制并粘贴到下面。",
    limitsA: "免费计划限制：每小时约500次请求。启动器查询很少且有本地缓存，余量充足。key 仅保存在",
    onlyWord: "本地",
    limitsB: "（配置文件夹），绝不会分发。",
    statusOff: "SGDB 已停用",
    statusOn: "SGDB 已启用（key {key}）",
    keyPh: "粘贴你的 SteamGridDB API key",
    toggleTitle: "显示 / 隐藏",
    btnSave: "保存并启用",
    btnTest: "测试",
    btnDisable: "停用",
    readErr: "无法读取当前状态：{err}",
    testing: "测试 key 中…",
    savedMsg: "key 已保存。将应用于仍缺失的封面。",
    disabledMsg: "SGDB 已停用。",
    browserErr: "无法打开浏览器：{err}",
    browserOnly: "此窗口仅在启动器内工作。",
  },
};

let lang = "es"; // idioma actual (config.lang, compartido con el gadget)

function t(key) {
  const d = I18N[lang] || I18N.es;
  return key in d ? d[key] : key;
}

function tf(template, vars) {
  let s = t(template);
  for (const [k, v] of Object.entries(vars)) s = s.split("{" + k + "}").join(String(v));
  return s;
}

/** Aplica el idioma a esta ventana (estático + estado dinámico). */
function applyLang(l) {
  lang = I18N[l] ? l : "es";
  document.documentElement.lang = lang;
  for (const el of document.querySelectorAll("[data-i18n]")) el.textContent = t(el.dataset.i18n);
  for (const el of document.querySelectorAll("[data-i18n-ph]")) el.placeholder = t(el.dataset.i18nPh);
  for (const el of document.querySelectorAll("[data-i18n-title]")) el.title = t(el.dataset.i18nTitle);
  updateStatus(currentKey); // re-dibuja "SGDB activo/desactivado" en el idioma nuevo
}

// ---------------------------------------------------------------------------
// Estado y UI
// ---------------------------------------------------------------------------

const keyInput = document.getElementById("key-input");
const statusEl = document.getElementById("status");
const resultEl = document.getElementById("result");

let currentKey = null; // key actualmente guardada (para re-dibujar el estado)

function maskKey(k) {
  if (!k) return "";
  const t = k.trim();
  return t.length <= 4 ? "****" : "***" + t.slice(-4);
}

function updateStatus(key) {
  currentKey = key;
  const on = !!(key && key.trim());
  statusEl.classList.toggle("on", on);
  statusEl.classList.toggle("off", !on);
  statusEl.textContent = on ? tf("statusOn", { key: maskKey(key) }) : t("statusOff");
}

function showResult(text, isErr) {
  resultEl.textContent = text || "";
  resultEl.classList.toggle("err", !!isErr);
}

if (invoke) {
  // Idioma: el mismo que el gadget (config.lang). Si cambia desde la bandeja
  // mientras esta ventana está abierta, se actualiza en vivo.
  invoke("get_gadget_config")
    .then((cfg) => applyLang(cfg.lang || "es"))
    .catch(() => {});
  tauri.event.listen("cardynox:set-lang", (e) => applyLang(e.payload));

  // Prellena el campo con la key actual y pinta el estado.
  invoke("get_sgdb_key")
    .then((k) => {
      if (k) keyInput.value = k;
      updateStatus(k);
    })
    .catch((e) => showResult(tf("readErr", { err: e }), true));

  document.getElementById("toggle-vis").addEventListener("click", () => {
    keyInput.type = keyInput.type === "password" ? "text" : "password";
  });

  document.getElementById("btn-test").addEventListener("click", async () => {
    showResult(t("testing"), false);
    try {
      // Rust traduce el resultado según el idioma que mandamos.
      const ok = await invoke("check_sgdb_key", { key: keyInput.value, lang });
      showResult(ok, false);
    } catch (e) {
      showResult(String(e), true);
    }
  });

  document.getElementById("btn-save").addEventListener("click", async () => {
    try {
      await invoke("set_sgdb_key", { key: keyInput.value });
      updateStatus(keyInput.value);
      showResult(
        keyInput.value.trim() ? t("savedMsg") : t("disabledMsg"),
        false
      );
    } catch (e) {
      showResult(String(e), true);
    }
  });

  document.getElementById("btn-disable").addEventListener("click", async () => {
    keyInput.value = "";
    try {
      await invoke("set_sgdb_key", { key: "" });
      updateStatus("");
      showResult(t("disabledMsg"), false);
    } catch (e) {
      showResult(String(e), true);
    }
  });

  // Enlaces externos: se abren en el navegador del sistema (no en la webview).
  document.querySelectorAll("a[data-external]").forEach((link) => {
    link.addEventListener("click", (e) => {
      e.preventDefault();
      invoke("open_external", { url: link.href })
        .catch((err) => showResult(tf("browserErr", { err }), true));
    });
  });
} else {
  // Esta ventana solo tiene sentido dentro de Tauri; en un browser no hay IPC.
  showResult(t("browserOnly"), true);
}
