// LinkedIn Voice Commenter - Content Script
// Scans LinkedIn feed, extracts posts, injects comment UI

(function () {
  "use strict";

  const SCAN_INTERVAL_MS = 5000;
  const PROCESSED_ATTR = "data-lvc-processed";
  let sidebarOpen = false;

  // ---- Post Extraction ----

  function extractPosts() {
    const postElements = document.querySelectorAll(
      `.feed-shared-update-v2:not([${PROCESSED_ATTR}])`
    );
    const posts = [];

    postElements.forEach((el) => {
      try {
        const post = parsePostElement(el);
        if (post) {
          el.setAttribute(PROCESSED_ATTR, "true");
          posts.push(post);
        }
      } catch (e) {
        console.warn("[LVC] Error parsing post:", e);
      }
    });

    return posts;
  }

  function parsePostElement(el) {
    // Author name
    const authorEl =
      el.querySelector(".update-components-actor__name .visually-hidden") ||
      el.querySelector(".update-components-actor__title .visually-hidden") ||
      el.querySelector(
        '.update-components-actor__meta-link span[aria-hidden="true"]'
      ) ||
      el.querySelector(".update-components-actor__name");
    const authorName = authorEl ? authorEl.textContent.trim() : "Unknown";

    // Author headline
    const headlineEl =
      el.querySelector(".update-components-actor__description") ||
      el.querySelector(".update-components-actor__supplementary-actor-info");
    const authorHeadline = headlineEl ? headlineEl.textContent.trim() : "";

    // Post text content
    const contentEl =
      el.querySelector(".feed-shared-update-v2__description") ||
      el.querySelector(".update-components-text") ||
      el.querySelector(".feed-shared-text");
    let postText = "";
    if (contentEl) {
      // Click "see more" if available
      const seeMore = contentEl.querySelector(
        ".feed-shared-inline-show-more-text button"
      );
      if (seeMore) seeMore.click();
      postText = contentEl.innerText.trim();
    }

    if (!postText || postText.length < 20) return null;

    // Engagement metrics
    const likesEl =
      el.querySelector(".social-details-social-counts__reactions-count") ||
      el.querySelector(
        ".social-details-social-counts__social-proof-fallback-number"
      );
    const likes = likesEl ? parseEngagementCount(likesEl.textContent) : 0;

    const commentsEl = el.querySelector(
      'button[aria-label*="comment"] span.social-details-social-counts__comments-count, .social-details-social-counts__comments'
    );
    const comments = commentsEl
      ? parseEngagementCount(commentsEl.textContent)
      : 0;

    const repostsEl = el.querySelector(
      ".social-details-social-counts__item--with-social-proof"
    );
    const reposts = repostsEl
      ? parseEngagementCount(repostsEl.textContent)
      : 0;

    // Timestamp
    const timeEl = el.querySelector(
      ".update-components-actor__sub-description .visually-hidden"
    );
    const timestamp = timeEl ? timeEl.textContent.trim() : "";

    // Profile URL
    const profileLink = el.querySelector(
      ".update-components-actor__meta-link, .update-components-actor__container-link"
    );
    const authorUrl = profileLink ? profileLink.href : "";

    // Post URL (urn)
    const urn = el.getAttribute("data-urn") || "";
    const postId = urn.replace("urn:li:activity:", "");

    // Comment button reference
    const commentButton = el.querySelector(
      'button[aria-label*="Comment"], button.comment-button'
    );

    // Follower / connection count (sometimes visible in headline)
    const followerEl = el.querySelector(
      ".update-components-actor__supplementary-actor-info, .update-components-actor__sub-description"
    );
    const followerText = followerEl ? followerEl.textContent.trim() : "";
    const authorFollowers = parseFollowerCount(followerText);

    // Whether this was a promoted/suggested post (indicates broader reach)
    const isSuggested =
      !!el.querySelector(".feed-shared-actor__sub-description--suggested") ||
      followerText.toLowerCase().includes("suggested");

    // Engagement velocity: ratio of engagement to post age
    const engagementVelocity = computeEngagementVelocity(
      likes + comments * 2 + reposts * 3,
      timestamp
    );

    return {
      id: postId || `post-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      authorName,
      authorHeadline,
      authorUrl,
      postText,
      likes,
      comments,
      reposts,
      timestamp,
      authorFollowers,
      isSuggested,
      engagementVelocity,
      element: el,
      commentButton,
    };
  }

  function parseEngagementCount(text) {
    if (!text) return 0;
    text = text.trim().replace(/,/g, "");
    if (text.includes("K") || text.includes("k"))
      return Math.round(parseFloat(text) * 1000);
    if (text.includes("M") || text.includes("m"))
      return Math.round(parseFloat(text) * 1000000);
    return parseInt(text, 10) || 0;
  }

  function parseFollowerCount(text) {
    if (!text) return 0;
    const match = text.match(/([\d,.]+)\s*[KkMm]?\s*(follower|connection)/i);
    if (!match) return 0;
    return parseEngagementCount(match[1] + (text.match(/[KkMm](?=\s*(follower|connection))/)?.[0] || ""));
  }

  function computeEngagementVelocity(totalEngagement, timestamp) {
    // Estimate hours since posting from timestamp string
    let hours = 48; // default fallback
    if (!timestamp) return totalEngagement / hours;

    const ts = timestamp.toLowerCase();
    if (ts.includes("now") || ts.includes("just")) hours = 0.1;
    else if (ts.includes("min")) {
      const m = parseInt(ts) || 30;
      hours = m / 60;
    } else if (ts.includes("h")) {
      hours = parseInt(ts) || 1;
    } else if (ts.includes("d")) {
      hours = (parseInt(ts) || 1) * 24;
    } else if (ts.includes("w")) {
      hours = (parseInt(ts) || 1) * 168;
    } else if (ts.includes("mo")) {
      hours = (parseInt(ts) || 1) * 720;
    }

    return hours > 0 ? totalEngagement / hours : totalEngagement * 10;
  }

  // ---- Post Scoring ----

  function scorePost(post) {
    let score = 0;

    // Engagement signals
    score += Math.min(post.likes, 500) * 0.3;
    score += Math.min(post.comments, 200) * 0.5;
    score += Math.min(post.reposts, 100) * 0.4;

    // Content length bonus (meatier posts = better for commenting)
    const wordCount = post.postText.split(/\s+/).length;
    if (wordCount > 50) score += 15;
    if (wordCount > 150) score += 10;

    // Recency bonus
    if (
      post.timestamp.includes("h") ||
      post.timestamp.includes("min") ||
      post.timestamp.includes("now")
    ) {
      score += 20;
    } else if (post.timestamp.includes("1d") || post.timestamp.includes("1 day")) {
      score += 10;
    }

    // Penalize very short posts (less value for commentary)
    if (wordCount < 15) score -= 20;

    // Bonus for posts that ask questions
    if (post.postText.includes("?")) score += 10;

    // Bonus for posts with opinions / hot takes
    const opinionSignals = [
      "I think",
      "I believe",
      "unpopular opinion",
      "hot take",
      "disagree",
      "controversial",
      "here's why",
      "the truth is",
    ];
    for (const signal of opinionSignals) {
      if (post.postText.toLowerCase().includes(signal.toLowerCase())) {
        score += 8;
        break;
      }
    }

    return Math.max(0, Math.round(score));
  }

  // ---- Trending / Growth Scoring ----

  function trendingScore(post) {
    let score = 0;

    // Engagement velocity is the primary signal for trending
    score += Math.min(post.engagementVelocity || 0, 200) * 0.5;

    // High absolute engagement = large audience exposure
    score += Math.min(post.likes, 1000) * 0.1;
    score += Math.min(post.comments, 300) * 0.3;
    score += Math.min(post.reposts, 200) * 0.2;

    // Author with large following = more eyeballs on your comment
    if (post.authorFollowers > 50000) score += 30;
    else if (post.authorFollowers > 10000) score += 20;
    else if (post.authorFollowers > 5000) score += 10;

    // Suggested posts have algorithmic boost — riding that wave helps
    if (post.isSuggested) score += 15;

    // Strong recency bonus — commenting early on trending posts is key
    const ts = (post.timestamp || "").toLowerCase();
    if (ts.includes("now") || ts.includes("min") || ts.includes("just"))
      score += 30;
    else if (ts.includes("h")) {
      const h = parseInt(ts) || 1;
      if (h <= 2) score += 25;
      else if (h <= 6) score += 15;
      else if (h <= 12) score += 8;
    }

    // Early viral detection: high engagement in short time
    if (post.engagementVelocity > 50) score += 20;
    if (post.engagementVelocity > 100) score += 15;

    // Posts with many comments already = harder to stand out
    if (post.comments > 100) score -= 10;
    if (post.comments > 300) score -= 15;

    // Bonus for discussion-worthy posts (questions, opinions)
    if (post.postText.includes("?")) score += 8;
    const wordCount = post.postText.split(/\s+/).length;
    if (wordCount > 50 && wordCount < 300) score += 5;

    return Math.max(0, Math.round(score));
  }

  // ---- Communication with background / sidepanel ----

  function sendPostsToBackground(posts) {
    const serializable = posts.map(({ element, commentButton, ...rest }) => rest);
    chrome.runtime.sendMessage({
      type: "POSTS_EXTRACTED",
      posts: serializable,
    });
  }

  // Listen for messages from sidepanel / background
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === "SCAN_FEED") {
      const posts = scanAndScore();
      sendPostsToBackground(posts);
      sendResponse({ count: posts.length });
    }

    if (msg.type === "INSERT_COMMENT") {
      insertComment(msg.postId, msg.comment);
      sendResponse({ success: true });
    }

    if (msg.type === "HIGHLIGHT_POST") {
      highlightPost(msg.postId);
      sendResponse({ success: true });
    }

    return true;
  });

  // ---- Comment Insertion ----

  function insertComment(postId, commentText) {
    const postEl = findPostElement(postId);
    if (!postEl) {
      console.warn("[LVC] Could not find post element for", postId);
      return;
    }

    // Click the comment button to open comment box
    const commentBtn = postEl.querySelector(
      'button[aria-label*="Comment"], button[aria-label*="comment"]'
    );
    if (commentBtn) {
      commentBtn.click();

      // Wait for comment box to appear, then insert text
      setTimeout(() => {
        const commentBox = postEl.querySelector(
          '.comments-comment-texteditor .ql-editor, .comments-comment-box__form .ql-editor, div[data-placeholder="Add a comment…"]'
        );
        if (commentBox) {
          commentBox.focus();
          commentBox.innerHTML = `<p>${escapeHtml(commentText)}</p>`;
          // Trigger input event so LinkedIn registers the change
          commentBox.dispatchEvent(new Event("input", { bubbles: true }));
          // Scroll to the comment box
          commentBox.scrollIntoView({ behavior: "smooth", block: "center" });
        } else {
          console.warn("[LVC] Could not find comment input box");
        }
      }, 800);
    }
  }

  function escapeHtml(text) {
    const div = document.createElement("div");
    div.textContent = text;
    return div.innerHTML;
  }

  function findPostElement(postId) {
    // Try by data-urn first
    const byUrn = document.querySelector(
      `[data-urn="urn:li:activity:${postId}"]`
    );
    if (byUrn) return byUrn;

    // Fallback: scan processed posts
    const allPosts = document.querySelectorAll(
      `.feed-shared-update-v2[${PROCESSED_ATTR}]`
    );
    for (const el of allPosts) {
      const urn = el.getAttribute("data-urn") || "";
      if (urn.includes(postId)) return el;
    }
    return null;
  }

  function highlightPost(postId) {
    // Remove any existing highlights
    document
      .querySelectorAll(".lvc-highlighted")
      .forEach((el) => el.classList.remove("lvc-highlighted"));

    const postEl = findPostElement(postId);
    if (postEl) {
      postEl.classList.add("lvc-highlighted");
      postEl.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }

  // ---- Main scan loop ----

  function scanAndScore() {
    const posts = extractPosts();
    return posts
      .map((p) => ({
        ...p,
        score: scorePost(p),
        trendingScore: trendingScore(p),
      }))
      .sort((a, b) => b.score - a.score);
  }

  // Initial scan + periodic rescan
  function startScanning() {
    setTimeout(() => {
      const posts = scanAndScore();
      if (posts.length > 0) {
        sendPostsToBackground(posts);
      }
    }, 2000);

    setInterval(() => {
      const posts = scanAndScore();
      if (posts.length > 0) {
        sendPostsToBackground(posts);
      }
    }, SCAN_INTERVAL_MS);
  }

  // Inject floating action button
  function injectFAB() {
    if (document.getElementById("lvc-fab")) return;
    const fab = document.createElement("button");
    fab.id = "lvc-fab";
    fab.innerHTML = `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>`;
    fab.title = "LinkedIn Voice Commenter – Open Panel";
    fab.addEventListener("click", () => {
      chrome.runtime.sendMessage({ type: "OPEN_SIDE_PANEL" });
    });
    document.body.appendChild(fab);
  }

  // Start
  if (window.location.hostname === "www.linkedin.com") {
    injectFAB();
    startScanning();
  }
})();
