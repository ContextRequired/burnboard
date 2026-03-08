// LinkedIn Voice Commenter – Side Panel

let posts = [];
let trendingPosts = [];
let drafts = {}; // postId -> draft text
let generatingFor = null;
let activeTab = "feed";

// ---- Init ----

document.getElementById("scanBtn").addEventListener("click", scanFeed);
document.getElementById("rankBtn").addEventListener("click", () => {
  if (activeTab === "trending") {
    analyzeGrowth();
  } else {
    rankWithAI();
  }
});
document.getElementById("settingsBtn").addEventListener("click", () => {
  chrome.runtime.openOptionsPage();
});

// Tab switching
document.querySelectorAll(".tab-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    activeTab = btn.dataset.tab;
    document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    document.querySelectorAll(".tab-content").forEach((t) => t.classList.remove("active"));
    document.getElementById(activeTab === "feed" ? "feedTab" : "trendingTab").classList.add("active");

    // Update the AI Rank button label based on tab
    document.getElementById("rankBtn").textContent =
      activeTab === "trending" ? "Growth AI" : "AI Rank";

    if (activeTab === "trending" && trendingPosts.length === 0 && posts.length > 0) {
      loadTrending();
    }
  });
});

// Load existing posts from background
chrome.runtime.sendMessage({ type: "GET_POSTS" }, (response) => {
  if (response?.posts?.length > 0) {
    posts = response.posts;
    renderPosts();
  }
});

// Listen for live updates from content script via background
chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === "POSTS_UPDATED") {
    // Merge new posts
    const existingIds = new Set(posts.map((p) => p.id));
    const newPosts = (msg.posts || []).filter((p) => !existingIds.has(p.id));
    posts = [...posts, ...newPosts]
      .sort((a, b) => (b.score || 0) - (a.score || 0))
      .slice(0, 50);
    renderPosts();
    // Also refresh trending view if it has posts
    if (trendingPosts.length > 0) {
      loadTrending();
    }
  }
});

// ---- Actions ----

function scanFeed() {
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    const tab = tabs[0];
    if (!tab || !tab.url?.includes("linkedin.com")) {
      showToast("Navigate to LinkedIn first");
      return;
    }
    chrome.tabs.sendMessage(tab.id, { type: "SCAN_FEED" }, (response) => {
      if (response?.count > 0) {
        showToast(`Found ${response.count} new posts`);
      } else {
        showToast("No new posts found — scroll your feed and try again");
      }
    });
  });
}

function rankWithAI() {
  if (posts.length === 0) {
    showToast("Scan posts first");
    return;
  }
  showToast("Ranking posts with AI...");
  chrome.runtime.sendMessage({ type: "EVALUATE_RELEVANCE" }, (response) => {
    if (response?.posts) {
      posts = response.posts;
      renderPosts();
      showToast("Posts ranked by relevance!");
    }
  });
}

async function generateDraft(postId) {
  const post = posts.find((p) => p.id === postId);
  if (!post) return;

  generatingFor = postId;
  renderPosts();

  chrome.runtime.sendMessage(
    { type: "GENERATE_COMMENT", post },
    (response) => {
      generatingFor = null;
      if (response?.comment) {
        drafts[postId] = response.comment;
        renderPosts();
        updateDraftCount();
      } else if (response?.error) {
        showToast(`Error: ${response.error}`);
        renderPosts();
      }
    }
  );
}

function postComment(postId) {
  const draft = drafts[postId];
  if (!draft) return;

  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    const tab = tabs[0];
    if (!tab) return;
    chrome.tabs.sendMessage(
      tab.id,
      { type: "INSERT_COMMENT", postId, comment: draft },
      () => {
        showToast("Comment inserted! Review and hit Post on LinkedIn.");
      }
    );
  });
}

function highlightPost(postId) {
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    const tab = tabs[0];
    if (!tab) return;
    chrome.tabs.sendMessage(tab.id, { type: "HIGHLIGHT_POST", postId });
  });
}

function discardDraft(postId) {
  delete drafts[postId];
  renderPosts();
  updateDraftCount();
}

function regenerateDraft(postId) {
  delete drafts[postId];
  generateDraft(postId);
}

// ---- Trending ----

function loadTrending() {
  chrome.runtime.sendMessage({ type: "GET_TRENDING" }, (response) => {
    if (response?.posts?.length > 0) {
      trendingPosts = response.posts;
      renderTrending();
    }
  });
}

function analyzeGrowth() {
  if (posts.length === 0) {
    showToast("Scan posts first");
    return;
  }
  showToast("Analyzing growth potential with AI...");
  chrome.runtime.sendMessage({ type: "ANALYZE_TRENDING" }, (response) => {
    if (response?.posts) {
      trendingPosts = response.posts;
      renderTrending();
      showToast("Posts ranked by follower-growth potential!");
    } else if (response?.error) {
      showToast(`Error: ${response.error}`);
    }
  });
}

function generateGrowthDraft(postId) {
  const post = trendingPosts.find((p) => p.id === postId);
  if (!post) return;

  generatingFor = postId;
  renderTrending();

  chrome.runtime.sendMessage(
    { type: "GENERATE_GROWTH_COMMENT", post },
    (response) => {
      generatingFor = null;
      if (response?.comment) {
        drafts[postId] = response.comment;
        renderTrending();
        updateDraftCount();
      } else if (response?.error) {
        showToast(`Error: ${response.error}`);
        renderTrending();
      }
    }
  );
}

function renderTrending() {
  const listEl = document.getElementById("trendingList");
  const emptyEl = document.getElementById("trendingEmptyState");

  if (trendingPosts.length === 0) {
    emptyEl.style.display = "block";
    listEl.style.display = "none";
    return;
  }

  emptyEl.style.display = "none";
  listEl.style.display = "block";

  listEl.innerHTML = trendingPosts
    .slice(0, 20)
    .map((post, i) => renderTrendingCard(post, i))
    .join("");

  // Bind events
  listEl.querySelectorAll("[data-action]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const action = btn.dataset.action;
      const postId = btn.dataset.postId;
      if (action === "growth-generate") generateGrowthDraft(postId);
      if (action === "post") postComment(postId);
      if (action === "highlight") highlightPost(postId);
      if (action === "discard") {
        discardDraft(postId);
        renderTrending();
      }
      if (action === "regenerate-growth") {
        delete drafts[postId];
        generateGrowthDraft(postId);
      }
    });
  });

  // Bind textarea changes
  listEl.querySelectorAll(".draft-textarea").forEach((textarea) => {
    textarea.addEventListener("input", () => {
      drafts[textarea.dataset.postId] = textarea.value;
    });
  });
}

function renderTrendingCard(post, rank) {
  const isGenerating = generatingFor === post.id;
  const hasDraft = drafts[post.id];

  // Velocity bar width (cap at 100%)
  const velocityPct = Math.min((post.engagementVelocity || 0) / 100 * 100, 100);

  return `
    <div class="post-card">
      <div class="post-card-header">
        <div>
          <div class="post-author">
            ${rank < 3 ? '<span class="trending-badge">TRENDING</span> ' : ""}
            ${escapeHtml(post.authorName)}
          </div>
          ${post.authorHeadline ? `<div class="post-headline">${escapeHtml(post.authorHeadline)}</div>` : ""}
        </div>
        ${post.growthScore ? `<div class="growth-score">${post.growthScore}/10</div>` : `<div class="post-score score-medium">${Math.round(post.trendingScore || 0)}</div>`}
      </div>

      <div class="velocity-bar">
        <span>Velocity</span>
        <div class="velocity-bar-track">
          <div class="velocity-bar-fill" style="width:${velocityPct}%"></div>
        </div>
        <span>${Math.round(post.engagementVelocity || 0)}/hr</span>
      </div>

      <div class="post-preview">${escapeHtml(post.postText)}</div>

      <div class="post-engagement">
        <span>${post.likes || 0} likes</span>
        <span>${post.comments || 0} comments</span>
        <span>${post.reposts || 0} reposts</span>
        ${post.authorFollowers ? `<span>~${formatFollowers(post.authorFollowers)} followers</span>` : ""}
      </div>

      ${post.growthReason ? `
        <div class="growth-insight">
          <strong>Growth insight</strong>
          ${escapeHtml(post.growthReason)}
        </div>
      ` : ""}

      ${post.growthAngle ? `
        <div class="growth-insight">
          <strong>Best angle</strong>
          ${escapeHtml(post.growthAngle)}
        </div>
      ` : ""}

      ${isGenerating ? `<div class="loading"><div class="spinner"></div>Generating growth-optimized comment...</div>` : ""}

      ${hasDraft ? `
        <div class="draft-section">
          <div class="draft-label">Your Growth Comment</div>
          <textarea class="draft-textarea" data-post-id="${post.id}">${escapeHtml(drafts[post.id])}</textarea>
          <div class="draft-actions">
            <button class="draft-btn draft-btn-primary" data-action="post" data-post-id="${post.id}">Insert &amp; Post</button>
            <button class="draft-btn draft-btn-secondary" data-action="regenerate-growth" data-post-id="${post.id}">Regenerate</button>
            <button class="draft-btn draft-btn-danger" data-action="discard" data-post-id="${post.id}">Discard</button>
          </div>
        </div>
      ` : ""}

      ${!hasDraft && !isGenerating ? `
        <div class="post-actions">
          <button class="post-action-btn" data-action="growth-generate" data-post-id="${post.id}">Growth Comment</button>
          <button class="post-action-btn secondary" data-action="highlight" data-post-id="${post.id}">View Post</button>
        </div>
      ` : ""}
    </div>
  `;
}

function formatFollowers(count) {
  if (count >= 1000000) return (count / 1000000).toFixed(1) + "M";
  if (count >= 1000) return (count / 1000).toFixed(1) + "K";
  return count.toString();
}

// ---- Rendering ----

function renderPosts() {
  const listEl = document.getElementById("postList");
  const emptyEl = document.getElementById("emptyState");

  if (posts.length === 0) {
    emptyEl.style.display = "block";
    listEl.style.display = "none";
    return;
  }

  emptyEl.style.display = "none";
  listEl.style.display = "block";

  listEl.innerHTML = posts
    .slice(0, 20)
    .map((post) => renderPostCard(post))
    .join("");

  // Bind events
  listEl.querySelectorAll("[data-action]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      const action = btn.dataset.action;
      const postId = btn.dataset.postId;
      if (action === "generate") generateDraft(postId);
      if (action === "post") postComment(postId);
      if (action === "highlight") highlightPost(postId);
      if (action === "discard") discardDraft(postId);
      if (action === "regenerate") regenerateDraft(postId);
    });
  });

  // Bind textarea changes
  listEl.querySelectorAll(".draft-textarea").forEach((textarea) => {
    textarea.addEventListener("input", (e) => {
      drafts[textarea.dataset.postId] = textarea.value;
    });
  });

  document.getElementById("postCount").textContent = `${posts.length} posts found`;
}

function renderPostCard(post) {
  const scoreClass =
    (post.score || 0) > 60
      ? "score-high"
      : (post.score || 0) > 30
        ? "score-medium"
        : "score-low";
  const scoreLabel = post.relevance
    ? `${Math.round(post.score)} (${post.relevance}/10)`
    : Math.round(post.score || 0);
  const isGenerating = generatingFor === post.id;
  const hasDraft = drafts[post.id];

  return `
    <div class="post-card">
      <div class="post-card-header">
        <div>
          <div class="post-author">${escapeHtml(post.authorName)}</div>
          ${post.authorHeadline ? `<div class="post-headline">${escapeHtml(post.authorHeadline)}</div>` : ""}
        </div>
        <div class="post-score ${scoreClass}">${scoreLabel}</div>
      </div>

      <div class="post-preview">${escapeHtml(post.postText)}</div>

      <div class="post-engagement">
        <span>${post.likes || 0} likes</span>
        <span>${post.comments || 0} comments</span>
        <span>${post.reposts || 0} reposts</span>
      </div>

      ${isGenerating ? `<div class="loading"><div class="spinner"></div>Generating draft in your voice...</div>` : ""}

      ${
        hasDraft
          ? `
        <div class="draft-section">
          <div class="draft-label">Your Draft Comment</div>
          <textarea class="draft-textarea" data-post-id="${post.id}">${escapeHtml(drafts[post.id])}</textarea>
          <div class="draft-actions">
            <button class="draft-btn draft-btn-primary" data-action="post" data-post-id="${post.id}">Insert &amp; Post</button>
            <button class="draft-btn draft-btn-secondary" data-action="regenerate" data-post-id="${post.id}">Regenerate</button>
            <button class="draft-btn draft-btn-danger" data-action="discard" data-post-id="${post.id}">Discard</button>
          </div>
        </div>
      `
          : ""
      }

      ${
        !hasDraft && !isGenerating
          ? `
        <div class="post-actions">
          <button class="post-action-btn" data-action="generate" data-post-id="${post.id}">Draft Comment</button>
          <button class="post-action-btn secondary" data-action="highlight" data-post-id="${post.id}">View Post</button>
        </div>
      `
          : ""
      }
    </div>
  `;
}

function updateDraftCount() {
  document.getElementById("draftCount").textContent = `${Object.keys(drafts).length} drafts`;
}

// ---- Utility ----

function escapeHtml(text) {
  const div = document.createElement("div");
  div.textContent = text || "";
  return div.innerHTML;
}

function showToast(message) {
  const existing = document.querySelector(".toast");
  if (existing) existing.remove();

  const toast = document.createElement("div");
  toast.className = "toast";
  toast.textContent = message;
  document.body.appendChild(toast);
  setTimeout(() => toast.remove(), 3000);
}
