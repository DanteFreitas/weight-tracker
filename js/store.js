// Local cache + offline queue + OneDrive (app folder) sync.
import { CONFIG } from "./config.js";
import { DEFAULT_SETTINGS, applyOps, parseCSV, toCSV } from "./core.js";

const K = {
  server: "wt.server", etag: "wt.etag", pending: "wt.pending",
  settings: "wt.settings", lastSync: "wt.lastSync", lastAdded: "wt.lastAdded",
};
const load = (k, d) => { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } };
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage full or blocked */ } };

class NeedSignIn extends Error {}
const baseUrl = () => location.origin + location.pathname.replace(/index\.html$/, "");

// ───────────────────────────── Auth ─────────────────────────────
export class Auth {
  constructor() { this.enabled = !!CONFIG.clientId && !!window.msal; this.msal = null; this.needsInteraction = false; this.error = null; }

  async init() {
    if (!this.enabled) return;
    this.msal = new msal.PublicClientApplication({
      auth: { clientId: CONFIG.clientId, authority: CONFIG.authority, redirectUri: baseUrl(), postLogoutRedirectUri: baseUrl() },
      cache: { cacheLocation: "localStorage" },
    });
    await this.msal.initialize();
    try {
      const r = await this.msal.handleRedirectPromise();
      if (r && r.account) this.msal.setActiveAccount(r.account);
    } catch (e) { this.error = e; console.warn("Sign-in response error", e); }
    const acc = this.msal.getActiveAccount() || this.msal.getAllAccounts()[0];
    if (acc) this.msal.setActiveAccount(acc);
  }

  get account() { return this.msal ? this.msal.getActiveAccount() : null; }
  signIn() { return this.msal.loginRedirect({ scopes: CONFIG.scopes, prompt: "select_account" }); }
  reauth() { return this.msal.acquireTokenRedirect({ scopes: CONFIG.scopes, account: this.account }); }
  signOut() { return this.msal.logoutRedirect({ account: this.account }); }

  async getToken() {
    const account = this.account;
    if (!account) throw new NeedSignIn();
    try {
      const r = await this.msal.acquireTokenSilent({ scopes: CONFIG.scopes, account });
      this.needsInteraction = false;
      return r.accessToken;
    } catch (e) {
      if (e instanceof msal.InteractionRequiredAuthError || /interaction|login_required|consent|no_tokens/i.test(e.errorCode || "")) {
        this.needsInteraction = true; throw new NeedSignIn();
      }
      throw e;
    }
  }
}

// ───────────────────────────── OneDrive ─────────────────────────────
const ROOT = "https://graph.microsoft.com/v1.0/me/drive/special/approot";
class Drive {
  constructor(auth) { this.auth = auth; }
  async req(path, opts = {}) {
    const token = await this.auth.getToken();
    return fetch(ROOT + path, { ...opts, headers: { Authorization: "Bearer " + token, ...(opts.headers || {}) } });
  }
  async read(name) {
    const r = await this.req(`:/${encodeURIComponent(name)}?select=eTag,@microsoft.graph.downloadUrl`);
    if (r.status === 404) return { exists: false };
    if (!r.ok) throw new Error(`OneDrive read failed (${r.status})`);
    const meta = await r.json();
    const c = await fetch(meta["@microsoft.graph.downloadUrl"], { cache: "no-store" });
    if (!c.ok) throw new Error(`OneDrive download failed (${c.status})`);
    return { exists: true, etag: meta.eTag, text: await c.text() };
  }
  /** Returns { ok, conflict, etag }. etag null = create only if missing. */
  async write(name, text, etag, type = "text/csv") {
    const qs = etag ? "" : "?@microsoft.graph.conflictBehavior=fail";
    const headers = { "Content-Type": type };
    if (etag) headers["If-Match"] = etag;
    const r = await this.req(`:/${encodeURIComponent(name)}:/content${qs}`, { method: "PUT", headers, body: text });
    if (r.status === 412 || r.status === 409) return { ok: false, conflict: true };
    if (!r.ok) throw new Error(`OneDrive save failed (${r.status})`);
    const j = await r.json();
    return { ok: true, etag: j.eTag };
  }
}

// ───────────────────────────── Store ─────────────────────────────
export class Store extends EventTarget {
  constructor(auth) {
    super();
    this.auth = auth; this.drive = new Drive(auth);
    // migrate entries cached by v1 (single "fat" field = gym scale)
    const mig = e => { if (e && "fat" in e) { const { fat, ...rest } = e; return { fatGym: fat, fatHome: null, neck: null, ...rest }; } return e; };
    this.server = load(K.server, []).map(mig);
    this.pending = load(K.pending, []).map(o => o.type === "upsert" ? { ...o, entry: mig(o.entry) } : o);
    const ls = load(K.settings, {});
    this.settings = { ...DEFAULT_SETTINGS, ...ls, measShow: { ...DEFAULT_SETTINGS.measShow, ...(ls.measShow || {}) } };
    this.settingsDirty = load("wt.settingsDirty", false);
    this.lastAdded = load(K.lastAdded, null);
    this.lastSync = load(K.lastSync, null);
    this.status = "idle"; this.statusDetail = "";
    this._syncing = null; this._again = false; this._timer = null;
  }

  get entries() { return applyOps(this.server, this.pending); }
  get mode() { return this.auth.enabled ? "onedrive" : "local"; }

  _persist() {
    save(K.server, this.server); save(K.pending, this.pending); save(K.settings, this.settings);
    save("wt.settingsDirty", this.settingsDirty); save(K.lastAdded, this.lastAdded); save(K.lastSync, this.lastSync);
  }
  _emit(type = "change") { this.dispatchEvent(new Event(type)); }
  _setStatus(s, detail = "") { this.status = s; this.statusDetail = detail; this._emit("status"); }

  // ---- mutations (always succeed locally, sync later) ----
  add(entry) { this.pending.push({ type: "upsert", entry }); this.lastAdded = entry.id; this._changed(); }
  update(entry) { this.pending.push({ type: "upsert", entry }); this._changed(); }
  remove(id) { this.pending.push({ type: "delete", id }); if (this.lastAdded === id) this.lastAdded = null; this._changed(); }
  importEntries(list) { for (const entry of list) this.pending.push({ type: "upsert", entry }); this._changed(); }
  canUndo() { return !!this.lastAdded && this.entries.some(e => e.id === this.lastAdded); }
  undoLast() { if (!this.canUndo()) return null; const e = this.entries.find(x => x.id === this.lastAdded); this.remove(e.id); return e; }
  setSettings(patch) {
    this.settings = { ...this.settings, ...patch, updatedAt: Date.now() };
    this.settingsDirty = true; this._changed();
  }
  _changed() {
    if (this.mode === "local") { this.server = this.entries; this.pending = []; }
    this._persist(); this._emit(); this.scheduleSync(400);
  }

  scheduleSync(ms = 0) { clearTimeout(this._timer); this._timer = setTimeout(() => this.sync(), ms); }

  // ---- sync ----
  async sync() {
    if (this.mode === "local") { this._setStatus("local"); return; }
    if (this._syncing) { this._again = true; return this._syncing; }
    const run = async () => {
      do {
        this._again = false;
        if (!navigator.onLine) { this._setStatus("offline"); break; }
        if (!this.auth.account) { this._setStatus("signed-out"); break; }
        this._setStatus("syncing");
        try {
          await this._syncData();
          await this._syncSettings();
          this.lastSync = Date.now(); this._persist();
          this._setStatus("synced");
        } catch (e) {
          if (e instanceof NeedSignIn) this._setStatus("signed-out", "Session expired");
          else if (e instanceof TypeError) { console.warn("network error", e); this._setStatus("offline"); }
          else { console.error(e); this._setStatus("error", e.message); }
          break;
        }
      } while (this._again);
    };
    this._syncing = run().finally(() => { this._syncing = null; });
    return this._syncing;
  }

  async _syncData() {
    for (let attempt = 0; attempt < 5; attempt++) {
      const ops = this.pending.slice();
      const f = await this.drive.read(CONFIG.dataFile);
      const base = f.exists ? parseCSV(f.text).entries : [];
      const merged = applyOps(base, ops);
      const text = toCSV(merged);
      if (!f.exists || ops.length || text !== f.text) {
        if (!f.exists && !merged.length) { this.server = []; this._persist(); this._emit(); return; }
        const w = await this.drive.write(CONFIG.dataFile, text, f.exists ? f.etag : null);
        if (w.conflict) continue; // file changed on another device - re-read and re-apply
      }
      this.server = merged;
      this.pending = this.pending.slice(ops.length);
      this._persist(); this._emit();
      return;
    }
    throw new Error("Could not save after several attempts (file busy).");
  }

  async _syncSettings() {
    const f = await this.drive.read(CONFIG.settingsFile);
    let remote = null;
    if (f.exists) { try { remote = JSON.parse(f.text); } catch { remote = null; } }
    const localT = this.settings.updatedAt || 0, remoteT = (remote && remote.updatedAt) || 0;
    if (remote && remoteT > localT) {
      this.settings = { ...DEFAULT_SETTINGS, ...remote, measShow: { ...DEFAULT_SETTINGS.measShow, ...(remote.measShow || {}) } };
      this.settingsDirty = false;
      this._persist(); this._emit();
    } else if (!remote || (this.settingsDirty && localT > remoteT)) {
      await this.drive.write(CONFIG.settingsFile, JSON.stringify(this.settings, null, 2), f.exists ? f.etag : null, "application/json");
      this.settingsDirty = false; this._persist();
    }
  }
}
