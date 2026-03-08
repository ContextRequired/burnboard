// LinkedIn Voice Commenter – Options Page

const fields = [
  "apiKey",
  "substackUrl",
  "voiceNotes",
  "commentStyle",
  "topicsOfInterest",
];

// Load saved settings
chrome.storage.sync.get(fields, (result) => {
  for (const field of fields) {
    const el = document.getElementById(field);
    if (el && result[field]) {
      el.value = result[field];
    }
  }
});

// Save settings
document.getElementById("saveBtn").addEventListener("click", () => {
  const values = {};
  for (const field of fields) {
    values[field] = document.getElementById(field).value.trim();
  }

  chrome.storage.sync.set(values, () => {
    showStatus("saveStatus", "Settings saved successfully!", "success");
  });
});

// Fetch Substack
document.getElementById("fetchSubstack").addEventListener("click", async () => {
  const url = document.getElementById("substackUrl").value.trim();
  if (!url) {
    showStatus("substackStatus", "Please enter a Substack URL first.", "error");
    return;
  }

  const statusEl = document.getElementById("substackStatus");
  statusEl.textContent = "Fetching articles...";
  statusEl.className = "substack-status";

  chrome.runtime.sendMessage(
    { type: "FETCH_SUBSTACK", url },
    (response) => {
      if (response?.success) {
        statusEl.textContent = `Fetched ${response.articleCount} articles successfully! Your voice profile is ready.`;
        statusEl.style.color = "#155724";
      } else {
        statusEl.textContent = `Error: ${response?.error || "Failed to fetch"}. Make sure the URL is correct and the Substack is public.`;
        statusEl.style.color = "#721c24";
      }
    }
  );
});

function showStatus(id, message, type) {
  const el = document.getElementById(id);
  el.textContent = message;
  el.className = `status ${type}`;
  setTimeout(() => {
    el.className = "status";
  }, 3000);
}
