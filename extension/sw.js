// The service worker deliberately does almost nothing: the engine runs in a normal
// extension tab (app.html), because an MV3 worker can be evicted mid-download. Its
// whole job is opening — or re-focusing — that one tab.

const APP_PATH = 'app.html';

// Why not chrome.tabs.query({ url }): without the "tabs" permission Chrome strips url
// (and title) from every Tab it returns, including the extension's own pages, so both
// query({url}) and the query({})-then-compare fallback match nothing and every click
// would open a duplicate tab. Verified against Chromium under an unpacked load.
// runtime.getContexts only ever reports this extension's own contexts, so it needs no
// permission at all and still gives us the tabId. Requires Chrome 116+; the manifest
// floor is 122.
async function findAppTabId() {
  const url = chrome.runtime.getURL(APP_PATH);
  const contexts = await chrome.runtime.getContexts({ contextTypes: ['TAB'] });
  return contexts.find((c) => c.documentUrl === url)?.tabId;
}

async function openApp() {
  const tabId = await findAppTabId();
  if (tabId !== undefined) {
    try {
      const tab = await chrome.tabs.update(tabId, { active: true });
      // Bring the window forward too, otherwise re-focusing a tab in a background
      // window looks like nothing happened.
      if (tab?.windowId !== undefined) await chrome.windows.update(tab.windowId, { focused: true });
      return tab;
    } catch {
      // Tab vanished between the lookup and the update — fall through and create one.
    }
  }
  return chrome.tabs.create({ url: chrome.runtime.getURL(APP_PATH) });
}

chrome.action.onClicked.addListener(openApp);
chrome.runtime.onInstalled.addListener((d) => {
  if (d.reason === 'install') openApp();
});
