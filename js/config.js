// ─────────────────────────────────────────────────────────────────────────────
//  The only file you need to edit.
//  Paste the "Application (client) ID" from your Microsoft app registration
//  between the quotes below (see README.md, step 2). It is a public identifier,
//  not a password - it is safe for it to be visible on GitHub.
//  While it is empty, the app runs in local-only mode (no OneDrive sync).
// ─────────────────────────────────────────────────────────────────────────────
export const CONFIG = {
  clientId: "f73609a1-aa97-47f7-a957-b7c66db9c7f2",

  // No need to change anything below.
  authority: "https://login.microsoftonline.com/consumers", // personal Microsoft accounts
  scopes: ["Files.ReadWrite.AppFolder"],                   // only the app's own folder
  dataFile: "weight-log.csv",
  settingsFile: "settings.json",
};
