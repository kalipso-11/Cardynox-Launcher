/* ============================================================
   Acerca de — ventanita con los datos de la versión, el autor y
   el enlace al repo. Vanilla JS; el enlace se abre en el
   navegador del sistema vía open_external (mismo patrón que SGDB).
   Soporta i18n (es/en) desde la misma config.lang del gadget.
   ============================================================ */

"use strict";

const tauri = window.__TAURI__;
const invoke = tauri ? tauri.core.invoke : null;

const I18N = {
  es: {
    winTitle: "Acerca de",
    verLabel: "Versión",
    author: "Creado por kalipso-11",
    lic: "Licencia de uso personal no comercial",
    verErr: "no disponible",
  },
  en: {
    winTitle: "About",
    verLabel: "Version",
    author: "Created by kalipso-11",
    lic: "Non-commercial personal use license",
    verErr: "unavailable",
  },
  pt: {
    winTitle: "Sobre",
    verLabel: "Versão",
    author: "Criado por kalipso-11",
    lic: "Licença de uso pessoal não comercial",
    verErr: "indisponível",
  },
  ja: {
    winTitle: "について",
    verLabel: "バージョン",
    author: "作成者 kalipso-11",
    lic: "非商用個人使用ライセンス",
    verErr: "利用不可",
  },
  zh: {
    winTitle: "关于",
    verLabel: "版本",
    author: "创建者 kalipso-11",
    lic: "非商业个人使用许可",
    verErr: "不可用",
  },
};

let lang = "es";

function t(key) {
  const d = I18N[lang] || I18N.es;
  return d[key] !== undefined ? d[key] : key;
}

function applyLang(l) {
  lang = I18N[l] ? l : "es";
  document.documentElement.lang = lang;
  document.title = t("winTitle") + " · Cardynox Launcher";
  for (const el of document.querySelectorAll("[data-i18n]")) {
    el.textContent = t(el.dataset.i18n);
  }
}

async function init() {
  if (!invoke) return; // preview en browser: sin IPC
  try {
    const v = await invoke("get_app_version");
    document.getElementById("ver").textContent = v;
  } catch {
    document.getElementById("ver").textContent = t("verErr");
  }
  try {
    const cfg = await invoke("get_gadget_config");
    applyLang(cfg.lang || "es");
  } catch {
    applyLang("es");
  }
  if (tauri && tauri.event) {
    tauri.event.listen("cardynox:set-lang", (e) => applyLang(e.payload));
  }
  // Enlace al repo: se abre en el navegador del sistema (no en la webview).
  const gh = document.getElementById("gh");
  gh.addEventListener("click", (e) => {
    e.preventDefault();
    invoke("open_external", { url: gh.href }).catch((err) => console.warn("open_external:", err));
  });
}

init();