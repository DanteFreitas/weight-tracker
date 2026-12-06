// ─────────────────────────────────────────────────────────────────────────────
//  The only file you need to edit.
//  Paste the "Application (client) ID" from your Microsoft app registration
//  between the quotes below (see README.md, step 2). It is a public identifier,
//  not a password - it is safe for it to be visible on GitHub.
//  While it is empty, the app runs in local-only mode (no OneDrive sync).
// ─────────────────────────────────────────────────────────────────────────────
export const CONFIG = {
  clientId: "fb73f87b-6662-4cd1-b327-128b78ef324c",

  // No need to change anything below.
  authority: "https://login.microsoftonline.com/consumers", // personal Microsoft accounts
  scopes: ["Files.ReadWrite.AppFolder"],                   // only the app's own folder
  dataFile: "weight-log.csv",
  settingsFile: "settings.json",
};
