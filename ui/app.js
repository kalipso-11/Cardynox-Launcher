/* ============================================================
   Cardynox Launcher — lógica de la interfaz
   Sin dependencias: HTML + CSS + JS vanilla.
   Habla con Rust vía window.__TAURI__.core.invoke; si se abre
   en un browser normal (dev visual) usa datos demo locales.
   ============================================================ */

"use strict";

const tauri = window.__TAURI__;
const invoke = tauri ? tauri.core.invoke : null;

// Lista de respaldo para previsualizar la UI fuera de Tauri.
const BROWSER_DEMO = [
  { id: "steam-1245620", name: "Elden Ring", appId: "1245620", source: "demo" },
  { id: "steam-1593500", name: "God of War", appId: "1593500", source: "demo" },
  { id: "steam-292030", name: "The Witcher 3: Wild Hunt", appId: "292030", source: "demo" },
  { id: "steam-1174180", name: "Horizon Zero Dawn", appId: "1174180", source: "demo" },
  { id: "steam-1086940", name: "Baldur's Gate 3", appId: "1086940", source: "demo" },
];

// ---------------------------------------------------------------------------
// Estado
// ---------------------------------------------------------------------------

let games = [];        // lista completa (Rust o demo)
let filtered = [];     // juegos visibles tras el filtro del buscador
let active = 0;        // índice dentro de `filtered`
const cardEls = new Map(); // game.id -> <article class="card">
const argsMap = {};            // game.id -> args de lanzamiento (solo "Otros")
let wheelLockUntil = 0;
let statusTimer = null;
let sortMode = "platform"; // "name" (todos por nombre) | "platform" (agrupado, dentro alfab.)
const hiddenPlatforms = new Set(); // sourceLabels ocultos (Steam, Epic, Otros, ...)
const customCovers = new Map(); // clave (appId|id) → URL (portada personalizada local)
const coverPans = new Map();    // clave (appId|id) → {x,y} offset normalizado 0..1 del paneo de portada (Detalles)
const autoCovers = new Map();  // game.id → {kind:"steam",appId} | {kind:"url",url}
const steamCoverTried = new Set(); // game.id de Steam cuyo CDN falló y ya pidió SGDB (anti-loop)

// Overlay “Agregar juego”: estado transitorio (solo se persiste en Rust al confirmar).
let addExe = null;          // ruta del .exe elegido, o null.
let addCoverDataUrl = null; // data URL de la portada elegida (aún no guardada), o null.

const stage = document.getElementById("stage");
const searchInput = document.getElementById("search");
const searchWrap = document.querySelector(".search-wrap");
const searchClear = document.getElementById("search-clear");
const activeName = document.getElementById("active-name");
const statusEl = document.getElementById("status");
const navPrev = document.getElementById("nav-prev");
const navNext = document.getElementById("nav-next");

// ---------------------------------------------------------------------------
// i18n — español / inglés (submenú "Idioma" de la bandeja; persiste en
// config.lang). Los labels canónicos de origen (sourceLabel) NO se traducen:
// son claves estables para hiddenPlatforms/platformRank. Solo el display se
// traduce vía displaySource().
// ---------------------------------------------------------------------------

const I18N = {
  es: {
    dragTitle: "Arrastrar la ventana",
    filterTitle: "Ordenar y filtrar por plataforma",
    filterAria: "Ordenar y filtrar juegos",
    searchPh: "Buscar juegos…",
    clearSearchTitle: "Borrar búsqueda",
    clearSearchAria: "Borrar el texto del buscador",
    carouselAria: "Carrusel de juegos",
    navPrevTitle: "Juego anterior",
    navPrevAria: "Ir al juego anterior",
    navNextTitle: "Juego siguiente",
    navNextAria: "Ir al juego siguiente",
    btnDetails: "Detalles",
    btnPlay: "Jugar",
    btnAdd: "Agregar",
    addTitle: "Agregar un juego manualmente",
    loading: "Cargando…",
    saving: "Guardando…",
    noResults: "Sin resultados",
    fpSort: "Ordenar",
    fpAlpha: "Alfabético",
    fpPlatform: "Por plataforma",
    fpPlatforms: "Plataformas",
    closeDetailsTitle: "Cerrar (Esc)",
    closeDetailsAria: "Cerrar detalles",
    closeAddAria: "Cerrar",
    coverAlt: "Portada",
    changeCoverTitle: "Elegir imagen o GIF local",
    btnChangeCover: "🖼 Cambiar portada",
    btnRemoveCustomCover: "Quitar personalizada",
    lblSource: "Origen",
    lblVisibleName: "Nombre visible",
    saveNameTitle: "Guardar nombre",
    lblInstallPath: "Ruta de instalación",
    btnOpenFolder: "📂 Abrir carpeta",
    btnChangeGamePath: "✎ Cambiar ruta de juego",
    lblLaunchArgs: "Argumentos de lanzamiento",
    saveArgsTitle: "Guardar argumentos",
    argsHint: "Se pasan al .exe al ejecutarlo.",
    lblDiskSize: "Tamaño en disco",
    steamDataH: "Datos de Steam",
    lblAchievements: "🏆 Logros:",
    lblTime: "⏱ Tiempo:",
    lblLastPlayed: "🕐 Última sesión:",
    noLocalData: "Sin datos locales disponibles.",
    btnRemoveFromLauncher: "Quitar del launcher",
    removeTitle: "Sacar este juego del launcher (no lo desinstala)",
    confirmYes: "Sí, quitar",
    cancelBtn: "Cancelar",
    addGameH: "Agregar juego",
    addNamePh: "Nombre del juego",
    lblExe: "Ejecutable (.exe)",
    notSelected: "No seleccionado",
    btnPickExe: "📂 Elegir ejecutable del juego",
    addHint: "El nombre visible se completa con el nombre del ejecutable, pero podés cambiarlo.",
    btnAddConfirm: "Agregar",
    btnPickCover: "🖼 Elegir portada",
    btnRemoveCover: "Quitar portada",
    srcOther: "Otros",
    srcCustom: "Manual",
    gamesWord: "juegos",
    matchesSearch: "{n} de {total} coinciden con “{q}”",
    removingGame: "¿Seguro que querés quitar “{name}” del launcher? No se desinstala: solo deja de aparecer.",
    removedGame: "“{name}” quitado del launcher.",
    removeErr: "Error al quitar el juego: {err}",
    launching: "Lanzando “{name}”…",
    browserPlay: "(browser) Lanzamiento solo disponible dentro de Tauri.",
    coverUpdated: "Portada actualizada para “{name}”.",
    coverSaveErr: "Error al guardar portada: {err}",
    coverRemoved: "Portada personalizada eliminada.",
    coverRemoveErr: "Error al quitar portada: {err}",
    renameErr: "Error renombrando: {err}",
    argsSaved: "Argumentos guardados para “{name}”.",
    argsSaveErr: "Error al guardar argumentos: {err}",
    pathUpdated: "Ruta actualizada: “{name}”.",
    pathChangeErr: "Error al cambiar la ruta: {err}",
    pickerErr: "No se pudo abrir el selector: {err}",
    imgReadErr: "No se pudo leer la imagen.",
    fmtErr: "Formato no soportado. Usá PNG, JPG, GIF o WebP.",
    addedGame: "“{name}” agregado al launcher.",
    alreadyIn: "“{name}” ya estaba en el launcher.",
    alreadyNamed: "Ese ejecutable ya está en el launcher con el nombre “{existing}”.",
    addErr: "Error al agregar: {err}",
    // Bienvenida de 1era vez (solo tras instalar).
    welcomeH: "¡Gracias por instalar Cardynox Launcher!",
    welcomeBody:
      "Ya podés personalizarlo a tu gusto desde Ajustes: tamaño, color, opacidad, idioma y más. Te recomendamos configurar las portadas con SteamGridDB (botón \"Abrir Ajustes\" → sección SteamGridDB) para tener todas las imágenes de portada.",
    welcomeSettings: "Abrir Ajustes",
  },
  en: {
    dragTitle: "Drag the window",
    filterTitle: "Sort and filter by platform",
    filterAria: "Sort and filter games",
    searchPh: "Search games…",
    clearSearchTitle: "Clear search",
    clearSearchAria: "Clear the search text",
    carouselAria: "Games carousel",
    navPrevTitle: "Previous game",
    navPrevAria: "Go to previous game",
    navNextTitle: "Next game",
    navNextAria: "Go to next game",
    btnDetails: "Details",
    btnPlay: "Play",
    btnAdd: "Add",
    addTitle: "Add a game manually",
    loading: "Loading…",
    saving: "Saving…",
    noResults: "No results",
    fpSort: "Sort",
    fpAlpha: "Alphabetical",
    fpPlatform: "By platform",
    fpPlatforms: "Platforms",
    closeDetailsTitle: "Close (Esc)",
    closeDetailsAria: "Close details",
    closeAddAria: "Close",
    coverAlt: "Cover",
    changeCoverTitle: "Pick a local image or GIF",
    btnChangeCover: "🖼 Change cover",
    btnRemoveCustomCover: "Remove custom",
    lblSource: "Source",
    lblVisibleName: "Display name",
    saveNameTitle: "Save name",
    lblInstallPath: "Install path",
    btnOpenFolder: "📂 Open folder",
    btnChangeGamePath: "✎ Change game path",
    lblLaunchArgs: "Launch arguments",
    saveArgsTitle: "Save arguments",
    argsHint: "Passed to the .exe at launch.",
    lblDiskSize: "Disk size",
    steamDataH: "Steam data",
    lblAchievements: "🏆 Achievements:",
    lblTime: "⏱ Time played:",
    lblLastPlayed: "🕐 Last session:",
    noLocalData: "No local data available.",
    btnRemoveFromLauncher: "Remove from launcher",
    removeTitle: "Take this game out of the launcher (it does not uninstall it)",
    confirmYes: "Yes, remove",
    cancelBtn: "Cancel",
    addGameH: "Add game",
    addNamePh: "Game name",
    lblExe: "Executable (.exe)",
    notSelected: "Not selected",
    btnPickExe: "📂 Pick the game executable",
    addHint: "The display name is filled from the executable name, but you can change it.",
    btnAddConfirm: "Add",
    btnPickCover: "🖼 Pick cover",
    btnRemoveCover: "Remove cover",
    srcOther: "Other",
    srcCustom: "Manual",
    gamesWord: "games",
    matchesSearch: "{n} of {total} match “{q}”",
    removingGame: "Are you sure you want to remove “{name}” from the launcher? It will not be uninstalled: it just stops appearing.",
    removedGame: "“{name}” removed from the launcher.",
    removeErr: "Failed to remove game: {err}",
    launching: "Launching “{name}”…",
    browserPlay: "(browser) Launching is only available inside Tauri.",
    coverUpdated: "Cover updated for “{name}”.",
    coverSaveErr: "Failed to save cover: {err}",
    coverRemoved: "Custom cover removed.",
    coverRemoveErr: "Failed to remove cover: {err}",
    renameErr: "Rename failed: {err}",
    argsSaved: "Arguments saved for “{name}”.",
    argsSaveErr: "Failed to save arguments: {err}",
    pathUpdated: "Path updated: “{name}”.",
    pathChangeErr: "Failed to change path: {err}",
    pickerErr: "Could not open the file picker: {err}",
    imgReadErr: "Could not read the image.",
    fmtErr: "Unsupported format. Use PNG, JPG, GIF or WebP.",
    addedGame: "“{name}” added to the launcher.",
    alreadyIn: "“{name}” was already in the launcher.",
    alreadyNamed: "That executable is already in the launcher as “{existing}”.",
    addErr: "Failed to add: {err}",
    // First-run welcome (only after installing).
    welcomeH: "Thanks for installing Cardynox Launcher!",
    welcomeBody:
      "You can customize it to your taste from Settings: size, color, opacity, language and more. We recommend setting up covers with SteamGridDB (\"Open settings\" → SteamGridDB section) to get all cover images.",
    welcomeSettings: "Open settings",
  },
  pt: {
    dragTitle: "Arrastar a janela",
    filterTitle: "Ordenar e filtrar por plataforma",
    filterAria: "Ordenar e filtrar jogos",
    searchPh: "Buscar jogos…",
    clearSearchTitle: "Limpar busca",
    clearSearchAria: "Limpar o texto do buscador",
    carouselAria: "Carrossel de jogos",
    navPrevTitle: "Jogo anterior",
    navPrevAria: "Ir ao jogo anterior",
    navNextTitle: "Próximo jogo",
    navNextAria: "Ir ao próximo jogo",
    btnDetails: "Detalhes",
    btnPlay: "Jogar",
    btnAdd: "Adicionar",
    addTitle: "Adicionar um jogo manualmente",
    loading: "Carregando…",
    saving: "Salvando…",
    noResults: "Sem resultados",
    fpSort: "Ordenar",
    fpAlpha: "Alfabética",
    fpPlatform: "Por plataforma",
    fpPlatforms: "Plataformas",
    closeDetailsTitle: "Fechar (Esc)",
    closeDetailsAria: "Fechar detalhes",
    closeAddAria: "Fechar",
    coverAlt: "Capa",
    changeCoverTitle: "Escolher imagem ou GIF local",
    btnChangeCover: "🖼 Trocar capa",
    btnRemoveCustomCover: "Remover personalizada",
    lblSource: "Origem",
    lblVisibleName: "Nome visível",
    saveNameTitle: "Salvar nome",
    lblInstallPath: "Caminho de instalação",
    btnOpenFolder: "📂 Abrir pasta",
    btnChangeGamePath: "✎ Alterar caminho do jogo",
    lblLaunchArgs: "Argumentos de inicialização",
    saveArgsTitle: "Salvar argumentos",
    argsHint: "São passados ao .exe ao executá-lo.",
    lblDiskSize: "Tamanho em disco",
    steamDataH: "Dados da Steam",
    lblAchievements: "🏆 Conquistas:",
    lblTime: "⏱ Tempo:",
    lblLastPlayed: "🕐 Última sessão:",
    noLocalData: "Sem dados locais disponíveis.",
    btnRemoveFromLauncher: "Remover do launcher",
    removeTitle: "Tirar este jogo do launcher (não o desinstala)",
    confirmYes: "Sim, remover",
    cancelBtn: "Cancelar",
    addGameH: "Adicionar jogo",
    addNamePh: "Nome do jogo",
    lblExe: "Executável (.exe)",
    notSelected: "Não selecionado",
    btnPickExe: "📂 Escolher executável do jogo",
    addHint: "O nome visível é preenchido com o nome do executável, mas você pode alterá-lo.",
    btnAddConfirm: "Adicionar",
    btnPickCover: "🖼 Escolher capa",
    btnRemoveCover: "Remover capa",
    srcOther: "Outros",
    srcCustom: "Manual",
    gamesWord: "jogos",
    matchesSearch: "{n} de {total} correspondem a “{q}”",
    removingGame: "Tem certeza de que deseja remover “{name}” do launcher? Ele não será desinstalado: apenas deixará de aparecer.",
    removedGame: "“{name}” removido do launcher.",
    removeErr: "Erro ao remover o jogo: {err}",
    launching: "Iniciando “{name}”…",
    browserPlay: "(browser) A inicialização está disponível apenas dentro do Tauri.",
    coverUpdated: "Capa atualizada para “{name}”.",
    coverSaveErr: "Erro ao salvar a capa: {err}",
    coverRemoved: "Capa personalizada removida.",
    coverRemoveErr: "Erro ao remover a capa: {err}",
    renameErr: "Erro ao renomear: {err}",
    argsSaved: "Argumentos salvos para “{name}”.",
    argsSaveErr: "Erro ao salvar os argumentos: {err}",
    pathUpdated: "Caminho atualizado: “{name}”.",
    pathChangeErr: "Erro ao alterar o caminho: {err}",
    pickerErr: "Não foi possível abrir o seletor: {err}",
    imgReadErr: "Não foi possível ler a imagem.",
    fmtErr: "Formato não suportado. Use PNG, JPG, GIF ou WebP.",
    addedGame: "“{name}” adicionado ao launcher.",
    alreadyIn: "“{name}” já estava no launcher.",
    alreadyNamed: "Esse executável já está no launcher com o nome “{existing}”.",
    addErr: "Erro ao adicionar: {err}",
    welcomeH: "Obrigado por instalar o Cardynox Launcher!",
    welcomeBody:
      "Você já pode personalizá-lo a seu gosto nas Configurações: tamanho, cor, opacidade, idioma e mais. Recomendamos configurar as capas com SteamGridDB (botão “Abrir Configurações” → seção SteamGridDB) para ter todas as imagens de capa.",
    welcomeSettings: "Abrir Configurações",
  },
  ja: {
    dragTitle: "ウィンドウをドラッグ",
    filterTitle: "プラットフォームで並べ替えと絞り込み",
    filterAria: "ゲームの並べ替えと絞り込み",
    searchPh: "ゲームを検索…",
    clearSearchTitle: "検索を消す",
    clearSearchAria: "検索テキストを消す",
    carouselAria: "ゲームカルーセル",
    navPrevTitle: "前のゲーム",
    navPrevAria: "前のゲームへ移動",
    navNextTitle: "次のゲーム",
    navNextAria: "次のゲームへ移動",
    btnDetails: "詳細",
    btnPlay: "プレイ",
    btnAdd: "追加",
    addTitle: "ゲームを手動で追加",
    loading: "読み込み中…",
    saving: "保存中…",
    noResults: "結果なし",
    fpSort: "並べ替え",
    fpAlpha: "五十音順",
    fpPlatform: "プラットフォーム別",
    fpPlatforms: "プラットフォーム",
    closeDetailsTitle: "閉じる (Esc)",
    closeDetailsAria: "詳細を閉じる",
    closeAddAria: "閉じる",
    coverAlt: "カバー画像",
    changeCoverTitle: "ローカルの画像またはGIFを選ぶ",
    btnChangeCover: "🖼 カバーを変更",
    btnRemoveCustomCover: "カスタムを削除",
    lblSource: "ソース",
    lblVisibleName: "表示名",
    saveNameTitle: "名前を保存",
    lblInstallPath: "インストール先",
    btnOpenFolder: "📂 フォルダを開く",
    btnChangeGamePath: "✎ ゲームのパスを変更",
    lblLaunchArgs: "起動引数",
    saveArgsTitle: "引数を保存",
    argsHint: "実行時に .exe へ渡されます。",
    lblDiskSize: "ディスクサイズ",
    steamDataH: "Steam データ",
    lblAchievements: "🏆 実績:",
    lblTime: "⏱ プレイ時間:",
    lblLastPlayed: "🕐 最終セッション:",
    noLocalData: "ローカルデータがありません。",
    btnRemoveFromLauncher: "ランチャーから削除",
    removeTitle: "このゲームをランチャーから外します（アンインストールはされません）",
    confirmYes: "はい、削除",
    cancelBtn: "キャンセル",
    addGameH: "ゲームを追加",
    addNamePh: "ゲーム名",
    lblExe: "実行ファイル (.exe)",
    notSelected: "未選択",
    btnPickExe: "📂 ゲームの実行ファイルを選ぶ",
    addHint: "表示名は実行ファイル名から補完されますが、変更できます。",
    btnAddConfirm: "追加",
    btnPickCover: "🖼 カバーを選ぶ",
    btnRemoveCover: "カバーを削除",
    srcOther: "その他",
    srcCustom: "手動",
    gamesWord: "ゲーム",
    matchesSearch: "{total} 件中 {n} 件が「{q}」に一致",
    removingGame: "「{name}」をランチャーから外しますか？アンインストールはされず、表示されなくなるだけです。",
    removedGame: "「{name}」をランチャーから外しました。",
    removeErr: "ゲームの削除に失敗：{err}",
    launching: "「{name}」を起動中…",
    browserPlay: "（ブラウザ）起動は Tauri 内でしか利用できません。",
    coverUpdated: "「{name}」のカバーを更新しました。",
    coverSaveErr: "カバーの保存に失敗：{err}",
    coverRemoved: "カスタムカバーを削除しました。",
    coverRemoveErr: "カバーの削除に失敗：{err}",
    renameErr: "名前変更に失敗：{err}",
    argsSaved: "「{name}」の引数を保存しました。",
    argsSaveErr: "引数の保存に失敗：{err}",
    pathUpdated: "パスを更新しました：「{name}」。",
    pathChangeErr: "パス変更に失敗：{err}",
    pickerErr: "ファイル選択を開けませんでした：{err}",
    imgReadErr: "画像を読み取れませんでした。",
    fmtErr: "未対応の形式です。PNG、JPG、GIF、WebP を使ってください。",
    addedGame: "「{name}」をランチャーに追加しました。",
    alreadyIn: "「{name}」はすでにランチャーにありました。",
    alreadyNamed: "その実行ファイルはすでに「{existing}」としてランチャーにあります。",
    addErr: "追加に失敗：{err}",
    welcomeH: "Cardynox Launcher をインストールありがとうございます！",
    welcomeBody:
      "設定から好みに合わせてカスタマイズできます：サイズ、色、不透明度、言語など。カバーは SteamGridDB の設定を推奨します（「設定を開く」→ SteamGridDB セクション）で、すべてのカバー画像が揃います。",
    welcomeSettings: "設定を開く",
  },
  zh: {
    dragTitle: "拖动窗口",
    filterTitle: "按平台排序和筛选",
    filterAria: "排序和筛选游戏",
    searchPh: "搜索游戏…",
    clearSearchTitle: "清除搜索",
    clearSearchAria: "清除搜索框文字",
    carouselAria: "游戏轮播",
    navPrevTitle: "上一个游戏",
    navPrevAria: "转到上一个游戏",
    navNextTitle: "下一个游戏",
    navNextAria: "转到下一个游戏",
    btnDetails: "详情",
    btnPlay: "开始游戏",
    btnAdd: "添加",
    addTitle: "手动添加游戏",
    loading: "加载中…",
    saving: "保存中…",
    noResults: "无结果",
    fpSort: "排序",
    fpAlpha: "按字母顺序",
    fpPlatform: "按平台",
    fpPlatforms: "平台",
    closeDetailsTitle: "关闭 (Esc)",
    closeDetailsAria: "关闭详情",
    closeAddAria: "关闭",
    coverAlt: "封面",
    changeCoverTitle: "选择本地图片或 GIF",
    btnChangeCover: "🖼 更换封面",
    btnRemoveCustomCover: "移除自定义",
    lblSource: "来源",
    lblVisibleName: "显示名称",
    saveNameTitle: "保存名称",
    lblInstallPath: "安装路径",
    btnOpenFolder: "📂 打开文件夹",
    btnChangeGamePath: "✎ 更改游戏路径",
    lblLaunchArgs: "启动参数",
    saveArgsTitle: "保存参数",
    argsHint: "启动时会传给 .exe。",
    lblDiskSize: "磁盘大小",
    steamDataH: "Steam 数据",
    lblAchievements: "🏆 成就：",
    lblTime: "⏱ 时长：",
    lblLastPlayed: "🕐 上次会话：",
    noLocalData: "没有可用的本地数据。",
    btnRemoveFromLauncher: "从启动器移除",
    removeTitle: "将此游戏从启动器中移除（不会卸载）",
    confirmYes: "是，移除",
    cancelBtn: "取消",
    addGameH: "添加游戏",
    addNamePh: "游戏名称",
    lblExe: "可执行文件 (.exe)",
    notSelected: "未选择",
    btnPickExe: "📂 选择游戏可执行文件",
    addHint: "显示名称会根据可执行文件名自动填写，但可以修改。",
    btnAddConfirm: "添加",
    btnPickCover: "🖼 选择封面",
    btnRemoveCover: "移除封面",
    srcOther: "其他",
    srcCustom: "手动",
    gamesWord: "个游戏",
    matchesSearch: "{total} 个中有 {n} 个匹配“{q}”",
    removingGame: "确定要将“{name}”从启动器中移除吗？不会卸载，只是不再显示。",
    removedGame: "已将“{name}”从启动器中移除。",
    removeErr: "移除游戏失败：{err}",
    launching: "正在启动“{name}”…",
    browserPlay: "（浏览器）启动功能仅在 Tauri 内可用。",
    coverUpdated: "已更新“{name}”的封面。",
    coverSaveErr: "保存封面失败：{err}",
    coverRemoved: "已移除自定义封面。",
    coverRemoveErr: "移除封面失败：{err}",
    renameErr: "重命名失败：{err}",
    argsSaved: "已保存“{name}”的参数。",
    argsSaveErr: "保存参数失败：{err}",
    pathUpdated: "路径已更新：“{name}”。",
    pathChangeErr: "更改路径失败：{err}",
    pickerErr: "无法打开选择器：{err}",
    imgReadErr: "无法读取图片。",
    fmtErr: "不支持的格式。请使用 PNG、JPG、GIF 或 WebP。",
    addedGame: "已将“{name}”添加到启动器。",
    alreadyIn: "“{name}”已在启动器中。",
    alreadyNamed: "该可执行文件已在启动器中，名称为“{existing}”。",
    addErr: "添加失败：{err}",
    welcomeH: "感谢您安装 Cardynox Launcher！",
    welcomeBody:
      "您可以在设置中按喜好自定义：大小、颜色、不透明度、语言等。建议配置 SteamGridDB 封面（点击“打开设置”→ SteamGridDB 部分），以获取所有封面图片。",
    welcomeSettings: "打开设置",
  },
};

let lang = "es"; // idioma actual (persistido por la bandeja en config.lang)

function t(key) {
  const d = I18N[lang] || I18N.es;
  return key in d ? d[key] : key;
}

/** Traduce una plantilla con placeholders {name} / {err} / {n} / {total} / {q}. */
function tf(template, vars) {
  let s = t(template);
  for (const [k, v] of Object.entries(vars)) s = s.split("{" + k + "}").join(String(v));
  return s;
}

/** Traducción de display de un label canónico de origen. Steam/Epic/GOG… no cambian. */
function displaySource(label) {
  if (label === "Otros") return t("srcOther");
  if (label === "Manual") return t("srcCustom");
  return label;
}

/** Aplica el idioma: estáticos vía data-i18n* + contenido dinámico. */
function applyLang(l) {
  lang = I18N[l] ? l : "es";
  document.documentElement.lang = lang;
  for (const el of document.querySelectorAll("[data-i18n]")) el.textContent = t(el.dataset.i18n);
  for (const el of document.querySelectorAll("[data-i18n-ph]")) el.placeholder = t(el.dataset.i18nPh);
  for (const el of document.querySelectorAll("[data-i18n-title]")) el.title = t(el.dataset.i18nTitle);
  for (const el of document.querySelectorAll("[data-i18n-aria]")) el.setAttribute("aria-label", t(el.dataset.i18nAria));
  for (const el of document.querySelectorAll("[data-i18n-alt]")) el.alt = t(el.dataset.i18nAlt);
  refreshDynamicText();
}

/** Re-renderiza el contenido dinámico (footer, nombre activo, labels de las
    tarjetas y paneles/overlays abiertos) en el idioma actual. */
function refreshDynamicText() {
  if (searchInput.value.trim()) updateSearchStatus();
  else setStatus(baseStatus(), false);
  const current = filtered[active];
  activeName.textContent = current ? current.name : t("noResults");
  // Label de origen al pie de cada portada.
  for (const [id, card] of cardEls) {
    const g = games.find((x) => x.id === id);
    if (!g) continue;
    card.querySelector(".card-src").textContent = displaySource(sourceLabel(g));
  }
  // Si el panel de filtro está abierto → redesenha los checkboxes traducidos.
  const p = document.getElementById("filter-panel");
  if (p && !p.hidden) renderPlatformChecks();
  // Si Detalles está abierto → origen + confirmación inline (si se muestra).
  if (detailsGame && !document.getElementById("details-overlay").hidden) {
    const srcEl = document.getElementById("dt-source");
    if (srcEl) srcEl.textContent = displaySource(sourceLabel(detailsGame));
    if (!document.getElementById("dt-remove-confirm").hidden) showRemoveConfirm();
  }
  // Si Agregar está abierto → restaura la ruta elegida (si hay).
  if (!document.getElementById("add-overlay").hidden) {
    document.getElementById("add-path").textContent = addExe || t("notSelected");
  }
}

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------

function artUrl(appId, attempt) {
  const base = "https://cdn.cloudflare.steamstatic.com/steam/apps/" + appId;
  return attempt === 0
    ? base + "/library_600x900.jpg" // vertical 600x900 (como el cliente de Steam)
    : base + "/capsule_616x353.jpg"; // fallback horizontal
}

/** Arte por defecto de un juego (sin portada custom): Steam CDN vertical,
    o null si no hay nada (usar iniciales). */
function defaultArt(game) {
  if (game.appId) return artUrl(game.appId, 0);
  const a = autoCovers.get(game.id);
  if (a) return a.kind === "steam" ? artUrl(a.appId, 0) : a.url;
  return null;
}

function initials(name) {
  return name
    .split(/\s+/)
    .filter((w) => /\p{L}/u.test(w))
    .slice(0, 2)
    .map((w) => [...w][0].toUpperCase())
    .join("");
}

/** Etiqueta legible de origen: Steam / Epic / GOG / … / Otros.
    "Folder", "registry" y cualquier fuente no reconocida → "Otros". */
function sourceLabel(game) {
  const s = (game.source || "").toLowerCase();
  if (s === "steam" || s === "demo") return "Steam";
  if (!game.source || s === "folder" || s === "registry") return "Otros";
  if (s === "manual") return "Manual"; // agregado a mano desde el botón “Agregar”.
  return game.source; // Epic, GOG, EA, Ubisoft, Battle.net, Rockstar, Heroic, Xbox
}

/** ¿El juego es editable en Detalles (cambiar .exe + argumentos)?
    "Otros" y "Manual": sí (el usuario controla el ejecutable). El resto no. */
function isEditable(game) {
  const s = sourceLabel(game);
  return s === "Otros" || s === "Manual";
}

function baseStatus() {
  // Desglose por origen: Steam, Epic, GOG, Battle.net, Otros, etc.
  const counts = {};
  for (const g of games) {
    const key = sourceLabel(g);
    counts[key] = (counts[key] || 0) + 1;
  }
  const parts = Object.entries(counts).map(([src, n]) => `${n} ${displaySource(src)}`);
  return `${games.length} ${t("gamesWord")} · ${parts.join(" · ")}`;
}

function setStatus(text, flash, ms) {
  if (statusTimer) clearTimeout(statusTimer);
  statusEl.textContent = text;
  statusEl.classList.toggle("flash", !!flash);
  if (flash) statusTimer = setTimeout(() => setStatus(baseStatus(), false), ms || 2600);
}

// ---------------------------------------------------------------------------
// Config de gadget (opacidad / tamaño) — persistida en Rust
// ---------------------------------------------------------------------------

const BASE_W = 620; // ancho del diseño base (tamaño "Mediano")

/** Escala toda la UI con CSS zoom: el ancho de la ventana manda.
    En WebView2 (Chromium) `zoom` escala layout, transform y fuentes
    sin tocar ninguna regla de CSS. */
function applyUiScale() {
  const u = Math.max(0.3, window.innerWidth / BASE_W);
  document.documentElement.style.zoom = u.toFixed(4);
  // El título es un canal de debug/test del gadget (frameless + skipTaskbar:
  // el usuario no lo ve en ninguna parte).
  document.title = `Cardynox Launcher | z=${u.toFixed(2)}`;
}

/** Opacidad del gadget en porcentaje (pasos 20..100 desde la bandeja).
    Solo afecta fondos/bordes/sombras via --fade; el texto y las imágenes
    de portada se mantienen a opacidad completa. */
function applyOpacity(pct) {
  const v = Math.min(100, Math.max(5, Number(pct) || 100));
  document.documentElement.style.setProperty('--fade', String(v / 100));
}

/** Fondo luminoso (Ajustes → Apariencia): enciende/apaga la capa #glow,
    una luz de acento + base oscura detrás del gadget. Default OFF. */
function applyGlow(on) {
  document.body.classList.toggle("glow-on", !!on);
  // El carrusel lee glow-on para atenuar (o no) las portadas laterales:
  // re-colocarlas para que el cambio se vea al instante.
  if (typeof layout === "function") layout();
}

/** Colores de acento del gadget (nombre → triple RGB), mismos 10 que el
    submenú Color de la bandeja. Solo se setea --accent-rgb; todo lo demás
    (--accent, bordes, sombras, glows) deriva de esa variable en styles.css.
    Violeta = valor original del diseño. */
const ACCENTS = {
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

/** Cambia el acento del gadget en vivo. Nombre desconocido → no-op. */
function applyAccent(name) {
  const rgb = ACCENTS[name];
  if (!rgb) return;
  document.documentElement.style.setProperty("--accent-rgb", rgb);
}

/** Elementos de UI ocultables desde la bandeja (submenú "Ocultar UI").
    MISMO ORDEN que HIDDEN_UI_NAMES en lib.rs. display:none se restaura con "".
    [0] manija de arrastre, [1] botón filtro, [2] botones inferiores,
    [3] conteo de juegos (footer), [4] flechas de navegación prev/next. */
const HIDEABLE = ["#drag-handle", "#btn-filter", ".actions", "#status", ".stage-nav"];

/** Muestra u oculta un elemento del gadget (puede ser más de uno, p. ej.
    .stage-nav afecta a ambas flechas). idx fuera de rango → no-op. */
function applyUiHidden(idx, hidden) {
  const sel = HIDEABLE[idx];
  if (!sel) return;
  document.querySelectorAll(sel).forEach((el) => { el.style.display = hidden ? "none" : ""; });
}

/** Aplica el estado persistido de todos los elementos (arranque). */
function applyAllUiHidden(list) {
  (list || []).forEach((hidden, idx) => applyUiHidden(idx, !!hidden));
}

/** Carga la config persistida (opacidad) y se suscribe a cambios en vivo.
    El tamaño no necesita IPC: llega solo por el evento de resize de la ventana. */
function initGadgetConfig() {
  initWelcomeButtons();
  if (!invoke) return;
  window.addEventListener("resize", applyUiScale);
  invoke("get_gadget_config")
    .then((cfg) => {
      applyOpacity(cfg.opacity);
      applyAccent(cfg.accent);
      applyGlow(cfg.glow_bg);
      applyAllUiHidden(cfg.hidden_ui);
      applyLang(cfg.lang || "es");
      setAutoAnimate(cfg.auto_animate); // arranca la animación si estaba activa
      // 1era vez después de instalar: Rust dejó pendiente la bienvenida
      // (el archivo de config no existía). Se consume para mostrarla una sola
      // vez, aunque la página recargue después.
      invoke("consume_first_run")
        .then((pending) => {
          if (pending) showWelcome();
        })
        .catch(() => {});
    })
    .catch((err) => console.error("get_gadget_config falló:", err));
  tauri.event.listen("cardynox:set-opacity", (e) => applyOpacity(e.payload));
  tauri.event.listen("cardynox:set-accent", (e) => applyAccent(e.payload));
  // Toggle "Fondo luminoso" desde Ajustes (payload: boolean).
  tauri.event.listen("cardynox:set-glow-bg", (e) => applyGlow(e.payload));
  // Payload del toggle de la bandeja: [índice, oculto].
  tauri.event.listen("cardynox:set-ui-hidden", (e) => applyUiHidden(e.payload[0], e.payload[1]));
  // Cambio de idioma desde el submenú "Idioma" de la bandeja (payload: "es"|"en").
  tauri.event.listen("cardynox:set-lang", (e) => applyLang(e.payload));
  // Toggle "Animar Portadas" desde la bandeja (payload: boolean).
  tauri.event.listen("cardynox:set-auto-animate", (e) => setAutoAnimate(e.payload));
}

/** Muestra el overlay de bienvenida (solo 1era vez después de instalar). */
function showWelcome() {
  const ov = document.getElementById("welcome-overlay");
  if (ov) ov.hidden = false;
}

/** Conecta el botón único de la bienvenida: abre Ajustes y cierra el cartel. */
function initWelcomeButtons() {
  const open = document.getElementById("welcome-settings");
  if (open) {
    open.addEventListener("click", () => {
      // El cartel de bienvenida se cierra solo al ir a Ajustes.
      const ov = document.getElementById("welcome-overlay");
      if (ov) ov.hidden = true;
      if (invoke) invoke("open_settings_window").catch(() => {});
    });
  }
}

/** Resuelve portadas automáticas para juegos no-Steam que aún no la tienen.
    Corre en segundo plano: primero muestra iniciales y repinta al resolver. */
function requestAutoCovers() {
  if (!invoke) return;
  const needs = games.filter(
    (g) => !g.appId && !customCovers.has(g.appId || g.id) && !autoCovers.has(g.id)
  );
  if (!needs.length) return;
  invoke("resolve_covers", { requests: needs.map((g) => ({ id: g.id, name: g.name })) })
    .then((res) => {
      for (const [id, c] of Object.entries(res)) autoCovers.set(id, c);
      layout(); // re-evalúa el arte de las tarjetas cercanas
      if (detailsGame) showDetails(); // refresca el overlay si está abierto
    })
    .catch((err) => console.warn("resolve_covers falló:", err));
}

// Fallback para juegos de Steam cuyo CDN vertical/horizontal falló (p. ej. Metal Gear):
// pide a SGDB la carátula por appid y pinta la tarjeta en vivo (no toca lazyLoadArt,
// que ya tiene artQueued=1). Una sola vez por juego por sesión (steamCoverTried).
async function requestSteamFallbackCover(game, card) {
  if (!invoke) { card.classList.add("no-art"); return; }
  try {
    const res = await invoke("resolve_covers", {
      requests: [{ id: game.id, name: game.name, app_id: game.appId }],
    });
    const cover = res && res[game.id];
    const img = card.querySelector("img.art");
    if (cover && cover.kind === "url" && img) {
      autoCovers.set(game.id, cover); // coherente en re-layout y en Detalles
      delete card.dataset.artTried;   // no re-intentar CDN
      card.classList.remove("no-art");
      img.src = cover.url;
      img.onerror = () => { card.classList.add("no-art"); img.removeAttribute("src"); };
      if (detailsGame && detailsGame.id === game.id) showDetails();
    } else {
      card.classList.add("no-art");
      if (img) img.removeAttribute("src");
    }
  } catch (err) {
    card.classList.add("no-art");
    console.warn("fallback SGDB falló para", game.name, ":", err);
  }
}

// ---------------------------------------------------------------------------
// Construcción de tarjetas
// ---------------------------------------------------------------------------

function buildCards() {
  stage.querySelectorAll(".card").forEach((el) => el.remove());
  cardEls.clear();

  for (const game of games) {
    const card = document.createElement("article");
    card.className = "card";
    card.dataset.id = game.id;
    card.title = game.name;

    const img = document.createElement("img");
    img.className = "art";
    img.alt = "";
    img.draggable = false;
    // Paneo guardado en Detalles → mismo recorte en la tarjeta (mismo ratio 0.7
    // en ambos marcos: la fracción 0..1 mapea a la misma vista en las dos cajas).
    img.addEventListener("load", () => { applyCardPan(game, card); });
    img.addEventListener("error", () => {
      const appId = game.appId || card.dataset.steamAppId;
      if (appId && !card.dataset.artTried) {
        card.dataset.artTried = "1";
        img.src = artUrl(appId, 1); // fallback horizontal (Steam / auto-Steam)
      } else if (game.appId && !steamCoverTried.has(game.id)) {
        // CDN vertical Y horizontal fallaron (p. ej. Metal Gear): intentar SGDB por appid.
        steamCoverTried.add(game.id);
        requestSteamFallbackCover(game, card);
      } else {
        card.classList.add("no-art");
        img.removeAttribute("src");
      }
    });

    const sheen = document.createElement("div");
    sheen.className = "sheen";

    const fallback = document.createElement("div");
    fallback.className = "fallback";
    fallback.innerHTML = `<span>${initials(game.name) || "?"}</span>`;

    // Etiqueta chica de origen (Steam/Epic/…/Otros) al pie de la portada.
    const srcEl = document.createElement("div");
    srcEl.className = "card-src";
    srcEl.textContent = displaySource(sourceLabel(game));

    card.append(img, fallback, sheen, srcEl);

    // Sin arte posible (no-Steam y sin portada custom) → iniciales directas.
    const artKey = game.appId || game.id;
    if (!game.appId && !customCovers.has(artKey)) {
      card.classList.add("no-art");
    }

    card.addEventListener("click", () => {
      autoAnimatePause(); // tocar una portada detiene la animación automática
      const idx = filtered.findIndex((g) => g.id === game.id);
      if (idx !== -1 && idx !== active) setActive(idx);
      else if (game.id === filtered[active]?.id) playActive();
    });

    stage.prepend(card); // las tarjetas van debajo de #active-name y .actions
    cardEls.set(game.id, card);
  }
}

/** Carga el arte de forma perezosa: solo tarjetas cercanas al centro.
    Jerarquía: portada personalizada → CDN Steam → iniciales. */
function lazyLoadArt(game, card, dist) {
  if (dist > 2 || card.dataset.artQueued) return;
  const key = game.appId || game.id; // clave para portadas personalizadas
  const img = card.querySelector("img.art");

  // Jerarquía: custom → auto (storesearch/SGDB) → Steam(appId) → iniciales.
  let src = null;
  let steamAppId = null; // habilita el fallback vertical→horizontal en <img error>
  if (customCovers.has(key)) {
    src = customCovers.get(key);
  } else {
    const a = autoCovers.get(game.id);
    if (a) {
      if (a.kind === "steam") { steamAppId = a.appId; src = artUrl(a.appId, 0); }
      else { src = a.url; }
    } else if (game.appId) {
      steamAppId = game.appId;
      src = artUrl(game.appId, 0);
    }
  }

  // Sin arte aún (no-Steam sin auto-cover resuelto) → iniciales, reintentable.
  if (!src) { card.classList.add("no-art"); return; }

  card.dataset.artQueued = "1";
  card.dataset.steamAppId = steamAppId || "";
  card.classList.remove("no-art");
  img.src = src;
  // Imagen ya cacheada: el evento load puede no re-dispararse → aplicar ya.
  if (img.complete && img.naturalWidth) applyCardPan(game, card);
}

// ---------------------------------------------------------------------------
// Carrusel
// ---------------------------------------------------------------------------

/** Posición en px de una tarjeta a `x` unidades de tarjeta del centro (continuo, con
 *  signo). Usa la MISMA curva no uniforme que la vista estática: 0→0, 1→130, 2→218,
 *  3→275, y más allá extrapolación suave (casi invisible). Simétrica para x<0.
 *  Al usar la misma curva para estático y animado, la transición entre ambos modos
 *  no produce saltos. */
function slotPos(x) {
  const ax = Math.abs(x);
  let p;
  if (ax <= 1) p = 130 * ax;
  else if (ax <= 2) p = 130 + 88 * (ax - 1);
  else if (ax <= 3) p = 218 + 57 * (ax - 2);
  else p = 275 + 30 * (ax - 3);
  return (x < 0 ? -1 : 1) * p;
}

/** Coloca las tarjetas del carrusel.
 *  @param scrollSlot posición continua del centro del carrusel en unidades de tarjeta.
 *    - Modo estático: no se pasa (undefined) → usa `active` (entero). Posiciones
 *      discretas originales (0, 130, 218, 275). Vista idéntica a siempre.
 *    - Modo animado: se pasa `autoScrollPos / CARD_WIDTH` (continuo). Las tarjetas
 *      se mueven suavemente por la curva sin saltos (carrusel infinito). */
function layout(scrollSlot) {
  const N = filtered.length;
  const slot = (scrollSlot === undefined) ? active : scrollSlot;
  const visible = new Set();

  filtered.forEach((game, idx) => {
    visible.add(game.id);
    const card = cardEls.get(game.id);
    if (!card) return;

    // Distancia continua de la tarjeta al centro del carrusel, con wraparound a N.
    let x = idx - slot;
    if (N > 0) {
      x = ((x % N) + N) % N; // a [0, N)
      if (x > N / 2) x -= N; // a [-N/2, N/2)
    }
    const continuousOff = slotPos(x);
    const continuousA = Math.abs(continuousOff);
    const continuousSign = Math.sign(continuousOff) || 1;

    // Interpolar scale y rotación basados en la distancia continua (px).
    let scale, rot, opacity, z;
    if (continuousA < 130) {
      // Entre centro y primera posición lateral
      const t = continuousA / 130; // 0..1
      scale = 1 - t * 0.18; // 1..0.82
      rot = continuousSign * t * 18; // 0..18
      opacity = 1 - t * 0.25; // 1..0.75
      z = 30;
    } else if (continuousA < 218) {
      // Entre primera y segunda posición lateral
      const t = (continuousA - 130) / 88; // 0..1
      scale = 0.82 - t * 0.16; // 0.82..0.66
      rot = continuousSign * (18 + t * 8); // 18..26
      opacity = 0.75 - t * 0.37; // 0.75..0.38
      z = 20;
    } else if (continuousA < 275) {
      // Entre segunda y tercera posición lateral (casi transparente)
      const t = (continuousA - 218) / 57; // 0..1
      scale = 0.66 - t * 0.06; // 0.66..0.6
      rot = continuousSign * (26 + t * 4); // 26..30
      opacity = 0.38 - t * 0.38; // 0.38..0
      z = 10;
    } else {
      // Más allá de la tercera posición lateral (invisible)
      scale = 0.6;
      rot = continuousSign * 30;
      opacity = 0;
      z = 1;
    }

    // Nota: NO se aplica un "fade al borde del wrap". El wrap (±N/2) ya cae más
    // allá del rango visible (275px = 3 unidades) cuando N >= 6, así que la
    // tarjeta que hace wrap ya está a opacidad 0 y el salto no se ve. Con pocos
    // resultados (búsqueda, N chico) un fade extra haría que la central quede
    // media transparente o que la 2ª portada desaparezca → se muestra todo a su
    // opacidad base.

    // La tarjeta "activa" (resaltada, clicable) es la más cercana al centro.
    const isActive = Math.abs(x) < 0.5;
    if (isActive) {
      card.classList.add("active");
      card.style.pointerEvents = "auto";
    } else {
      card.classList.remove("active");
      card.style.pointerEvents = continuousA > 240 ? "none" : "auto";
    }

    card.style.transform = `translateX(${continuousOff}px) scale(calc(${scale} * var(--hs, 1))) rotateY(${rot}deg)`;
    // Con el fondo luminoso prendido la UI va SIN transparencia: las
    // portadas laterales no se atenúan. Las que caen más allá de la
    // tercera posición (opacity 0) siguen ocultas, como siempre.
    const solid = document.body.classList.contains("glow-on");
    card.style.opacity = solid && opacity > 0 ? "1" : String(opacity);
    card.style.zIndex = String(z);

    lazyLoadArt(game, card, Math.abs(x));
    // Si el juego tiene paneo guardado, re-aplicarlo: el offset en px depende del
    // tamaño del marco (cambia con el preset de tamaño y al re-escalar la UI).
    if (coverPans.has(game.appId || game.id)) applyCardPan(game, card);
  });

  // Oculta tarjetas fuera del filtro actual.
  for (const [id, card] of cardEls) {
    if (!visible.has(id)) {
      card.classList.remove("active");
      card.style.opacity = "0";
      card.style.pointerEvents = "none";
      card.style.zIndex = "0";
    }
  }

  const current = filtered[active];
  activeName.textContent = current ? current.name : t("noResults");
  document.getElementById("btn-play").disabled = !current;
  // Flechas prev/next: solo navegan si hay 2+ juegos (con 0/1 no tiene sentido).
  const navDisabled = filtered.length < 2;
  if (navPrev) navPrev.disabled = navDisabled;
  if (navNext) navNext.disabled = navDisabled;
}

function setActive(idx) {
  if (!filtered.length) return;
  active = ((idx % filtered.length) + filtered.length) % filtered.length; // wrap
  // Si la animación está activa (aunque pausada), resincronizar la posición de
  // scroll al índice activo para que al reanudar no salte de vuelta.
  if (autoAnimate) autoScrollPos = active * AUTO_ANIMATE_CARD_WIDTH;
  layout();
  updateSearchStatus();
}

function step(dir) {
  const now = Date.now();
  if (now < wheelLockUntil) return; // evita saltos en cadena con la rueda
  wheelLockUntil = now + 260;
  setActive(active + dir);
}

// ---------------------------------------------------------------------------
// Animación automática de portadas (toggle "Animar Portadas" en la bandeja).
// Carrusel circular continuo: las tarjetas se mueven en un círculo sin saltos.
// Usa un scrollPos continuo que determina la posición de cada tarjeta.
// No afecta la navegación manual. Se PAUSA al interactuar, REANUDA tras 6s.
// ---------------------------------------------------------------------------
const AUTO_ANIMATE_SPEED = 0.15; // px por frame (~9 px/s a 60fps, muy lento)
const AUTO_ANIMATE_CARD_WIDTH = 130; // ancho entre centros de tarjetas
const AUTO_ANIMATE_RESUME_MS = 6000; // reintenta tras 6 s sin interacción
let autoAnimate = false; // estado desde la bandeja (persistido)
let autoRafId = null; // rAF activo del auto-avance
let autoScrollPos = 0; // posición de scroll continua (no se resetea)
let autoResumeAt = 0; // hasta qué timestamp queda pausada

function setAutoAnimate(on) {
  autoAnimate = !!on;
  if (autoAnimate) startAutoAnimate(); else stopAutoAnimate();
}

function startAutoAnimate() {
  if (autoRafId != null) return;
  // Iniciar el scrollPos en la posición actual del índice activo
  autoScrollPos = active * AUTO_ANIMATE_CARD_WIDTH;
  const loop = (ts) => {
    if (autoAnimate && filtered.length > 1 && ts >= autoResumeAt) {
      autoScrollPos += AUTO_ANIMATE_SPEED;
      // Determinar qué tarjeta está en el centro (la más cercana al scrollPos)
      const centerIdx = Math.round(autoScrollPos / AUTO_ANIMATE_CARD_WIDTH) % filtered.length;
      if (centerIdx !== active) {
        active = centerIdx;
        // Actualizar el nombre activo y el botón play
        const current = filtered[active];
        activeName.textContent = current ? current.name : t("noResults");
        document.getElementById("btn-play").disabled = !current;
      }
      // Posición continua del centro en unidades de tarjeta para el layout.
      // Es continua (no discreta) → las tarjetas se mueven sin saltos.
      const scrollSlot = autoScrollPos / AUTO_ANIMATE_CARD_WIDTH;
      layout(scrollSlot);
    }
    autoRafId = requestAnimationFrame(loop);
  };
  autoRafId = requestAnimationFrame(loop);
}

function stopAutoAnimate() {
  if (autoRafId != null) { cancelAnimationFrame(autoRafId); autoRafId = null; }
  layout(); // vuelve al modo estático (usa `active`, posiciones originales)
}

/** Pausa temporal: el usuario tocó algo (click en portada o búsqueda). */
function autoAnimatePause() {
  if (!autoAnimate) return;
  autoResumeAt = performance.now() + AUTO_ANIMATE_RESUME_MS;
}

// ---------------------------------------------------------------------------
// Buscador
// ---------------------------------------------------------------------------

// Orden fijo de plataformas para el modo "por plataforma": Steam primero,
// luego las conocidas, y Manual / "Otros" al final. El resto entra alfab.
const KNOWN_PLATFORMS = ["Epic", "GOG", "EA", "Ubisoft", "Battle.net", "Rockstar", "Heroic", "Xbox"];

function platformRank(label) {
  if (label === "Steam") return 0;
  const i = KNOWN_PLATFORMS.indexOf(label);
  if (i !== -1) return 1 + i;
  if (label === "Manual") return 98;
  return 99; // "Otros" y fuentes no reconocidas van al final.
}

function byName(a, b) {
  return a.name.localeCompare(b.name, "es", { sensitivity: "base" });
}

// Lista visible: aplica plataformas ocultas + texto del buscador, y ordena
// segun `sortMode` ("name" | "platform").
function computeFiltered() {
  const q = searchInput.value.trim().toLowerCase();
  let list = games.filter((g) => !hiddenPlatforms.has(sourceLabel(g)));
  if (q) list = list.filter((g) => g.name.toLowerCase().includes(q));
  if (sortMode === "name") return [...list].sort(byName);
  return [...list].sort((a, b) => {
    const ra = platformRank(sourceLabel(a));
    const rb = platformRank(sourceLabel(b));
    return ra !== rb ? ra - rb : byName(a, b);
  });
}

function applyFilter() {
  const prevId = filtered[active] ? filtered[active].id : null; // juego centrado antes
  filtered = computeFiltered();
  if (prevId) {
    const idx = filtered.findIndex((g) => g.id === prevId);
    active = idx >= 0 ? idx : Math.min(active, filtered.length - 1);
  } else {
    active = 0;
  }
  if (active < 0 || active >= filtered.length) active = Math.max(0, filtered.length - 1);
  layout();
  updateSearchStatus();
  updateSearchClear(); // sync: la cruz aparece solo si hay texto en el buscador
}

/** Muestra/oculta la cruz del buscador según si hay texto escrito. */
function updateSearchClear() {
  const hasText = searchInput.value.trim().length > 0;
  searchClear.hidden = !hasText;
  searchWrap.classList.toggle("has-text", hasText);
}

// Genera los checkboxes de plataforma segun las presentes en `games` (+conteo).
// Se re-renderiza al abrir el panel y tras cada cambio de checkbox.
function renderPlatformChecks() {
  const host = document.getElementById("fp-platforms");
  if (!host) return;
  const counts = {};
  for (const g of games) {
    const l = sourceLabel(g);
    counts[l] = (counts[l] || 0) + 1;
  }
  const labels = Object.keys(counts).sort((a, b) =>
    platformRank(a) - platformRank(b) || a.localeCompare(b, "es", { sensitivity: "base" })
  );
  host.innerHTML = "";
  for (const l of labels) {
    const row = document.createElement("label");
    row.className = "fp-check";
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = !hiddenPlatforms.has(l);
    cb.addEventListener("change", () => {
      if (cb.checked) hiddenPlatforms.delete(l); else hiddenPlatforms.add(l);
      applyFilter();
    });
    const name = document.createElement("span");
    name.textContent = displaySource(l);
    const cnt = document.createElement("span");
    cnt.className = "fp-count";
    cnt.textContent = String(counts[l]);
    row.append(cb, name, cnt);
    host.appendChild(row);
  }
}

function openFilterPanel() {
  renderPlatformChecks();
  document.querySelectorAll('#filter-panel input[name="sortmode"]').forEach((r) => {
    r.checked = (r.value === sortMode);
  });
  const p = document.getElementById("filter-panel");
  // El boton ya no esta en el borde derecho: alinear el panel debajo del boton.
  const rect = document.getElementById("btn-filter").getBoundingClientRect();
  p.style.right = Math.max(6, window.innerWidth - rect.right) + "px";
  p.hidden = false;
  document.getElementById("btn-filter").classList.add("active");
}

function closeFilterPanel() {
  const p = document.getElementById("filter-panel");
  if (!p || p.hidden) return;
  p.hidden = true;
  document.getElementById("btn-filter").classList.remove("active");
}

function updateSearchStatus() {
  const q = searchInput.value.trim();
  if (!q) { setStatus(baseStatus(), false); return; }
  setStatus(tf("matchesSearch", { n: filtered.length, total: games.length, q }), filtered.length > 0);
}

// ---------------------------------------------------------------------------
// Eventos
// ---------------------------------------------------------------------------

function bindEvents() {
  // Rueda del mouse: avanza/retrocede el carrusel.
  // La rueda se binda a `document` (no a `stage`) para que el carrusel navegue
  // incluso con el cursor sobre el boton "Jugar" centrado, que es hijo de #app.
  document.addEventListener("wheel", (e) => {
    // Con un overlay abierto la rueda no debe mover el carrusel.
    if (!document.getElementById("details-overlay").hidden ||
        !document.getElementById("add-overlay").hidden) return;
    e.preventDefault();
    const dir = Math.abs(e.deltaY) > 8 ? Math.sign(e.deltaY) : 0;
    if (dir !== 0) {
      autoAnimatePause();
      step(dir);
    }
  }, { passive: false });

  // Buscador en vivo. Escribir pausa la animación automática (es una búsqueda).
  let searchIdleTimer = null;
  const SEARCH_IDLE_MS = 30000; // 30 segundos sin actividad → limpiar búsqueda
  function resetSearchIdle() {
    if (searchIdleTimer) clearTimeout(searchIdleTimer);
    searchIdleTimer = setTimeout(() => {
      if (searchInput.value.trim()) {
        searchInput.value = "";
        applyFilter();
        autoAnimatePause();
      }
    }, SEARCH_IDLE_MS);
  }
  searchInput.addEventListener("input", () => {
    applyFilter();
    autoAnimatePause();
    resetSearchIdle();
  });
  searchInput.addEventListener("focus", resetSearchIdle);
  searchInput.addEventListener("click", resetSearchIdle);
  // Cruz para limpiar la búsqueda: borra el texto y re-filtra (vuelve a mostrar todos).
  searchClear.addEventListener("click", () => clearSearch(true));

  // Flechas prev/next del carrusel: navegan 1 tarjeta. Reutilizan step(), que
  // aplica el mismo throttle (260 ms) que la rueda → no hay saltos en cadena.
  navPrev.addEventListener("click", () => step(-1));
  navNext.addEventListener("click", () => step(1));

  // Icono de filtro: abre/cierra el panel de orden + plataformas.
  const btnFilter = document.getElementById("btn-filter");
  btnFilter.addEventListener("click", (e) => {
    e.stopPropagation();
    const p = document.getElementById("filter-panel");
    if (p.hidden) openFilterPanel(); else closeFilterPanel();
  });

  // Click fuera cierra el panel (si no se hizo en el icono o en el panel).
  document.addEventListener("mousedown", (e) => {
    const p = document.getElementById("filter-panel");
    if (!p || p.hidden) return;
    if (p.contains(e.target) || btnFilter.contains(e.target)) return;
    closeFilterPanel();
  });

  // Modo de orden (radios): cambia sortMode y reordena el carrusel.
  document.querySelectorAll('#filter-panel input[name="sortmode"]').forEach((r) => {
    r.addEventListener("change", () => {
      if (!r.checked) return;
      sortMode = r.value;
      applyFilter();
    });
  });

  // Esc cierra el panel de filtro (si esta abierto).
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !document.getElementById("filter-panel").hidden) closeFilterPanel();
  });

  // Teclado: flechas (estilo consola), Enter para jugar, Esc cierra detalles.
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !document.getElementById("details-overlay").hidden) {
      hideDetails(); return;
    }
    // Teclas fuera del overlay (p. ej. flechas con foco en body) también cuentan
    // como interacción si detalles está abierto.
    if (!document.getElementById("details-overlay").hidden) resetDetailsIdle();
    // Escribiendo en un campo de texto (buscador, nombre/args de detalles):
    // las flechas mueven el cursor dentro del campo, no las portadas.
    const t = e.target;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
    if (e.key === "ArrowRight") { autoAnimatePause(); step(1); e.preventDefault(); }
    else if (e.key === "ArrowLeft") { autoAnimatePause(); step(-1); e.preventDefault(); }
    else if (e.key === "Enter" && document.activeElement !== searchInput &&
             !document.getElementById("details-overlay").hidden === false) { autoAnimatePause(); playActive(); }
  });

  // Botones de acción.
  document.getElementById("btn-play").addEventListener("click", () => { autoAnimatePause(); playActive(); });
  document.getElementById("btn-details").addEventListener("click", () => { autoAnimatePause(); showDetails(); });
  // Botón “Agregar”: abre el overlay vacío para cargar un juego manual.
  document.getElementById("btn-add")?.addEventListener("click", openAddOverlay);

  // Overlay “Agregar”: cerrar (× o Cancelar) y confirmar.
  document.getElementById("btn-close-add")?.addEventListener("click", closeAddOverlay);
  document.getElementById("add-cancel")?.addEventListener("click", closeAddOverlay);
  document.getElementById("add-confirm")?.addEventListener("click", confirmAddGame);
  // Elegir .exe y portada.
  document.getElementById("add-pick-exe")?.addEventListener("click", pickAddExe);
  document.getElementById("add-change-cover")?.addEventListener("click", () => {
    document.getElementById("add-cover-file")?.click();
  });
  document.getElementById("add-reset-cover")?.addEventListener("click", resetAddCover);
  document.getElementById("add-name")?.addEventListener("input", updateAddConfirm);
  document.getElementById("add-cover-file")?.addEventListener("change", onAddCoverFile);

  // Overlay de detalles: cerrar.
  document.getElementById("btn-close-details").addEventListener("click", hideDetails);

  // Auto-cierre de detalles: cualquier interacción con el overlay (mouse, rueda)
  // reinicia el contador; 1 minuto sin interacción → se cierra solo.
  const detailsOverlay = document.getElementById("details-overlay");
  for (const ev of ["mousemove", "mousedown", "keydown", "wheel"]) {
    detailsOverlay.addEventListener(ev, resetDetailsIdle, { passive: true });
  }

  // Overlay: renombrar.
  document.getElementById("dt-rename-btn").addEventListener("click", saveRename);
  document.getElementById("dt-name").addEventListener("keydown", (e) => {
    if (e.key === "Enter") saveRename();
  });

  // Overlay: argumentos de lanzamiento (solo "Otros"); Enter guarda.
  document.getElementById("dt-args-save").addEventListener("click", saveLaunchArgs);
  document.getElementById("dt-args").addEventListener("keydown", (e) => {
    if (e.key === "Enter") saveLaunchArgs();
  });

  // Overlay: quitar del launcher con confirmación inline.
  document.getElementById("dt-remove-game").addEventListener("click", showRemoveConfirm);
  document.getElementById("dt-remove-no").addEventListener("click", cancelRemoveConfirm);
  document.getElementById("dt-remove-yes").addEventListener("click", confirmRemoveGame);

  // Overlay: abrir carpeta. La caja unificada puede mostrar la ruta completa
  // con el .exe; "Abrir carpeta" debe abrir SOLO el directorio padre.
  document.getElementById("dt-open-folder").addEventListener("click", async () => {
    let folder = (document.getElementById("dt-path").textContent || "").trim();
    if (!folder || folder === "—" || folder === "Cargando…") return;
    if (/\.exe$/i.test(folder)) {
      const i = folder.lastIndexOf("\\");
      folder = i > 0 ? folder.slice(0, i) : folder;
    }
    if (!folder) return;
    try { await invoke("open_install_folder", { path: folder }); }
    catch (err) { setStatus(String(err), true); }
  });

  // Overlay: juegos "Otros" → cambiar la ruta de juego (elegir el .exe).
  document.getElementById("dt-change-path").addEventListener("click", pickAndSetExe);

  // Overlay: cambiar portada personalizada.
  document.getElementById("dt-change-cover")?.addEventListener("click", () => {
    document.getElementById("dt-cover-file")?.click();
  });

  document.getElementById("dt-cover-file")?.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file || !detailsGame) return;
    if (!/image\/(png|jpeg|gif|webp)/.test(file.type)) {
      setStatus(t("fmtErr"), true);
      e.target.value = "";
      return;
    }
    try {
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      const coverKey = detailsGame.appId || detailsGame.id;
      // Guardar en Rust.
      await invoke("set_custom_cover", { appId: coverKey, dataUrl });
      // Actualizar estado local.
      customCovers.set(coverKey, dataUrl);
      // Portada nueva: el paneo anterior ya no aplica → arranca centrada.
      coverPans.delete(coverKey);
      invoke("clear_cover_pan", { appId: coverKey }).catch(() => {});
      // Refrescar la vista de detalles y la tarjeta activa.
      const img = document.getElementById("dt-art-img");
      img.src = dataUrl;
      img.style.display = "";
      requestAnimationFrame(syncDetailsArt);   // re-centra la portada nueva
      document.getElementById("dt-art-fallback").classList.add("hidden");
      document.getElementById("dt-reset-cover").hidden = false;
      // También actualizar la tarjeta en el carrusel.
      const card = cardEls.get(detailsGame.id);
      if (card) {
        const cardImg = card.querySelector("img.art");
        cardImg.src = dataUrl;
        card.classList.remove("no-art");
        applyCardPan(detailsGame, card); // el paneo viejo ya se borró → centro
      }
      setStatus(tf("coverUpdated", { name: detailsGame.name }), true);
    } catch (err) {
      setStatus(tf("coverSaveErr", { err }), true);
    }
    e.target.value = "";
  });

  // Overlay: quitar portada personalizada.
  document.getElementById("dt-reset-cover")?.addEventListener("click", async () => {
    if (!detailsGame) return;
    const coverKey = detailsGame.appId || detailsGame.id;
    try {
      await invoke("remove_custom_cover", { appId: coverKey });
      customCovers.delete(coverKey);
      // Volviendo al arte original → el paneo guardado deja de aplicar.
      coverPans.delete(coverKey);
      invoke("clear_cover_pan", { appId: coverKey }).catch(() => {});
      document.getElementById("dt-reset-cover").hidden = true;
      // Garantía: la opción de volver a elegir portada queda siempre visible.
      document.getElementById("dt-change-cover").hidden = false;

      // Volver al arte por defecto del tipo de juego (Steam/exe/iniciales).
      const fallback = defaultArt(detailsGame);

      const img = document.getElementById("dt-art-img");
      if (fallback) {
        img.style.display = "";
        img.src = fallback;
      } else {
        img.style.display = "none"; // volver a las iniciales
      }
      requestAnimationFrame(syncDetailsArt);   // re-centra si vuelve a haber imagen

      const card = cardEls.get(detailsGame.id);
      if (card) {
        const cardImg = card.querySelector("img.art");
        if (fallback) {
          // Steam: volver al arte del CDN.
          card.dataset.artTried = "";
          card.classList.remove("no-art");
          cardImg.src = fallback;
          applyCardPan(detailsGame, card); // el paneo viejo ya se borró → centro
        } else {
          // No-Steam: volver a las iniciales.
          cardImg.removeAttribute("src");
          card.classList.add("no-art");
        }
      }
      setStatus(t("coverRemoved"), true);
    } catch (err) {
      setStatus(tf("coverRemoveErr", { err }), true);
    }
  });

  // La ventana es de tamaño fijo: Tauri mapea el doble clic sobre una
  // zona data-tauri-drag-region a "maximizar" (se vería la skin a
  // pantalla completa). Bloqueamos ese mousedown en fase de captura,
  // antes de que lo vea el listener interno de Tauri.
  document.addEventListener(
    "mousedown",
    (e) => {
      if (e.button === 0 && e.detail === 2) e.stopImmediatePropagation();
    },
    true
  );

}

// Limpia el campo de búsqueda y re-muestra todos los juegos. focus=true deja
// el foco en el buscador (lo usa la cruz; al jugar no conviene robar foco).
function clearSearch(focus = false) {
  if (!searchInput.value.trim()) return;
  searchInput.value = "";
  applyFilter();       // re-corta `filtered` → todos los juegos de nuevo
  autoAnimatePause();  // limpiar también cuenta como interacción de búsqueda
  if (focus) searchInput.focus();
}

async function playActive() {
  const game = filtered[active];
  if (!game) return;
  // Al jugar (click en portada activa, botón Jugar o Enter) se borra la búsqueda.
  clearSearch();
  if (!invoke) {
    setStatus(t("browserPlay"), true);
    return;
  }
  try {
    await invoke("launch_game", {
      appId: game.appId ?? null,
      name: game.name,
      launchPath: game.launchPath ?? null,
      installDir: game.installDir ?? null,
      args: argsMap[game.id] || null,
    });
    setStatus(tf("launching", { name: game.name }), true);
  } catch (err) {
    setStatus(String(err), true);
  }
}

// ---------------------------------------------------------------------------
// Overlay de detalles (dentro del mismo gadget)
// ---------------------------------------------------------------------------

let detailsGame = null; // referencia al juego cuyos datos se muestran
// Auto-cierre de detalles: 1 minuto sin interacción sobre el overlay → se cierra.
let detailsIdleTimer = null;
const DETAILS_IDLE_MS = 60000;
function resetDetailsIdle() {
  if (detailsIdleTimer) clearTimeout(detailsIdleTimer);
  if (document.getElementById("details-overlay").hidden) return;
  detailsIdleTimer = setTimeout(() => hideDetails(), DETAILS_IDLE_MS);
}
// Rename pendiente: al cerrar detalles se re-busca la portada con el nombre
// nuevo (solo no-Steam y sin portada manual). null si no hay nada pendiente.
let pendingCoverRefresh = null;

function showDetails() {
  const game = filtered[active];
  if (!game || !invoke) return;
  detailsGame = game;

  // Clave para renombres y portadas: appId (Steam) o id (resto).
  const gameKey = game.appId || game.id;

  // Rellenar título y nombre editable.
  document.getElementById("dt-title").textContent = game.name;
  document.getElementById("dt-name").value = game.name;

  // Resetear estado de los campos.
  document.getElementById("dt-path").textContent = "Cargando…";
  document.getElementById("dt-open-folder").disabled = true;
  document.getElementById("dt-size-field").hidden = true;
  document.getElementById("dt-steam-section").hidden = true;
  document.getElementById("dt-no-data").hidden = true;
  document.getElementById("dt-change-path").hidden = true;

  // Argumentos de lanzamiento: juegos "Otros" y "Manual" (controlan el .exe).
  const argsField = document.getElementById("dt-args-field");
  const canEditArgs = isEditable(game);
  argsField.hidden = !canEditArgs;
  if (canEditArgs) {
    document.getElementById("dt-args").value = argsMap[game.id] || "";
  }

  // Resetear estado de confirmación de "Quitar del launcher".
  document.getElementById("dt-remove-game").hidden = false;
  document.getElementById("dt-remove-confirm").hidden = true;

  // Origen / fuente.
  const srcEl = document.getElementById("dt-source");
  if (srcEl) {
    srcEl.textContent = displaySource(sourceLabel(game));
    srcEl.hidden = false;
  }

  // Portada.
  const img = document.getElementById("dt-art-img");
  const fb = document.getElementById("dt-art-fallback");
  img.style.display = "";
  fb.classList.remove("hidden");
  document.getElementById("dt-art-initials").textContent = initials(game.name);

  const auto = autoCovers.get(game.id);
  // Steam: prefiere el arte oficial del CDN; la portada SGDB resuelta queda como
  // fallback solo si ese CDN falla. No-Steam usa directo el cover automatico.
  const autoUrl = auto ? (auto.kind === "steam" ? artUrl(auto.appId, 0) : auto.url) : null;
  if (gameKey && customCovers.has(gameKey)) {
    // Portada personalizada: usar directamente.
    img.src = customCovers.get(gameKey);
    img.onload = () => fb.classList.add("hidden");
    img.onerror = () => { img.style.display = "none"; fb.classList.remove("hidden"); };
  } else if (game.appId) {
    // Steam: arte oficial del CDN (vertical, luego horizontal) con fallback SGDB.
    img.src = artUrl(game.appId, 0);
    img.onload = () => fb.classList.add("hidden");
    img.onerror = () => {
      img.src = artUrl(game.appId, 1);
      img.onerror = () => {
        if (autoUrl) {
          img.src = autoUrl; // portada SGDB resuelta
          img.onload = () => fb.classList.add("hidden");
          img.onerror = () => { img.style.display = "none"; fb.classList.remove("hidden"); };
        } else {
          img.style.display = "none";
          fb.classList.remove("hidden");
        }
      };
    };
  } else if (autoUrl) {
    // No-Steam: portada auto (SGDB o Steam resuelto por storesearch).
    img.src = autoUrl;
    img.onload = () => fb.classList.add("hidden");
    img.onerror = () => {
      if (auto && auto.kind === "steam") {
        img.src = artUrl(auto.appId, 1);
        img.onerror = () => { img.style.display = "none"; fb.classList.remove("hidden"); };
      } else {
        img.style.display = "none";
        fb.classList.remove("hidden");
      }
    };
  } else {
    // No-Steam sin portada resuelta: iniciales.
    img.style.display = "none";
    img.removeAttribute("src");
    fb.classList.remove("hidden");
  }

  // Botón "Quitar portada": visible solo si hay una personalizada.
  const resetBtn = document.getElementById("dt-reset-cover");
  if (resetBtn) {
    resetBtn.hidden = !(gameKey && customCovers.has(gameKey));
  }

  // Mostrar overlay.
  document.getElementById("details-overlay").hidden = false;
  // Re-centra la portada ya que el marco tiene tamaño real (box.clientWidth > 0).
  requestAnimationFrame(syncDetailsArt);
  resetDetailsIdle(); // reinicia el contador de auto-cierre (1 min sin interacción)

  if (game.appId) {
    // Steam: cargar detalles ricos desde Rust.
    invoke("get_game_details", { appId: game.appId })
      .then(fillDetails)
      .catch(() => {
        document.getElementById("dt-path").textContent = "—";
        document.getElementById("dt-no-data").hidden = false;
      });
  } else {
    // No-Steam: caja unificada con la ruta completa (con .exe si existe).
    const pathEl = document.getElementById("dt-path");
    const folderBtn = document.getElementById("dt-open-folder");
    const changeBtn = document.getElementById("dt-change-path");

    let fullPath = game.launchPath || game.installDir || "";
    if (fullPath) {
      pathEl.textContent = fullPath;
      folderBtn.disabled = false;
    } else {
      pathEl.textContent = "—";
    }

    // Botón "Cambiar ruta de juego": solo para juegos "Otros" y "Manual".
    changeBtn.hidden = !isEditable(game);

    // No hay sección Steam ni tamaño en disco para juegos no-Steam.
    document.getElementById("dt-steam-section").hidden = true;
    document.getElementById("dt-size-field").hidden = true;
  }
}

function fillDetails(d) {
  const pathEl = document.getElementById("dt-path");
  const folderBtn = document.getElementById("dt-open-folder");
  const sizeField = document.getElementById("dt-size-field");
  const steamSection = document.getElementById("dt-steam-section");
  const noData = document.getElementById("dt-no-data");

  // Ruta.
  if (d.installPath) {
    pathEl.textContent = d.installPath;
    folderBtn.disabled = false;
  } else {
    pathEl.textContent = "—";
  }

  // Tamaño.
  if (d.diskSizeBytes != null) {
    document.getElementById("dt-size").textContent = formatBytes(d.diskSizeBytes);
    sizeField.hidden = false;
  }

  // Steam section.
  const hasSteam = d.achievementsUnlocked != null || d.hoursPlayed != null || d.lastPlayed != null;
  if (hasSteam) {
    steamSection.hidden = false;
    if (d.achievementsUnlocked != null) {
      document.getElementById("dt-row-ach").hidden = false;
      document.getElementById("dt-ach").textContent = String(d.achievementsUnlocked);
    }
    if (d.hoursPlayed != null) {
      document.getElementById("dt-row-time").hidden = false;
      document.getElementById("dt-time").textContent = formatHours(d.hoursPlayed);
    }
    if (d.lastPlayed != null) {
      document.getElementById("dt-row-last").hidden = false;
      document.getElementById("dt-last").textContent = formatDate(d.lastPlayed);
    }
  }

  // Si no hay NADA, mostrar mensaje.
  if (!d.installPath && d.diskSizeBytes == null && !hasSteam) {
    noData.hidden = false;
  }
}

function hideDetails() {
  if (detailsIdleTimer) { clearTimeout(detailsIdleTimer); detailsIdleTimer = null; }
  document.getElementById("details-overlay").hidden = true;
  detailsGame = null;
  maybeRefreshCoverAfterRename();
}

// Tras un rename sin portada manual: re-resuelve la portada con el nombre
// nuevo, forzando la re-búsqueda (bypass de la caché). Corre en segundo
// plano; al terminar repinta el carrusel con lo que haya resuelto.
function maybeRefreshCoverAfterRename() {
  const p = pendingCoverRefresh;
  pendingCoverRefresh = null;
  if (!p || !invoke) return;
  invoke("resolve_covers", { requests: [{ id: p.id, name: p.name }], forceIds: [p.id] })
    .then((res) => {
      if (res[p.id]) autoCovers.set(p.id, res[p.id]);
      else autoCovers.delete(p.id); // la re-búsqueda no encontró nada
      layout();
    })
    .catch((err) => console.warn("Re-búsqueda de portada tras rename falló:", err));
}

async function saveRename() {
  if (!detailsGame || !invoke) return;
  const newName = document.getElementById("dt-name").value.trim();
  if (!newName || newName === detailsGame.name) return;
  try {
    // Clave: appId para Steam, id para el resto.
    const key = detailsGame.appId || detailsGame.id;
    await invoke("rename_game", { appId: key, newName });
    // Actualizar nombre en la lista local y en la UI.
    const g = games.find((g) => g.id === detailsGame.id);
    if (g) g.name = newName;
    detailsGame.name = newName;
    document.getElementById("dt-title").textContent = newName;
    // Sin portada manual y juego no-Steam: al cerrar detalles se re-busca la
    // portada con el nombre nuevo (la caché de la portada vieja se descarta).
    pendingCoverRefresh = (!detailsGame.appId && !customCovers.has(key))
      ? { id: detailsGame.id, name: newName }
      : null;
    // Feedback visual.
    const btn = document.getElementById("dt-rename-btn");
    btn.classList.add("saved");
    setTimeout(() => btn.classList.remove("saved"), 1200);
  } catch (err) {
    setStatus(tf("renameErr", { err }), true);
  }
}

// Guarda los argumentos de lanzamiento de un juego "Otros" (persistidos en Rust).
async function saveLaunchArgs() {
  if (!detailsGame || !invoke) return;
  const val = document.getElementById("dt-args").value.trim();
  try {
    await invoke("set_launch_args", { id: detailsGame.id, args: val });
    if (val) argsMap[detailsGame.id] = val; else delete argsMap[detailsGame.id];
    setStatus(tf("argsSaved", { name: detailsGame.name }), true);
    const btn = document.getElementById("dt-args-save");
    btn.classList.add("saved");
    setTimeout(() => btn.classList.remove("saved"), 1200);
  } catch (err) {
    setStatus(tf("argsSaveErr", { err }), true);
  }
}

// Muestra la confirmación inline antes de quitar el juego del launcher.
function showRemoveConfirm() {
  if (!detailsGame) return;
  const text = document.getElementById("dt-remove-confirm-text");
  text.textContent = tf("removingGame", { name: detailsGame.name });
  document.getElementById("dt-remove-game").hidden = true;
  document.getElementById("dt-remove-confirm").hidden = false;
}

function cancelRemoveConfirm() {
  document.getElementById("dt-remove-game").hidden = false;
  document.getElementById("dt-remove-confirm").hidden = true;
}

// Confirma la baja: persiste en la lista negra (Rust) y lo saca de la UI ahora.
async function confirmRemoveGame() {
  if (!detailsGame || !invoke) return;
  const id = detailsGame.id;
  const name = detailsGame.name;
  try {
    await invoke("remove_game", { id });
    pendingCoverRefresh = null; // el juego ya no existe: no re-buscar su portada
    games = games.filter((g) => g.id !== id);
    filtered = filtered.filter((g) => g.id !== id);
    if (active >= filtered.length) active = Math.max(0, filtered.length - 1);
    hideDetails();
    buildCards();
    layout();
    setStatus(tf("removedGame", { name }), true);
  } catch (err) {
    setStatus(tf("removeErr", { err }), true);
  }
}

// Aplica una nueva ruta de juego a un juego "Otros": persiste el override y
// refleja el cambio en la caja unificada de ruta del overlay.
async function applyExe(exe) {
  if (!detailsGame || !invoke) return;
  exe = (exe || "").trim();
  if (!exe || exe === (detailsGame.launchPath || "")) return;
  try {
    // El override se guarda por game.id (los no-Steam nunca tienen appId).
    await invoke("set_launch_exe", { id: detailsGame.id, exePath: exe });
    const g = games.find((g) => g.id === detailsGame.id);
    if (g) g.launchPath = exe;
    detailsGame.launchPath = exe;
    // Caja unificada: la ruta completa (con el nuevo .exe) queda a la vista.
    document.getElementById("dt-path").textContent = exe;
    document.getElementById("dt-open-folder").disabled = false;
    setStatus(tf("pathUpdated", { name: detailsGame.name }), true);
    const btn = document.getElementById("dt-change-path");
    btn.classList.add("saved");
    setTimeout(() => btn.classList.remove("saved"), 1200);
  } catch (err) {
    setStatus(tf("pathChangeErr", { err }), true);
  }
}

// Abre el selector nativo de Windows y aplica la elección (solo juegos "Otros").
// El diálogo se abre en la carpeta del .exe actual del juego (no en una
// carpeta arbitraria): installDir o, como fallback, el directorio del launchPath.
async function pickAndSetExe() {
  if (!detailsGame || !invoke) return;
  try {
    const lp = detailsGame.launchPath || "";
    const dir = detailsGame.installDir || (lp ? lp.replace(/[^/\\]+$/, "") : "");
    const exe = await invoke("pick_exe", { initialDir: dir || null }); // ruta, o null si se canceló.
    if (exe) await applyExe(exe);
  } catch (err) {
    setStatus(tf("pickerErr", { err }), true);
  }
}

// Formateo de datos para detalles.
function formatBytes(bytes) {
  const units = ["B", "KB", "MB", "GB"];
  let i = 0, val = bytes;
  while (val >= 1024 && i < units.length - 1) { val /= 1024; i++; }
  return `${val.toFixed(i > 0 ? 1 : 0)} ${units[i]}`;
}

function formatHours(h) {
  if (h < 1) return `${Math.round(h * 60)} min`;
  return `${h.toFixed(1)} h`;
}

function formatDate(epoch) {
  const d = new Date(epoch * 1000);
  // Locale acorde al idioma activo de la UI (es-AR por defecto).
  return d.toLocaleDateString(lang === "en" ? "en-US" : "es-AR", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

// ---------------------------------------------------------------------------
// Overlay “Agregar juego” (manual): portada, .exe y nombre visible. Solo se
// persiste en Rust al pulsar “Agregar”.
// ---------------------------------------------------------------------------

function openAddOverlay() {
  if (!invoke) return; // en preview de browser no hay backend.
  // Reset completo del estado transitorio y de los campos.
  addExe = null;
  addCoverDataUrl = null;
  document.getElementById("add-name").value = "";
  document.getElementById("add-path").textContent = t("notSelected");
  const img = document.getElementById("add-art-img");
  img.style.display = "none";
  img.removeAttribute("src");
  document.getElementById("add-art-fallback").classList.remove("hidden");
  document.getElementById("add-art-initials").textContent = "\uFF0B";
  document.getElementById("add-reset-cover").hidden = true;
  document.getElementById("add-confirm").disabled = true;

  // Muestra el overlay y enfoca el nombre.
  document.getElementById("add-overlay").hidden = false;
  setTimeout(() => document.getElementById("add-name").focus(), 30);
}

function closeAddOverlay() {
  addExe = null;
  addCoverDataUrl = null;
  document.getElementById("add-overlay").hidden = true;
}

// Habilita “Agregar” solo si hay .exe elegido y el nombre no está vacío.
function updateAddConfirm() {
  const name = document.getElementById("add-name").value.trim();
  document.getElementById("add-confirm").disabled = !(name && addExe);
}

// Aplica un .exe al overlay: muestra la ruta y, si el nombre está vacío, lo
// autocompleta con el basename del ejecutable (sin la extensión).
function setAddExe(exe) {
  exe = (exe || "").trim();
  if (!exe) return;
  addExe = exe;
  document.getElementById("add-path").textContent = exe;

  const nameEl = document.getElementById("add-name");
  if (!nameEl.value.trim()) {
    const base = exe.replace(/\\/g, "/").split("/").pop() || "";
    nameEl.value = base.replace(/\.[^./\\]+$/, ""); // quita la última extensión
  }
  updateAddConfirm();
}

// Abre el selector nativo de Windows y aplica la elección al overlay.
async function pickAddExe() {
  if (!invoke) return;
  try {
    const exe = await invoke("pick_exe"); // ruta, o null si se canceló.
    if (exe) setAddExe(exe);
  } catch (err) {
    setStatus(tf("pickerErr", { err }), true);
  }
}

// Carga la portada elegida en memoria (data URL) y la previsualiza.
function onAddCoverFile(e) {
  const file = e.target.files?.[0];
  if (!file) return;
  if (!/image\/(png|jpeg|gif|webp)/.test(file.type)) {
    setStatus(t("fmtErr"), true);
    e.target.value = "";
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    addCoverDataUrl = reader.result;
    const img = document.getElementById("add-art-img");
    img.src = addCoverDataUrl;
    img.style.display = "";
    document.getElementById("add-art-fallback").classList.add("hidden");
    document.getElementById("add-reset-cover").hidden = false;
  };
  reader.onerror = () => setStatus(t("imgReadErr"), true);
  reader.readAsDataURL(file);
  e.target.value = "";
}

// Descarta la portada elegida: vuelve a las iniciales.
function resetAddCover() {
  addCoverDataUrl = null;
  const img = document.getElementById("add-art-img");
  img.style.display = "none";
  img.removeAttribute("src");
  document.getElementById("add-art-fallback").classList.remove("hidden");
  document.getElementById("add-reset-cover").hidden = true;
  // Garantía: la opción de volver a elegir portada queda siempre visible.
  document.getElementById("add-change-cover").hidden = false;
}

// Confirma: persiste el juego (y su portada, si hay) y refresca la lista.
async function confirmAddGame() {
  if (!invoke || !addExe) return;
  const name = document.getElementById("add-name").value.trim();
  if (!name) return; // el botón ya viene deshabilitado; por seguridad.
  const btn = document.getElementById("add-confirm");
  btn.disabled = true;
  setStatus(t("saving"), false);
  try {
    const game = await invoke("add_game", { name, exe: addExe });

    // Portada elegida: se guarda bajo el id determinístico del juego manual.
    if (addCoverDataUrl) {
      try {
        await invoke("set_custom_cover", { appId: game.id, dataUrl: addCoverDataUrl });
        customCovers.set(game.id, addCoverDataUrl);
      } catch (err) {
        console.warn("No se pudo guardar la portada del juego agregado:", err);
      }
    }

    // Re-escaneo completo para integrar el nuevo juego en su posición.
    games = await invoke("list_games");
    const covers = await invoke("get_custom_covers");
    for (const [id, path] of Object.entries(covers)) {
      customCovers.set(id, tauri.core.convertFileSrc(path));
    }
    requestAutoCovers(); // resuelve portadas auto para juegos no-Steam nuevos

    applyFilter();  // filtra la lista nueva con el texto del buscador actual
    buildCards();   // reconstruye las tarjetas
    const idx = filtered.findIndex((g) => g.id === game.id);
    if (idx >= 0) {
      setActive(idx); // centra en el juego agregado
      setStatus(tf("addedGame", { name: game.name }), true);
    } else {
      // El escáner ya lo tenía bajo otro id (dedup por .exe o nombre).
      // Decir con qué nombre visible figura ese ejecutable ahora mismo.
      const exeLower = (addExe || "").toLowerCase();
      const existing =
        games.find((g) => (g.launchPath || "").toLowerCase() === exeLower) ||
        games.find((g) => g.name.trim().toLowerCase() === name.toLowerCase());
      layout();
      if (existing) {
        setStatus(tf("alreadyNamed", { existing: existing.name }), true, 6000);
      } else {
        setStatus(tf("alreadyIn", { name }), true, 6000);
      }
    }
    closeAddOverlay();
  } catch (err) {
    setStatus(tf("addErr", { err }), true);
    updateAddConfirm(); // deja el botón en su estado correcto para reintentar
  }
}

// ---------------------------------------------------------------------------
// Paneo de la portada en Detalles: arrastrar la imagen dentro de su marco para
// re-centrarla a voluntad. Se implementa moviendo object-position sobre un
// <img> con object-fit:cover (el navegador recorta y no deja gaps). Solo hay
// área para mover cuando la imagen recorta el marco (ratio distinto al 2:3);
// con ratio idéntico (p. ej. arte Steam 600x900) queda desactivado.
// El offset es efímero: se re-centra al abrir detalles o al cambiar/quitar portada.
// ---------------------------------------------------------------------------
const dtPan = { x: 0, y: 0 };   // desplazamiento de la ventana visible (px), desde el borde izquierdo
const dtCover = { ox: 0, oy: 0 }; // overflow total (img pintada - marco) por eje
let dtPanDrag = null;            // sesión de arrastre activa

function applyDTArtPan() {
  const img = document.getElementById("dt-art-img");
  if (!img) return;
  img.style.objectPosition = `${-dtPan.x}px ${-dtPan.y}px`;
}

// Mide el recorte real y re-centra la portada. Se llama con rAF después de
// mostrar el overlay (así box.clientWidth ya existe) y en cada carga de imagen.
function syncDetailsArt() {
  const img = document.getElementById("dt-art-img");
  const box = img ? img.parentElement : null;
  if (!img || !box) return;
  if (img.style.display === "none") return;      // sin imagen: no aplicar
  const cw = box.clientWidth, ch = box.clientHeight;
  const iw = img.naturalWidth, ih = img.naturalHeight;
  if (!cw || !ch || !iw || !ih) return;          // aún no listo
  const s = Math.max(cw / iw, ch / ih);          // escala de object-fit: cover
  dtCover.ox = iw * s - cw;                       // >= 0
  dtCover.oy = ih * s - ch;
  box.classList.toggle("can-pan", dtCover.ox > 0 || dtCover.oy > 0);
  // Si el usuario panéo esta portada antes, restaura su posición (normalizada);
  // si no, centra. El clamp cubre cambios de tamaño del marco entre sesiones.
  const key = detailsGame ? (detailsGame.appId || detailsGame.id) : null;
  const saved = key ? coverPans.get(key) : undefined;
  if (saved && Number.isFinite(saved.x) && Number.isFinite(saved.y)) {
    dtPan.x = Math.max(0, Math.min(dtCover.ox, saved.x * dtCover.ox));
    dtPan.y = Math.max(0, Math.min(dtCover.oy, saved.y * dtCover.oy));
  } else {
    dtPan.x = dtCover.ox / 2;                     // centrar
    dtPan.y = dtCover.oy / 2;
  }
  applyDTArtPan();
}

function setupDetailsPan() {
  const img = document.getElementById("dt-art-img");
  const box = img ? img.parentElement : null;
  if (!img || !box) return;

  img.addEventListener("load", () => { requestAnimationFrame(syncDetailsArt); });

  img.addEventListener("mousedown", (e) => {
    if (img.style.display === "none") return;     // sin imagen: sin paneo
    if (dtCover.ox <= 0 && dtCover.oy <= 0) return; // ratio idéntico: nada a recortar
    e.preventDefault();                            // evita selección/drag nativo de <img>
    dtPanDrag = { sx: e.clientX, sy: e.clientY, ox: dtPan.x, oy: dtPan.y };
    box.classList.add("panning");
  });

  window.addEventListener("mousemove", (e) => {
    if (!dtPanDrag) return;
    const dx = e.clientX - dtPanDrag.sx;
    const dy = e.clientY - dtPanDrag.sy;
    // El contenido sigue al cursor: arrastrar a la derecha muestra más de la izquierda.
    let px = dtPanDrag.ox - dx;
    let py = dtPanDrag.oy - dy;
    px = Math.max(0, Math.min(dtCover.ox, px));
    py = Math.max(0, Math.min(dtCover.oy, py));
    dtPan.x = px;
    dtPan.y = py;
    applyDTArtPan();
  });

  window.addEventListener("mouseup", () => {
    if (!dtPanDrag) return;
    dtPanDrag = null;
    box.classList.remove("panning");
    persistDetailsPan(); // el offset queda guardado: se restaura al reabrir Detalles
  });
}

// offset guardado (0..1) → object-position en px para un <img> dado.
// La caja de Detalles (.dt-art) y la tarjeta (.card) comparten ratio 0.7,
// así que la MISMA fracción produce el MISMO recorte en ambas: el dato
// persistido una sola vez sirve para los dos marcos. null = sin aplicar.
function cardPanPosition(game, img) {
  const saved = coverPans.get(game.appId || game.id);
  if (!saved || !Number.isFinite(saved.x) || !Number.isFinite(saved.y)) return null;
  const box = img.parentElement;
  const cw = box.clientWidth, ch = box.clientHeight;
  const iw = img.naturalWidth, ih = img.naturalHeight;
  if (!cw || !ch || !iw || !ih) return null; // aún no listo
  const s = Math.max(cw / iw, ch / ih);       // escala de object-fit: cover
  const ox = Math.max(0, iw * s - cw);
  const oy = Math.max(0, ih * s - ch);
  return `-${Math.min(saved.x * ox, ox)}px -${Math.min(saved.y * oy, oy)}px`;
}

// Aplica (o despeja) el paneo guardado en la portada de una tarjeta del carrusel.
function applyCardPan(game, card) {
  const img = card.querySelector("img.art");
  if (!img) return;
  const pos = cardPanPosition(game, img);
  if (pos === null) img.style.removeProperty("object-position"); // sin offset → centro
  else img.style.objectPosition = pos;
}

// Guarda la posición actual del paneo, normalizada (0..1 del overflow total),
// para que sobreviva a cerrar/abrir el overlay y a reinicios de la app.
function persistDetailsPan() {
  if (!invoke || !detailsGame) return;
  const key = detailsGame.appId || detailsGame.id;
  const x = dtCover.ox > 0 ? dtPan.x / dtCover.ox : 0;
  const y = dtCover.oy > 0 ? dtPan.y / dtCover.oy : 0;
  coverPans.set(key, { x, y });
  // La tarjeta del carrusel usa el MISMO offset → actualizarla en vivo al soltar
  // (cerrar Detalles no dispara layout(): sin esto la tarjeta seguiría centrada
  // hasta la próxima navegación por rueda).
  const card = cardEls.get(detailsGame.id);
  if (card) applyCardPan(detailsGame, card);
  invoke("save_cover_pan", { appId: key, x, y })
    .catch((err) => console.warn("No se pudo guardar el paneo:", err));
}

// ---------------------------------------------------------------------------
// Inicio
// ---------------------------------------------------------------------------

// Re-carga la lista de juegos + portadas y reconstruye el carrusel. Se usa cuando
// un juego se re-habilita o purga desde la ventana "Juegos bloqueados".
async function refreshGames() {
  if (!invoke) return;
  try {
    games = await invoke("list_games");
    const covers = await invoke("get_custom_covers");
    customCovers.clear();
    for (const [id, path] of Object.entries(covers)) {
      customCovers.set(id, tauri.core.convertFileSrc(path));
    }
    requestAutoCovers();
    applyFilter();
    buildCards();
    if (active >= filtered.length) active = Math.max(0, filtered.length - 1);
    layout();
    setStatus(baseStatus(), false);
  } catch (err) {
    console.error("refreshGames falló:", err);
  }
}

async function init() {
  if (!invoke) document.body.classList.add("browser-preview"); // fondo solo en preview de browser
  try {
    games = invoke ? await invoke("list_games") : BROWSER_DEMO;
  } catch (err) {
    console.error("list_games falló:", err);
    games = BROWSER_DEMO;
  }

  // Cargar portadas personalizadas guardadas.
  if (invoke) {
    try {
      const covers = await invoke("get_custom_covers");
      for (const [appId, path] of Object.entries(covers)) {
        // Convertir la ruta absoluta a una URL cargable por el WebView.
        customCovers.set(appId, tauri.core.convertFileSrc(path));
      }
    } catch (err) {
      console.warn("No se pudieron cargar portadas personalizadas:", err);
    }

    // Cargar posiciones de portada guardadas (paneo del overlay Detalles).
    try {
      const pans = await invoke("get_cover_pans");
      for (const [key, p] of Object.entries(pans || {})) coverPans.set(key, p);
    } catch (err) {
      console.warn("No se pudieron cargar posiciones de portada:", err);
    }

    // Cargar argumentos de lanzamiento guardados (para prellenar el overlay).
    try {
      const args = await invoke("get_launch_args");
      for (const [id, val] of Object.entries(args || {})) argsMap[id] = val;
    } catch (err) {
      console.warn("No se pudieron cargar argumentos de lanzamiento:", err);
    }

  }

  // Portadas auto para juegos no-Steam sin portada custom (storesearch/SGDB).
  requestAutoCovers();
  // Si se activa/cambia la key de SGDB desde la bandeja, reintenta lo pendiente.
  if (invoke) tauri.event.listen("cardynox:sgdb-changed", () => requestAutoCovers());
  // Se re-habilitó/purgó un juego desde la ventana "Juegos bloqueados": integra el
  // cambio en el carrusel (re-escaneo + reconstrucción).
  if (invoke) tauri.event.listen("cardynox:games-changed", () => refreshGames());

  filtered = computeFiltered();
  buildCards();
  bindEvents();
  setupDetailsPan();
  initGadgetConfig();
  applyUiScale();
  layout();
  setStatus(baseStatus(), false);
}

init();
