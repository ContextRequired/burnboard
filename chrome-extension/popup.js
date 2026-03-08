// LinkedIn Voice Commenter – Popup

// Check configuration status
chrome.storage.sync.get(
  ["apiKey", "substackUrl", "voiceNotes"],
  (result) => {
    const apiStatus = document.getElementById("apiStatus");
    const voiceStatus = document.getElementById("voiceStatus");

    if (result.apiKey) {
      apiStatus.innerHTML = '<span class="status-dot dot-green"></span>Configured';
    }

    if (result.substackUrl || result.voiceNotes) {
      const parts = [];
      if (result.substackUrl) parts.push("Substack");
      if (result.voiceNotes) parts.push("Voice notes");
      voiceStatus.innerHTML = `<span class="status-dot dot-green"></span>${parts.join(" + ")}`;
    }
  }
);

// Get post/draft counts
chrome.runtime.sendMessage({ type: "GET_POSTS" }, (response) => {
  if (response?.posts) {
    document.getElementById("postsScanned").textContent = response.posts.length;
  }
});

// Open side panel
document.getElementById("openPanel").addEventListener("click", () => {
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    if (tabs[0]) {
      chrome.sidePanel.open({ windowId: tabs[0].windowId });
      window.close();
    }
  });
});

// Open settings
document.getElementById("openSettings").addEventListener("click", () => {
  chrome.runtime.openOptionsPage();
  window.close();
});
