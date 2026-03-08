// LinkedIn Voice Commenter – Background Service Worker

const CLAUDE_API_URL = "https://api.anthropic.com/v1/messages";

// In-memory store for current session
let cachedPosts = [];
let substackContent = "";
let voiceProfile = "";

// ---- Storage helpers ----

async function getSettings() {
  const result = await chrome.storage.sync.get([
    "apiKey",
    "substackUrl",
    "substackContent",
    "voiceNotes",
    "commentStyle",
    "topicsOfInterest",
  ]);
  return result;
}

async function saveSubstackContent(content) {
  substackContent = content;
  await chrome.storage.local.set({ cachedSubstackContent: content });
}

// ---- Substack Fetching ----

async function fetchSubstackFeed(substackUrl) {
  try {
    // Normalize URL to get the RSS feed
    let feedUrl = substackUrl.replace(/\/$/, "");
    if (!feedUrl.endsWith("/feed")) {
      feedUrl += "/feed";
    }

    const response = await fetch(feedUrl);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const text = await response.text();

    // Parse RSS XML
    const parser = new DOMParser();
    const xml = parser.parseFromString(text, "text/xml");
    const items = xml.querySelectorAll("item");

    const articles = [];
    items.forEach((item, i) => {
      if (i >= 10) return; // Limit to last 10 articles
      const title = item.querySelector("title")?.textContent || "";
      const description = item.querySelector("description")?.textContent || "";
      // Strip HTML from description
      const tempDiv = document.createElement("div");
      tempDiv.innerHTML = description;
      const plainText = tempDiv.textContent || tempDiv.innerText || "";

      articles.push({
        title,
        content: plainText.slice(0, 2000), // Limit per article
      });
    });

    const combined = articles
      .map((a) => `## ${a.title}\n${a.content}`)
      .join("\n\n---\n\n");

    await saveSubstackContent(combined);
    return { success: true, articleCount: articles.length };
  } catch (error) {
    console.error("[LVC] Substack fetch error:", error);
    return { success: false, error: error.message };
  }
}

// ---- Voice Profile Builder ----

function buildVoiceProfile(settings) {
  const parts = [];

  if (substackContent) {
    parts.push(
      `Here are excerpts from the user's Substack writing. Study the tone, vocabulary, sentence structure, recurring themes, and perspective:\n\n${substackContent.slice(0, 8000)}`
    );
  }

  if (settings.voiceNotes) {
    parts.push(
      `Additional voice/style notes from the user:\n${settings.voiceNotes}`
    );
  }

  if (settings.commentStyle) {
    parts.push(`Preferred comment style: ${settings.commentStyle}`);
  }

  if (settings.topicsOfInterest) {
    parts.push(
      `Topics the user is most interested in and knowledgeable about: ${settings.topicsOfInterest}`
    );
  }

  return parts.join("\n\n");
}

// ---- Claude API ----

async function generateComment(post, settings) {
  const apiKey = settings.apiKey;
  if (!apiKey) {
    return { error: "No API key configured. Please set your Claude API key in the extension options." };
  }

  const voice = buildVoiceProfile(settings);

  const systemPrompt = `You are a LinkedIn commenting assistant. Your job is to draft a thoughtful, engaging comment on a LinkedIn post that sounds authentically like the user.

${voice}

Rules for the comment:
- Write in the FIRST PERSON as the user
- Match the user's natural writing voice, tone, and vocabulary from their Substack
- Be substantive — add genuine value, insight, or a relevant personal experience
- Keep it concise (2-5 sentences typically, occasionally longer if the topic warrants it)
- Be conversational and authentic, not corporate or generic
- Never be sycophantic ("Great post!", "Love this!", "So true!") — add real substance
- If the user has relevant expertise/experience from their writing, weave it in naturally
- Engage with the specific content of the post, don't be generic
- When appropriate, ask a thoughtful follow-up question
- Do NOT use hashtags in comments
- Do NOT use emojis excessively (one is fine occasionally if it fits the user's style)
- Output ONLY the comment text, nothing else`;

  const userMessage = `Write a comment on this LinkedIn post:

Author: ${post.authorName}
${post.authorHeadline ? `Author's role: ${post.authorHeadline}` : ""}

Post content:
${post.postText}

Current engagement: ${post.likes} likes, ${post.comments} comments`;

  try {
    const response = await fetch(CLAUDE_API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
        "anthropic-dangerous-direct-browser-access": "true",
      },
      body: JSON.stringify({
        model: "claude-sonnet-4-20250514",
        max_tokens: 300,
        system: systemPrompt,
        messages: [{ role: "user", content: userMessage }],
      }),
    });

    if (!response.ok) {
      const errBody = await response.text();
      throw new Error(`API error ${response.status}: ${errBody}`);
    }

    const data = await response.json();
    const comment = data.content?.[0]?.text || "";
    return { comment };
  } catch (error) {
    console.error("[LVC] Claude API error:", error);
    return { error: error.message };
  }
}

async function evaluatePostRelevance(posts, settings) {
  const apiKey = settings.apiKey;
  if (!apiKey) return posts; // Return unfiltered if no API key

  const voice = buildVoiceProfile(settings);

  const postsForEval = posts.slice(0, 15).map((p, i) => ({
    index: i,
    author: p.authorName,
    headline: p.authorHeadline,
    text: p.postText.slice(0, 500),
    score: p.score,
  }));

  const systemPrompt = `You evaluate LinkedIn posts for commenting opportunity. Given the user's writing background and interests, score each post 1-10 on how relevant and valuable it would be for the user to comment on.

${voice}

Consider:
- Topic alignment with user's expertise
- Opportunity to add unique value
- Engagement potential
- Whether the post invites discussion

Return ONLY a JSON array of objects with "index" and "relevance" (1-10) fields. No other text.`;

  try {
    const response = await fetch(CLAUDE_API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
        "anthropic-dangerous-direct-browser-access": "true",
      },
      body: JSON.stringify({
        model: "claude-sonnet-4-20250514",
        max_tokens: 500,
        system: systemPrompt,
        messages: [
          {
            role: "user",
            content: `Rate these posts for commenting relevance:\n${JSON.stringify(postsForEval)}`,
          },
        ],
      }),
    });

    if (!response.ok) return posts;

    const data = await response.json();
    const text = data.content?.[0]?.text || "";
    const ratings = JSON.parse(text);

    // Merge relevance scores
    for (const rating of ratings) {
      if (posts[rating.index]) {
        posts[rating.index].relevance = rating.relevance || 5;
        posts[rating.index].score =
          posts[rating.index].score * 0.4 +
          (rating.relevance || 5) * 10 * 0.6;
      }
    }

    return posts.sort((a, b) => b.score - a.score);
  } catch (e) {
    console.error("[LVC] Relevance eval error:", e);
    return posts;
  }
}

// ---- Trending / Growth Analysis ----

async function analyzeTrendingForGrowth(posts, settings) {
  const apiKey = settings.apiKey;
  if (!apiKey) return posts;

  const voice = buildVoiceProfile(settings);

  // Sort by trendingScore and pick top candidates
  const candidates = [...posts]
    .sort((a, b) => (b.trendingScore || 0) - (a.trendingScore || 0))
    .slice(0, 15);

  const postsForEval = candidates.map((p, i) => ({
    index: i,
    author: p.authorName,
    headline: p.authorHeadline || "",
    text: (p.postText || "").slice(0, 400),
    likes: p.likes,
    comments: p.comments,
    reposts: p.reposts,
    velocity: Math.round(p.engagementVelocity || 0),
    followers: p.authorFollowers || 0,
    timestamp: p.timestamp,
    trendingScore: p.trendingScore,
  }));

  const systemPrompt = `You are a LinkedIn growth strategist. Evaluate posts for follower-growth potential if the user comments on them.

${voice}

For each post, provide:
- "growthScore" (1-10): How much commenting on this post could grow the user's follower count
- "reason" (1 sentence): Why this post is good or bad for growth
- "angle" (1 sentence): The best angle for a comment that would attract followers

Factors to consider:
- Author's reach and influence (follower count, headline/title)
- Whether the topic aligns with the user's expertise (so the comment showcases authority)
- Engagement velocity (trending posts get more eyes)
- Comment count (sweet spot: enough engagement to be visible, not so many that the comment gets buried)
- Whether the post's audience overlaps with the user's target audience
- Controversial or discussion-heavy posts offer more visibility for strong takes

Return ONLY a JSON array of objects with "index", "growthScore", "reason", and "angle" fields.`;

  try {
    const response = await fetch(CLAUDE_API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
        "anthropic-dangerous-direct-browser-access": "true",
      },
      body: JSON.stringify({
        model: "claude-sonnet-4-20250514",
        max_tokens: 1000,
        system: systemPrompt,
        messages: [
          {
            role: "user",
            content: `Evaluate these LinkedIn posts for follower-growth potential:\n${JSON.stringify(postsForEval)}`,
          },
        ],
      }),
    });

    if (!response.ok) return candidates;

    const data = await response.json();
    const text = data.content?.[0]?.text || "";

    // Extract JSON from response (handle possible markdown wrapping)
    const jsonMatch = text.match(/\[[\s\S]*\]/);
    if (!jsonMatch) return candidates;
    const ratings = JSON.parse(jsonMatch[0]);

    for (const rating of ratings) {
      if (candidates[rating.index]) {
        candidates[rating.index].growthScore = rating.growthScore || 5;
        candidates[rating.index].growthReason = rating.reason || "";
        candidates[rating.index].growthAngle = rating.angle || "";
        // Blend trending score with AI growth score
        candidates[rating.index].trendingScore =
          (candidates[rating.index].trendingScore || 0) * 0.4 +
          (rating.growthScore || 5) * 10 * 0.6;
      }
    }

    return candidates.sort(
      (a, b) => (b.trendingScore || 0) - (a.trendingScore || 0)
    );
  } catch (e) {
    console.error("[LVC] Trending analysis error:", e);
    return candidates;
  }
}

async function generateGrowthComment(post, settings) {
  const apiKey = settings.apiKey;
  if (!apiKey) {
    return { error: "No API key configured." };
  }

  const voice = buildVoiceProfile(settings);

  const systemPrompt = `You are a LinkedIn commenting assistant optimized for follower GROWTH. Your job is to draft a comment that:
1. Sounds authentically like the user
2. Maximizes the chance of attracting new followers to the user's profile

${voice}

Growth-optimized comment rules:
- Write in FIRST PERSON as the user
- Match the user's natural voice from their Substack
- Lead with a strong, unique insight or contrarian take that makes people curious about you
- Demonstrate clear expertise — show you know what you're talking about
- Be substantive (3-6 sentences) — meatier comments get more profile clicks
- End with something that invites engagement (a question, a bold statement, a "hot take")
- If possible, reference your own experience or results (establishes credibility)
- NEVER be generic, sycophantic, or corporate
- No hashtags, minimal emojis
${post.growthAngle ? `\nSuggested angle for maximum impact: ${post.growthAngle}` : ""}
- Output ONLY the comment text, nothing else`;

  const userMessage = `Write a growth-optimized comment on this LinkedIn post:

Author: ${post.authorName}
${post.authorHeadline ? `Author's role: ${post.authorHeadline}` : ""}
${post.authorFollowers ? `Author's followers: ~${post.authorFollowers}` : ""}

Post content:
${post.postText}

Current engagement: ${post.likes} likes, ${post.comments} comments, ${post.reposts} reposts
${post.growthReason ? `Why this is good for growth: ${post.growthReason}` : ""}`;

  try {
    const response = await fetch(CLAUDE_API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
        "anthropic-dangerous-direct-browser-access": "true",
      },
      body: JSON.stringify({
        model: "claude-sonnet-4-20250514",
        max_tokens: 400,
        system: systemPrompt,
        messages: [{ role: "user", content: userMessage }],
      }),
    });

    if (!response.ok) {
      const errBody = await response.text();
      throw new Error(`API error ${response.status}: ${errBody}`);
    }

    const data = await response.json();
    const comment = data.content?.[0]?.text || "";
    return { comment };
  } catch (error) {
    console.error("[LVC] Growth comment error:", error);
    return { error: error.message };
  }
}

// ---- Message Handling ----

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    try {
      if (msg.type === "POSTS_EXTRACTED") {
        const settings = await getSettings();
        // Merge with existing posts (dedup by id)
        const existingIds = new Set(cachedPosts.map((p) => p.id));
        const newPosts = msg.posts.filter((p) => !existingIds.has(p.id));
        cachedPosts = [...cachedPosts, ...newPosts]
          .sort((a, b) => (b.score || 0) - (a.score || 0))
          .slice(0, 50);

        // Notify sidepanel of update
        chrome.runtime.sendMessage({
          type: "POSTS_UPDATED",
          posts: cachedPosts,
        }).catch(() => {});
      }

      if (msg.type === "GET_POSTS") {
        sendResponse({ posts: cachedPosts });
      }

      if (msg.type === "EVALUATE_RELEVANCE") {
        const settings = await getSettings();
        cachedPosts = await evaluatePostRelevance(cachedPosts, settings);
        sendResponse({ posts: cachedPosts });
      }

      if (msg.type === "GENERATE_COMMENT") {
        const settings = await getSettings();
        const result = await generateComment(msg.post, settings);
        sendResponse(result);
      }

      if (msg.type === "GET_TRENDING") {
        // Return posts sorted by trending score
        const trending = [...cachedPosts]
          .sort((a, b) => (b.trendingScore || 0) - (a.trendingScore || 0))
          .slice(0, 20);
        sendResponse({ posts: trending });
      }

      if (msg.type === "ANALYZE_TRENDING") {
        const settings = await getSettings();
        const trending = await analyzeTrendingForGrowth(cachedPosts, settings);
        sendResponse({ posts: trending });
      }

      if (msg.type === "GENERATE_GROWTH_COMMENT") {
        const settings = await getSettings();
        const result = await generateGrowthComment(msg.post, settings);
        sendResponse(result);
      }

      if (msg.type === "FETCH_SUBSTACK") {
        const result = await fetchSubstackFeed(msg.url);
        sendResponse(result);
      }

      if (msg.type === "OPEN_SIDE_PANEL") {
        if (sender.tab?.windowId) {
          chrome.sidePanel.open({ windowId: sender.tab.windowId });
        }
      }

      if (msg.type === "GET_SETTINGS") {
        const settings = await getSettings();
        sendResponse(settings);
      }
    } catch (error) {
      console.error("[LVC] Background error:", error);
      sendResponse({ error: error.message });
    }
  })();

  return true; // Keep message channel open for async response
});

// On install, open options
chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === "install") {
    chrome.tabs.create({ url: "options.html" });
  }
});

// Load cached substack content on startup
chrome.storage.local.get(["cachedSubstackContent"], (result) => {
  if (result.cachedSubstackContent) {
    substackContent = result.cachedSubstackContent;
  }
});
