/*
 * Runtime configuration for the mobile shell.
 *
 * Kept in an external file (instead of an inline <script> in
 * mobile-index.html) so the shell can enforce a strict Content-Security-Policy
 * without 'unsafe-inline' in script-src.
 *
 * Defaults to the official instance. Point these at your own server for a
 * self-hosted build.
 */
window.defaultSyncServer = "https://substandardnotes.com/api";
window.defaultFilesHost = "https://substandardnotes.com/api";
window.enabledUnfinishedFeatures = "" === 'true';
window.websocketUrl = "wss://substandardnotes.com/api";
window.purchaseUrl = "";
window.plansUrl = "";
window.dashboardUrl = "";
