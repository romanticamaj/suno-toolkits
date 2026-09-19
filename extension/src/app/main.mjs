// Task 1.1 shell: prove the module graph loads in the extension tab and that the
// running build's version is visible, so a stale unpacked load is obvious at a glance.
document.getElementById('version').textContent = 'v' + chrome.runtime.getManifest().version;
