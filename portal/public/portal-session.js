// ── Sign-in, as the page shows it ───────────────────────────────────────────
// When the portal sits behind Azure Container Apps sign-in, the browser keeps a session cookie and sends it on its own, so
// this page needs no sign-in code. Two things can still go wrong, and both get one plain sentence and a link instead of
// "Request failed (401)":
//   - the session ended (or never started): the portal answers 401 (code "portal-sign-in-required"), or the platform
//     redirects the call to the Microsoft sign-in page, which the browser blocks (the call fails with no status at all);
//   - nothing else: every other answer reaches the page untouched, including the 401 the Power Platform and AI panels use
//     for their own sign-in steps.
// The page also shows who is signed in, with a Sign out link, when the platform does the signing in, and hides the areas
// that only a portal administrator may use (the server refuses them anyway).
(function () {
  "use strict";

  const SIGN_IN_URL = "/.auth/login/aad";
  const SIGN_IN_CODE = "portal-sign-in-required";
  const SIGN_IN_SENTENCE = "Your sign-in has ended.";
  const nativeFetch = globalThis.fetch ? globalThis.fetch.bind(globalThis) : null;
  let signInUrl = SIGN_IN_URL;
  let lastProbe = 0;

  function isPortalApi(url) {
    try {
      const parsed = new URL(String(url), globalThis.location?.href || "http://localhost/");
      return parsed.origin === (globalThis.location?.origin || parsed.origin) && parsed.pathname.startsWith("/api/");
    } catch {
      return false;
    }
  }

  function signInLink() {
    const back = `${globalThis.location?.pathname || "/"}${globalThis.location?.search || ""}${globalThis.location?.hash || ""}`;
    return `${signInUrl}?post_login_redirect_uri=${encodeURIComponent(back)}`;
  }

  function showSignIn() {
    const doc = globalThis.document;
    if (!doc || !doc.body) return;
    let notice = doc.getElementById("portal-signin-notice");
    if (!notice) {
      notice = doc.createElement("div");
      notice.id = "portal-signin-notice";
      notice.setAttribute("role", "alert");
      notice.style.cssText =
        "position:sticky;top:0;z-index:1000;padding:10px 16px;background:var(--warn-bg,#fff4ce);color:var(--text,#201f1e);" +
        "border-bottom:1px solid var(--border,#c8c6c4);font-size:14px;";
      notice.appendChild(doc.createTextNode(`${SIGN_IN_SENTENCE} `));
      const link = doc.createElement("a");
      link.id = "portal-signin-link";
      link.textContent = "Sign in";
      notice.appendChild(link);
      doc.body.insertBefore(notice, doc.body.firstChild);
    }
    const link = doc.getElementById("portal-signin-link");
    if (link) link.setAttribute("href", signInLink());
  }

  function signInResponse() {
    return new Response(JSON.stringify({ error: "Sign in to use the portal.", code: SIGN_IN_CODE }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }

  // A call that fails with no answer at all may be the platform redirecting to the Microsoft sign-in page (a cross-origin
  // redirect the browser refuses). One light call that does not follow redirects tells that apart from being offline.
  async function checkSession() {
    if (!nativeFetch || Date.now() - lastProbe < 15000) return;
    lastProbe = Date.now();
    try {
      const probe = await nativeFetch("/api/me", { redirect: "manual", cache: "no-store", headers: { Accept: "application/json" } });
      if (probe.type === "opaqueredirect" || probe.status === 401) showSignIn();
    } catch {
      /* offline: nothing to say about sign-in */
    }
  }

  async function isSessionEnd(response) {
    if (response.status !== 401) return false;
    let body = null;
    try {
      body = await response.clone().json();
    } catch {
      return true; // the platform's own 401 is not JSON
    }
    return Boolean(body && body.code === SIGN_IN_CODE);
  }

  if (nativeFetch) {
    globalThis.fetch = async function (input, init) {
      const url = typeof input === "string" || input instanceof URL ? input : input?.url;
      if (!isPortalApi(url)) return nativeFetch(input, init);
      let response;
      try {
        response = await nativeFetch(input, init);
      } catch (error) {
        void checkSession();
        throw error;
      }
      if (await isSessionEnd(response)) {
        showSignIn();
        return signInResponse();
      }
      return response;
    };
  }

  // Who is signed in: a quiet name and a Sign out link, only when the platform does the signing in.
  function showWho(me) {
    const doc = globalThis.document;
    const actions = doc?.querySelector(".header-actions");
    if (!actions || !me || !me.signedIn || !me.signOutUrl || doc.getElementById("portal-user")) return;
    const who = doc.createElement("span");
    who.id = "portal-user";
    who.className = "tag";
    who.textContent = me.name || "Signed in";
    const out = doc.createElement("a");
    out.id = "portal-sign-out";
    out.className = "btn btn-sm";
    out.textContent = "Sign out";
    out.setAttribute("href", me.signOutUrl);
    actions.insertBefore(out, actions.firstChild);
    actions.insertBefore(who, out);
  }

  // What this person may see. The server enforces it (403/404); this only stops the page from offering what would be refused.
  //   - Azure resources (prerequisites, provisioning, Key Vault): administrators, and only when Azure provisioning is switched
  //     on (ENABLE_AZURE_DEPLOY). Lab setup stays for everyone: it chooses chapters and exports them, which needs neither.
  //   - Power Platform: administrators.
  //   - Email labs: when sending by email is switched on (ENABLE_GRAPH_EMAIL).
  //   - Inside tabs everyone sees: the assistant's connection form, and the Deployment Configuration, Key Vault, Azure / Entra
  //     ID, Email (SMTP) and Deployment Targets panels of Configuration, are for administrators. Brand profiles stay for everyone.
  // Until /api/me answers (or when it cannot), nothing is hidden: a person on their own computer sees what they always did.
  const ADMIN_PANEL_MARKERS = ["#config-status", "#cfg-keyvault-url", "#cfg-tenant", "#cfg-smtp-host", "#cfg-webapp"];
  const ADMIN_ELEMENTS = ["#agent-config-section"];
  let access = null;

  function tabAvailable(name) {
    if (!access) return true;
    if (name === "powerplatform") return access.isAdmin;
    if (name === "azure") return access.isAdmin && access.features.azureDeploy !== false;
    if (name === "email") return access.features.graphEmail !== false;
    return true;
  }

  function applyAccess(me) {
    const doc = globalThis.document;
    if (!doc || !me || typeof me.isAdmin !== "boolean") return;
    access = { isAdmin: me.isAdmin, features: me.features && typeof me.features === "object" ? me.features : {} };

    if (!access.isAdmin) {
      const hide = (el) => {
        el.hidden = true;
        el.style.display = "none";
      };
      for (const selector of ADMIN_PANEL_MARKERS) {
        const marker = doc.querySelector(selector);
        const panel = marker && (marker.closest ? marker.closest(".panel") : null);
        if (panel) hide(panel);
      }
      for (const selector of ADMIN_ELEMENTS) {
        const el = doc.querySelector(selector);
        if (el) hide(el);
      }
    }

    // A group button with no tab left goes away; another points at its first tab that is left.
    for (const button of doc.querySelectorAll(".tab-group")) {
      const tabs = [...doc.querySelectorAll(".tab")].filter((tab) => tab.dataset.group === button.dataset.group && tabAvailable(tab.dataset.tab));
      const item = button.closest ? button.closest("li") : null;
      if (tabs.length === 0) {
        (item || button).hidden = true;
      } else {
        (item || button).hidden = false;
        button.dataset.firstTab = tabs[0].dataset.tab;
      }
    }

    // Show the tabs that are left; a tab that is no longer available gives way to the first one. Nothing is re-run when
    // nothing is hidden, so a person on their own computer gets exactly the page they always had.
    const tabs = [...doc.querySelectorAll(".tab")];
    if (tabs.some((tab) => !tabAvailable(tab.dataset.tab))) {
      const active = tabs.find((tab) => tab.classList.contains("active"));
      const name = active && active.dataset.tab;
      if (name && !tabAvailable(name) && typeof globalThis.setActiveTab === "function") {
        globalThis.setActiveTab("labbuilder", { updateHash: false });
      } else if (name && typeof globalThis.showTabGroup === "function") {
        globalThis.showTabGroup(active.dataset.group, name);
      }
    }
  }

  async function loadMe() {
    try {
      const response = await globalThis.fetch("/api/me", { cache: "no-store" });
      if (!response.ok) return null;
      const me = await response.json();
      if (me && typeof me.signInUrl === "string" && me.signInUrl.startsWith("/")) signInUrl = me.signInUrl;
      showWho(me);
      applyAccess(me);
      return me;
    } catch {
      return null;
    }
  }

  globalThis.portalAccess = { tabAvailable, isAdmin: () => (access ? access.isAdmin : true) };
  const session = { showSignIn, loadMe, signInLink, ready: Promise.resolve(null) };
  globalThis.portalSession = session;
  if (globalThis.document) {
    const start = () => {
      session.ready = loadMe();
    };
    if (globalThis.document.readyState === "loading") globalThis.document.addEventListener("DOMContentLoaded", start);
    else start();
  }
})();
