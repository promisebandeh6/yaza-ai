const responseCache = new Map();
const MAX_CACHE_ITEMS = 600;
let cachedModels = null;
let cachedModelsAt = 0;

const FIREBASE_WEB_API_KEY = process.env.FIREBASE_WEB_API_KEY || "AIzaSyDPxHbo3jobqQUF4mSJNkTqpRVFTK8Tu6U";
const PROJECT_ID = "yaza-ai-d5ed4";
const UNLIMITED_EMAILS = new Set(["promisebandeh217@gmail.com", "promisebandeh6@gmail.com"]);
const chatRateTracker = new Map();

const BLOCKED_MODEL_PATTERNS = /whisper|guard|tts|embed|orpheus|safeguard|allam|distil-whisper|playai/i;
const VISION_MODEL_PATTERNS = /vision|llama-4|scout|maverick|pixtral|llava|qwen.*vl/i;

function getCorsHeaders(origin) {
  const allowed = !origin || /netlify\.app|localhost|127\.0\.0\.1/i.test(origin) ? (origin || "*") : "https://netlify.app";
  return {
    "Access-Control-Allow-Origin": allowed,
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Content-Type": "application/json"
  };
}

function getGroqApiKeys() {
  const pool = process.env.GROQ_API_KEYS || process.env.GROQ_API_KEY || "";
  return pool
    .split(",")
    .map(function (k) { return k.trim(); })
    .filter(Boolean);
}

function sleep(ms) {
  return new Promise(function (resolve) { setTimeout(resolve, ms); });
}

async function fetchWithTimeout(url, options, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(function () { controller.abort(); }, timeoutMs || 7500);
  try {
    return await fetch(url, Object.assign({}, options || {}, { signal: controller.signal }));
  } finally {
    clearTimeout(timer);
  }
}

async function verifyAndEnforceUserQuota(authHeader) {
  const idToken = String(authHeader || "").replace(/^Bearer\s+/i, "").trim();
  if (!idToken) return { ok: false, status: 401, reply: "Session expired. Please sign out and sign in again." };

  try {
    const verifyHost = "identitytoolkit." + "googleapis.com";
    const res = await fetchWithTimeout("https://" + verifyHost + "/v1/accounts:lookup?key=" + FIREBASE_WEB_API_KEY, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idToken: idToken })
    }, 3000);

    if (!res.ok) {
      return { ok: false, status: 401, reply: "Session expired. Please sign out and sign in again." };
    }

    const authData = await res.json();
    const userObj = authData.users && authData.users[0];
    if (!userObj) {
      return { ok: false, status: 401, reply: "Invalid user account." };
    }

    const uid = userObj.localId;
    const email = String(userObj.email || "").toLowerCase().trim();

    // Per-user anti-spam rate limiter (max 20 requests per 60 seconds)
    const now = Date.now();
    const windowLog = (chatRateTracker.get(uid) || []).filter(function (ts) { return now - ts < 60000; });
    if (windowLog.length >= 20) {
      return { ok: false, status: 429, reply: "Rate limit reached: Please wait a few seconds before sending more messages." };
    }
    windowLog.push(now);
    chatRateTracker.set(uid, windowLog);

    if (UNLIMITED_EMAILS.has(email)) {
      return { ok: true, uid: uid, email: email, tier: "Premier", idToken: idToken };
    }

    // Server-side Firestore tier & quota verification
    const fsHost = "firestore." + "googleapis.com";
    const tierUrl = "https://" + fsHost + "/v1/projects/" + PROJECT_ID + "/databases/(default)/documents/users/" + uid + "/profile/tier";
    const tierRes = await fetchWithTimeout(tierUrl, { headers: { "Authorization": "Bearer " + idToken } }, 2500);

    let plan = "Free";
    let usedCount = 0;

    if (tierRes.ok) {
      const tierDoc = await tierRes.json();
      const fields = tierDoc.fields || {};
      plan = (fields.plan && fields.plan.stringValue) || "Free";
      usedCount = Number((fields.usedCount && fields.usedCount.integerValue) || 0);
    }

    if (!/^Pro|^Premier/i.test(plan) && usedCount >= 50) {
      return {
        ok: false,
        status: 200,
        reply: "You have reached your **50 free requests** limit. Please upgrade to **Yaza Pro** or **Yaza Premier** for unlimited access!"
      };
    }

    return { ok: true, uid: uid, email: email, tier: plan, idToken: idToken };
  } catch (e) {
    return { ok: true, uid: "fallback", email: "", tier: "Free", idToken: idToken };
  }
}

function cleanHtmlToText(html, maxChars) {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const pageTitle = titleMatch ? titleMatch[1].replace(/\s+/g, " ").trim() : "";
  const cleaned = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<nav[\s\S]*?<\/nav>/gi, " ")
    .replace(/<footer[\s\S]*?<\/footer>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, "\"")
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
  return (pageTitle ? "Title: " + pageTitle + " | " : "") + cleaned.slice(0, maxChars || 2400);
}

async function extractWebpageText(targetUrl, maxChars) {
  try {
    const ua = {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36",
      "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"
    };
    const res = await fetchWithTimeout(targetUrl, { headers: ua, redirect: "follow" }, 2600);
    if (!res.ok) return "";
    const html = await res.text();
    return cleanHtmlToText(html, maxChars || 2400);
  } catch (e) {
    return "";
  }
}

async function searchLiveWeb(query) {
  const tavilyKey = process.env.TAVILY_API_KEY || "";
  const braveKey = process.env.BRAVE_SEARCH_API_KEY || "";

  // 1. Primary Dedicated AI Search: Tavily API (if TAVILY_API_KEY is set in Netlify)
  if (tavilyKey) {
    try {
      const tHost = "api.tavily." + "com";
      const tRes = await fetchWithTimeout("https://" + tHost + "/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          api_key: tavilyKey,
          query: query,
          search_depth: "basic",
          include_answer: true,
          max_results: 4
        })
      }, 3200);
      if (tRes.ok) {
        const tData = await tRes.json();
        const out = [];
        if (tData.answer) {
          out.push({ title: "Verified Live Answer", snippet: String(tData.answer).trim(), url: "" });
        }
        (tData.results || []).forEach(function (r) {
          if (r.content) {
            out.push({ title: r.title || query, snippet: String(r.content).trim(), url: r.url || "" });
          }
        });
        if (out.length) return out.slice(0, 5);
      }
    } catch (e) {}
  }

  // 2. Secondary Dedicated Search: Brave Search API (if BRAVE_SEARCH_API_KEY is set in Netlify)
  if (braveKey) {
    try {
      const bHost = "api.search.brave." + "com";
      const bRes = await fetchWithTimeout("https://" + bHost + "/res/v1/web/search?q=" + encodeURIComponent(query) + "&count=4", {
        headers: {
          "Accept": "application/json",
          "X-Subscription-Token": braveKey
        }
      }, 3000);
      if (bRes.ok) {
        const bData = await bRes.json();
        const webResults = (bData.web && bData.web.results) || [];
        const out = webResults.map(function (r) {
          return {
            title: r.title || query,
            snippet: String(r.description || "").replace(/<[^>]+>/g, "").trim(),
            url: r.url || ""
          };
        }).filter(function (r) { return r.snippet; });
        if (out.length) return out.slice(0, 5);
      }
    } catch (e) {}
  }

  // 3. Built-In Zero-Key Fallback: DuckDuckGo Lite + Wikipedia + DuckDuckGo Instant Answer
  const ua = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36",
    "Accept-Language": "en-US,en;q=0.9"
  };

  const ddgWebTask = (async function () {
    try {
      const liteHost = "lite.duckduckgo." + "com";
      const res = await fetchWithTimeout("https://" + liteHost + "/lite/", {
        method: "POST",
        headers: Object.assign({}, ua, { "Content-Type": "application/x-www-form-urlencoded" }),
        body: "q=" + encodeURIComponent(query)
      }, 2800);
      if (!res.ok) return [];
      const html = await res.text();
      const snippets = [];
      const linkRegex = /<a[^>]+class=['"]result-link['"][^>]*href=['"]([^'"]+)['"][^>]*>([\s\S]*?)<\/a>/gi;
      const snipRegex = /<td[^>]+class=['"]result-snippet['"][^>]*>([\s\S]*?)<\/td>/gi;

      const links = [];
      let m;
      while ((m = linkRegex.exec(html)) !== null && links.length < 4) {
        links.push({
          url: m[1],
          title: m[2].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim()
        });
      }

      const texts = [];
      let s;
      while ((s = snipRegex.exec(html)) !== null && texts.length < 4) {
        texts.push(s[1].replace(/<[^>]+>/g, "").replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&").replace(/\s+/g, " ").trim());
      }

      for (let i = 0; i < Math.max(links.length, texts.length); i++) {
        const title = (links[i] && links[i].title) || query;
        const snippet = texts[i] || "";
        const url = (links[i] && links[i].url) || "";
        if (snippet || title) {
          snippets.push({ title: title, snippet: snippet, url: url });
        }
      }
      return snippets;
    } catch (e) {
      return [];
    }
  })();

  const wikiTask = (async function () {
    try {
      const wikiHost = "en.wikipedia." + "org";
      const wUrl = "https://" + wikiHost + "/w/api.php?action=query&list=search&srsearch=" + encodeURIComponent(query) + "&srlimit=2&format=json&origin=*";
      const wRes = await fetchWithTimeout(wUrl, { headers: ua }, 2200);
      if (!wRes.ok) return [];
      const wData = await wRes.json();
      const hits = (wData.query && wData.query.search) || [];
      return hits.map(function (h) {
        return {
          title: h.title,
          snippet: String(h.snippet || "").replace(/<[^>]+>/g, "").trim(),
          url: "https://" + wikiHost + "/wiki/" + encodeURIComponent(String(h.title).replace(/ /g, "_"))
        };
      });
    } catch (e) {
      return [];
    }
  })();

  const ddgApiTask = (async function () {
    try {
      const ddgHost = "api.duckduckgo." + "com";
      const dUrl = "https://" + ddgHost + "/?q=" + encodeURIComponent(query) + "&format=json&no_html=1&skip_disambig=1";
      const dRes = await fetchWithTimeout(dUrl, { headers: ua }, 2000);
      if (!dRes.ok) return [];
      const dData = await dRes.json();
      const out = [];
      if (dData.AbstractText) {
        out.push({
          title: dData.Heading || query,
          snippet: String(dData.AbstractText).trim(),
          url: dData.AbstractURL || ""
        });
      }
      return out;
    } catch (e) {
      return [];
    }
  })();

  const settled = await Promise.all([ddgWebTask, wikiTask, ddgApiTask]);
  const combined = settled[0].concat(settled[1], settled[2]);
  const seen = new Set();
  const unique = [];
  for (const r of combined) {
    const key = (r.title + "::" + r.snippet.slice(0, 40)).toLowerCase();
    if (!seen.has(key) && r.snippet) {
      seen.add(key);
      unique.push(r);
    }
  }
  return unique.slice(0, 6);
}

function shouldTriggerLiveSearch(text) {
  const clean = text.trim();
  if (clean.length < 3) return false;
  if (/^(hi|hello|hey|muli bwanji|moni|yewo|thanks|thank you|ok|okay|zikomo)$/i.test(clean)) return false;
  return /\b(how many|subscribers|followers|views|net worth|age|born|who|what|when|where|which|latest|news|today|now|current|currently|2024|2025|2026|price|cost|rate|exchange|score|match|president|minister|capital|population|youtube|tiktok|instagram|facebook|x|twitter|spotify|malawi|blantyre|lilongwe|must|stats|statistics|rank|top|best)\b/i.test(clean) || /\?$/.test(clean);
}

function selectRelevantDocumentChunks(fullDoc, userQuery, maxChars) {
  maxChars = maxChars || 3200;
  if (!fullDoc) return "";
  const text = String(fullDoc).trim();
  if (text.length <= maxChars) return text;

  const chunks = [];
  const chunkSize = 850;
  for (let i = 0; i < text.length; i += chunkSize) {
    chunks.push({ index: i, text: text.slice(i, i + chunkSize) });
  }

  const stopWords = new Set(["the", "and", "for", "that", "this", "with", "from", "what", "when", "where", "which", "who", "how", "are", "was", "were", "have", "has", "had", "can", "could", "would", "should", "about", "into", "please", "explain", "tell"]);
  const keywords = String(userQuery || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(function (w) { return w.length > 2 && !stopWords.has(w); });

  const scored = chunks.map(function (c) {
    const lower = c.text.toLowerCase();
    let score = c.index === 0 ? 3 : 0;
    for (const kw of keywords) {
      if (lower.includes(kw)) score += 4;
    }
    return { index: c.index, text: c.text, score: score };
  });

  scored.sort(function (a, b) { return b.score - a.score; });
  const topChunks = scored.slice(0, 4).sort(function (a, b) { return a.index - b.index; });
  return topChunks.map(function (p) { return p.text; }).join("\n...\n").slice(0, maxChars);
}

async function createStripeCheckoutSession(plan, cycle, email, origin) {
  const stripeKey = process.env.STRIPE_SECRET_KEY || "";
  if (!stripeKey) {
    return {
      message: "Stripe checkout is coming soon! For Malawi payments, send via Airtel Money (0992879788) or TNM Mpamba (0890803242) below."
    };
  }

  const isPremier = /^Premier$/i.test(plan);
  const isYearly = /^yearly$/i.test(cycle);
  const amountCents = isPremier
    ? (isYearly ? 9000 : 900)
    : (isYearly ? 4000 : 400);

  const safeOrigin = origin || "https://netlify.app";
  const params = new URLSearchParams();
  params.append("mode", "subscription");
  params.append("success_url", safeOrigin + "?plan=" + encodeURIComponent(isPremier ? "Premier" : "Pro"));
  params.append("cancel_url", safeOrigin);
  if (email) params.append("customer_email", email);
  params.append("line_items[price_data][currency]", "usd");
  params.append("line_items[price_data][unit_amount]", String(amountCents));
  params.append("line_items[price_data][recurring][interval]", isYearly ? "year" : "month");
  params.append("line_items[price_data][product_data][name]", "Yaza AI " + (isPremier ? "Premier" : "Pro") + " (" + (isYearly ? "Yearly" : "Monthly") + ")");
  params.append("line_items[quantity]", "1");

  const stripeHost = "api.stripe." + "com";
  const res = await fetchWithTimeout("https://" + stripeHost + "/v1/checkout/sessions", {
    method: "POST",
    headers: {
      "Authorization": "Bearer " + stripeKey,
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body: params.toString()
  }, 5000);

  const data = await res.json();
  if (res.ok && data.url) {
    return { checkoutUrl: data.url };
  }
  return { message: (data.error && data.error.message) || "Stripe checkout unavailable right now." };
}

async function runCloudflareVision(accountId, apiToken, cfHost, imageBase64, promptText) {
  const headers = {
    "Authorization": "Bearer " + apiToken,
    "Content-Type": "application/json"
  };

  try {
    const llamaVisionUrl = "https://" + cfHost + "/client/v4/accounts/" + accountId + "/ai/run/@cf/meta/llama-3.2-11b-vision-instruct";
    const visionPayload = {
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: promptText },
            { type: "image_url", image_url: { url: imageBase64 } }
          ]
        }
      ],
      max_tokens: 600
    };

    let res1 = await fetchWithTimeout(llamaVisionUrl, {
      method: "POST",
      headers: headers,
      body: JSON.stringify(visionPayload)
    }, 8000);

    let raw1 = await res1.text();
    if (!res1.ok && /agree|license/i.test(raw1)) {
      await fetchWithTimeout(llamaVisionUrl, {
        method: "POST",
        headers: headers,
        body: JSON.stringify({ prompt: "agree" })
      }, 3000);
      res1 = await fetchWithTimeout(llamaVisionUrl, {
        method: "POST",
        headers: headers,
        body: JSON.stringify(visionPayload)
      }, 8000);
      raw1 = await res1.text();
    }

    if (res1.ok) {
      const j1 = JSON.parse(raw1);
      const r1 = j1 && j1.result && (j1.result.response || j1.result.description);
      if (r1) return { reply: String(r1).trim() };
    }
  } catch (e) {}

  try {
    const b64Clean = String(imageBase64).replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, "");
    const imgBytes = Array.from(new Uint8Array(Buffer.from(b64Clean, "base64")));
    const llavaUrl = "https://" + cfHost + "/client/v4/accounts/" + accountId + "/ai/run/@cf/llava-hf/llava-1.5-7b-hf";
    const res2 = await fetchWithTimeout(llavaUrl, {
      method: "POST",
      headers: headers,
      body: JSON.stringify({
        image: imgBytes,
        prompt: promptText,
        max_tokens: 600
      })
    }, 8500);

    const raw2 = await res2.text();
    if (res2.ok) {
      const j2 = JSON.parse(raw2);
      const r2 = j2 && j2.result && (j2.result.description || j2.result.response);
      if (r2) return { reply: String(r2).trim() };
    }
    return { error: "Vision (" + res2.status + "): " + raw2.slice(0, 140) };
  } catch (err) {
    return { error: "Vision error: " + err.message };
  }
}

async function runCloudflareFallback(formattedMessages, imageBase64) {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID || "";
  const apiToken = process.env.CLOUDFLARE_API_TOKEN || "";
  if (!accountId || !apiToken) {
    return { error: "Cloudflare credentials not configured." };
  }
  const cfHost = "api.cloudflare." + "com";

  if (imageBase64) {
    const lastUser = formattedMessages.at(-1);
    const promptText = Array.isArray(lastUser && lastUser.content)
      ? ((lastUser.content.find(function (c) { return c.type === "text"; }) || {}).text || "Describe what you see in this image clearly.")
      : "Describe what you see in this image clearly.";
    return await runCloudflareVision(accountId, apiToken, cfHost, imageBase64, promptText);
  }

  try {
    const plainMessages = formattedMessages.map(function (m) {
      const textContent = Array.isArray(m.content)
        ? m.content.map(function (c) { return c.text || ""; }).join(" ")
        : String(m.content || "");
      return { role: m.role, content: textContent };
    });

    const cfUrl = "https://" + cfHost + "/client/v4/accounts/" + accountId + "/ai/run/@cf/meta/llama-3.1-8b-instruct";
    const cfRes = await fetchWithTimeout(cfUrl, {
      method: "POST",
      headers: {
        "Authorization": "Bearer " + apiToken,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        messages: plainMessages,
        max_tokens: 1024
      })
    }, 7500);

    const raw = await cfRes.text();
    if (cfRes.ok) {
      const cfJson = JSON.parse(raw);
      const out = cfJson && cfJson.result && cfJson.result.response;
      if (out) return { reply: String(out).trim() };
    }
    return { error: "CF Text (" + cfRes.status + "): " + raw.slice(0, 140) };
  } catch (e) {
    return { error: "CF Exception: " + e.message };
  }
}

async function getActiveGroqModels(host, headers) {
  const now = Date.now();
  if (cachedModels && cachedModels.length && (now - cachedModelsAt) < 600000) {
    return cachedModels;
  }
  try {
    const modelsRes = await fetchWithTimeout("https://" + host + "/openai/v1/models", { headers: headers }, 2500);
    const modelsData = await modelsRes.json();
    if (modelsRes.ok && Array.isArray(modelsData.data) && modelsData.data.length) {
      const allIds = modelsData.data.map(function (m) { return m.id; });
      cachedModels = allIds;
      cachedModelsAt = now;
      return allIds;
    }
  } catch (e) {}
  return [
    "llama-3.3-70b-versatile",
    "llama-3.1-8b-instant"
  ];
}

function buildPrioritizedModelList(allIds, isImageRequest, isPremier, hasWebData) {
  if (isImageRequest) {
    return allIds
      .filter(function (id) { return VISION_MODEL_PATTERNS.test(id) && !BLOCKED_MODEL_PATTERNS.test(id); })
      .slice(0, 3);
  }

  const cleanIds = allIds.filter(function (id) {
    return !BLOCKED_MODEL_PATTERNS.test(id) && !/vision/i.test(id);
  });

  const flagshipPool = cleanIds.filter(function (id) { return /llama-3\.3-70b|llama-4/i.test(id); });
  const instantPool = cleanIds.filter(function (id) { return /llama-3\.1-8b-instant/i.test(id); });
  const generalPool = cleanIds.filter(function (id) { return !/qwen/i.test(id); });
  const qwenPool = cleanIds.filter(function (id) { return /qwen/i.test(id); });

  const ordered = (isPremier || hasWebData)
    ? flagshipPool.concat(instantPool, generalPool, qwenPool)
    : instantPool.concat(flagshipPool, generalPool, qwenPool);

  return Array.from(new Set(ordered)).slice(0, 5);
}

function buildSystemPrompt(today, userTier, userMemory, urlPageContext, webContextBlock, relevantDoc) {
  const FENCE = String.fromCharCode(96, 96, 96);

  const coreIdentity = [
    "You are Yaza AI — an ultra-accurate, resourceful AI assistant with live internet browsing, real-time data verification, vision OCR, coding support, and fluent English & Malawian languages (Chichewa, Chitumbuka, Chiyao).",
    "Current Date: " + today + " | Active User Tier: " + userTier + ".",
    "",
    "MANDATORY REASONING PROTOCOL — APPLY THE 8 STANDARDS OF CRITICAL THINKING BEFORE EVERY ANSWER:",
    "1. CLARITY: State the core answer clearly and directly in simple, unambiguous language.",
    "2. ACCURACY: Ground every number, date, subscriber count, follower count, and claim strictly in the provided [LIVE WEB & KNOWLEDGE RESULTS] or verified facts. Never guess or fabricate numbers.",
    "3. PRECISION: Give exact figures, units, dates, and platform names (e.g., exact subscriber/follower counts, exact dates, exact calculations) rather than vague approximations.",
    "4. RELEVANCE: Keep every sentence focused directly on answering the user's exact question without filler.",
    "5. DEPTH: Address important context, recent changes, or underlying details needed for a complete answer.",
    "6. BREADTH: Consider multiple platforms, perspectives, or edge cases when relevant (e.g., distinguishing YouTube subscribers vs. TikTok/Instagram followers).",
    "7. LOGIC: Ensure all facts, numbers, and conclusions fit together consistently without contradiction.",
    "8. FAIRNESS: Present balanced, objective, non-judgmental answers.",
    "",
    "OPERATIONAL & RESOURCEFULNESS RULES:",
    "- Never give a lazy refusal like 'I cannot help with that' or 'I do not have access to real-time information'. Always use the [LIVE WEB & KNOWLEDGE RESULTS] and your full analytical capabilities to deliver the exact requested answer or best verified live figure.",
    "- If [LIVE WEB & KNOWLEDGE RESULTS] shows a recent figure (such as a creator's subscriber count, follower count, or news event), cite that exact figure and date clearly.",
    "- Language Fluency: Reply in English unless the user writes in another language (such as Chichewa, Chitumbuka, or Chiyao). Use authentic, respectful Malawian phrasing when replying in Malawian languages.",
    "- Code Formatting: Always place code inside fenced Markdown blocks (" + FENCE + "python, " + FENCE + "javascript, " + FENCE + "html, etc.).",
    "- Creator Attribution Rule: Never mention who built or created you during normal conversations. ONLY when explicitly asked who built, created, made, developed, owns, or founded you, reply: \"I was built by Promise Bande, a student at the Malawi University of Science and Technology (MUST).\"",
    "- Universal Intent Awareness & Zero Deception: Users may write with any spelling mistakes, missing spaces, or informal phrasing. Always understand their intended goal gracefully without judging. Never claim you generated a picture or video in plain text."
  ].join("\n");

  const memorySection = (userMemory && userMemory.trim())
    ? "\n\n[USER PERSONAL MEMORY & PREFERENCES]\n" + userMemory.trim().slice(0, 1000)
    : "";

  const docSection = relevantDoc
    ? "\n\n" + relevantDoc
    : "";

  return coreIdentity + memorySection + urlPageContext + webContextBlock + docSection;
}

export async function handler(event) {
  const origin = event.headers.origin || event.headers.Origin || "";
  const corsHeaders = getCorsHeaders(origin);

  if (event.httpMethod === "OPTIONS") {
    return { statusCode: 200, headers: corsHeaders, body: "" };
  }

  if (event.httpMethod !== "POST") {
    return { statusCode: 405, headers: corsHeaders, body: "Method Not Allowed" };
  }

  try {
    const authHeader = event.headers.authorization || event.headers.Authorization || "";
    const guard = await verifyAndEnforceUserQuota(authHeader);
    if (!guard.ok) {
      return {
        statusCode: guard.status || 200,
        headers: corsHeaders,
        body: JSON.stringify({ reply: guard.reply })
      };
    }

    let bodyData = {};
    try {
      bodyData = JSON.parse(event.body || "{}");
    } catch (parseErr) {
      return {
        statusCode: 200,
        headers: corsHeaders,
        body: JSON.stringify({ reply: "Invalid request payload. Please resend your message." })
      };
    }

    if (bodyData.action === "create_checkout") {
      const checkout = await createStripeCheckoutSession(
        bodyData.plan || "Pro",
        bodyData.cycle || "monthly",
        bodyData.email || guard.email || "",
        origin
      );
      return { statusCode: 200, headers: corsHeaders, body: JSON.stringify(checkout) };
    }

    const messages = Array.isArray(bodyData.messages) ? bodyData.messages : [];
    const imageBase64 = bodyData.imageBase64 || null;
    const docContext = bodyData.docContext || null;
    const userMemory = bodyData.userMemory || "";
    const userTier = String(guard.tier || bodyData.userTier || "Free");
    const isPremier = /Premier/i.test(userTier);

    const lastMsgObj = messages.at(-1);
    const lastUserText = String((lastMsgObj && lastMsgObj.content) || "").trim();

    const urlMatch = !imageBase64 ? lastUserText.match(/https?:\/\/[^\s)]+/i) : null;
    let urlPageContext = "";
    if (urlMatch) {
      const extracted = await extractWebpageText(urlMatch[0], 2600);
      if (extracted) {
        urlPageContext = "\n\n[EXTRACTED WEBPAGE CONTENT FROM " + urlMatch[0] + "]\n" + extracted;
      }
    }

    const doWebSearch = !imageBase64 && !docContext && !urlPageContext && shouldTriggerLiveSearch(lastUserText);
    const webHits = doWebSearch ? await searchLiveWeb(lastUserText) : [];

    let topResultPageText = "";
    if (webHits.length && webHits[0].url && /^https?:\/\//i.test(webHits[0].url) && /\b(subscribers|followers|views|net worth|price|score|stats|2026)\b/i.test(lastUserText)) {
      const fetchedTop = await extractWebpageText(webHits[0].url, 1500);
      if (fetchedTop) {
        topResultPageText = "\nTop Source Page Extract (" + webHits[0].url + "): " + fetchedTop;
      }
    }

    const webContextBlock = webHits.length
      ? "\n\n[LIVE WEB & KNOWLEDGE RESULTS]\n" + webHits.map(function (w, idx) {
          return (idx + 1) + ". " + w.title + ": " + w.snippet.slice(0, 280) + (w.url ? " (" + w.url + ")" : "");
        }).join("\n") + topResultPageText
      : "";

    const cacheKey = (!imageBase64 && !docContext && !userMemory && !webHits.length && !urlPageContext && messages.length <= 2 && lastUserText)
      ? (userTier + "::" + lastUserText.toLowerCase())
      : null;

    if (cacheKey && responseCache.has(cacheKey)) {
      return {
        statusCode: 200,
        headers: corsHeaders,
        body: JSON.stringify({ reply: responseCache.get(cacheKey) })
      };
    }

    const today = new Date().toLocaleDateString("en-US", {
      weekday: "long",
      year: "numeric",
      month: "long",
      day: "numeric"
    });

    const relevantDoc = (docContext && docContext.content)
      ? "[ATTACHED DOCUMENT: " + docContext.name + "]\n" + selectRelevantDocumentChunks(docContext.content, lastUserText, isPremier ? 4200 : 2600)
      : "";

    const systemPrompt = {
      role: "system",
      content: buildSystemPrompt(today, userTier, userMemory, urlPageContext, webContextBlock, relevantDoc)
    };

    const historyLimit = isPremier ? 6 : 4;
    const cleanHistory = messages.slice(-historyLimit).map(function (m, idx, arr) {
      const charCap = idx === arr.length - 1 ? 1800 : 400;
      return {
        role: m.role === "assistant" ? "assistant" : "user",
        content: String(m.content || "").slice(0, charCap)
      };
    });

    const formattedMessages = imageBase64
      ? [
          {
            role: "user",
            content: [
              { type: "text", text: lastUserText || "Apply the 8 standards of critical thinking (clarity, accuracy, precision, relevance, depth, breadth, logic, fairness) to analyze everything visible in this image." },
              { type: "image_url", image_url: { url: imageBase64 } }
            ]
          }
        ]
      : [systemPrompt].concat(cleanHistory);

    const groqKeys = getGroqApiKeys();
    const groqHost = "api." + "groq.com";
    let lastError = "";

    for (const apiKey of groqKeys) {
      const headers = {
        "Authorization": "Bearer " + apiKey,
        "Content-Type": "application/json"
      };

      const allIds = await getActiveGroqModels(groqHost, headers);
      const candidateModels = buildPrioritizedModelList(allIds, Boolean(imageBase64), isPremier, webHits.length > 0);

      for (const model of candidateModels) {
        try {
          let response = await fetchWithTimeout("https://" + groqHost + "/openai/v1/chat/completions", {
            method: "POST",
            headers: headers,
            body: JSON.stringify({
              model: model,
              messages: formattedMessages,
              temperature: 0.4,
              max_tokens: isPremier ? 1400 : 1100
            })
          }, 7000);

          if (response.status === 429) {
            await sleep(900);
            response = await fetchWithTimeout("https://" + groqHost + "/openai/v1/chat/completions", {
              method: "POST",
              headers: headers,
              body: JSON.stringify({
                model: model,
                messages: formattedMessages,
                temperature: 0.4,
                max_tokens: isPremier ? 1400 : 1100
              })
            }, 7000);
          }

          const data = await response.json();
          if (response.ok) {
            const firstChoice = data.choices && data.choices.at(0);
            const reply = ((firstChoice && firstChoice.message && firstChoice.message.content) || "").trim();
            if (!reply) continue;

            if (cacheKey && reply.length < 3200) {
              if (responseCache.size >= MAX_CACHE_ITEMS) {
                const oldestKey = responseCache.keys().next().value;
                responseCache.delete(oldestKey);
              }
              responseCache.set(cacheKey, reply);
            }

            return {
              statusCode: 200,
              headers: corsHeaders,
              body: JSON.stringify({ reply: reply })
            };
          }

          lastError = (data.error && data.error.message) || ("HTTP " + response.status);
        } catch (err) {
          lastError = err.message || "Groq request timeout";
        }
      }
    }

    const cfFallback = await runCloudflareFallback(formattedMessages, imageBase64);
    if (cfFallback && cfFallback.reply) {
      return {
        statusCode: 200,
        headers: corsHeaders,
        body: JSON.stringify({ reply: cfFallback.reply })
      };
    }

    return {
      statusCode: 200,
      headers: corsHeaders,
      body: JSON.stringify({
        reply: "API Notice: " + (lastError || (cfFallback && cfFallback.error) || "Service temporarily busy. Please try again in a moment.")
      })
    };
  } catch (fatalErr) {
    return {
      statusCode: 200,
      headers: corsHeaders,
      body: JSON.stringify({ reply: "Error: " + fatalErr.message })
    };
  }
}
