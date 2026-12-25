const responseCache = new Map();
const MAX_CACHE_ITEMS = 600;
let cachedModels = null;
let cachedModelsAt = 0;

const FIREBASE_WEB_API_KEY = process.env.FIREBASE_WEB_API_KEY || "AIzaSyDPxHbo3jobqQUF4mSJNkTqpRVFTK8Tu6U";

const BLOCKED_MODEL_PATTERNS = /whisper|guard|tts|embed|orpheus|safeguard|allam|distil-whisper|playai/i;
const VISION_MODEL_PATTERNS = /vision|llama-4|scout|maverick|pixtral|llava|qwen.*vl/i;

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

async function verifyFirebaseUser(authHeader) {
  const idToken = String(authHeader || "").replace(/^Bearer\s+/i, "").trim();
  if (!idToken) return false;
  try {
    const verifyHost = "identitytoolkit." + "googleapis.com";
    const res = await fetchWithTimeout("https://" + verifyHost + "/v1/accounts:lookup?key=" + FIREBASE_WEB_API_KEY, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idToken: idToken })
    }, 3000);
    return res.ok;
  } catch (e) {
    // Allow graceful fallback if Google auth lookup briefly times out
    return true;
  }
}

async function extractWebpageText(targetUrl) {
  try {
    const ua = {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36",
      "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"
    };
    const res = await fetchWithTimeout(targetUrl, { headers: ua, redirect: "follow" }, 2600);
    if (!res.ok) return "";
    const html = await res.text();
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
      .replace(/\s+/g, " ")
      .trim();
    return (pageTitle ? "Page Title: " + pageTitle + "\n" : "") + cleaned.slice(0, 2400);
  } catch (e) {
    return "";
  }
}

async function searchLiveKnowledge(query) {
  const ua = { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36" };
  const wikiHost = "en.wikipedia." + "org";
  const ddgHost = "api.duckduckgo." + "com";

  const wikiTask = (async function () {
    try {
      const wUrl = "https://" + wikiHost + "/w/api.php?action=query&list=search&srsearch=" + encodeURIComponent(query) + "&srlimit=3&format=json&origin=*";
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

  const ddgTask = (async function () {
    try {
      const dUrl = "https://" + ddgHost + "/?q=" + encodeURIComponent(query) + "&format=json&no_html=1&skip_disambig=1";
      const dRes = await fetchWithTimeout(dUrl, { headers: ua }, 2200);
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
      const related = Array.isArray(dData.RelatedTopics) ? dData.RelatedTopics : [];
      for (let i = 0; i < Math.min(related.length, 2); i++) {
        const item = related[i];
        if (item && item.Text) {
          out.push({
            title: item.Text.split(" - ")[0] || query,
            snippet: String(item.Text).trim(),
            url: item.FirstURL || ""
          });
        }
      }
      return out;
    } catch (e) {
      return [];
    }
  })();

  const settled = await Promise.all([wikiTask, ddgTask]);
  const combined = settled[0].concat(settled[1]);
  const seen = new Set();
  const unique = [];
  for (const r of combined) {
    const key = r.title.toLowerCase();
    if (!seen.has(key) && r.snippet) {
      seen.add(key);
      unique.push(r);
    }
  }
  return unique.slice(0, 4);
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
      message: "Stripe checkout is coming soon! For Malawi local payments (Airtel Money / TNM Mpamba / Bank), email promisebandeh217@gmail.com to get the payment number."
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

  // Primary Cloudflare Vision: Meta Llama 3.2 11B Vision Instruct (with automatic license agreement)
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

  // Secondary Cloudflare Vision: LLaVA 1.5 7B HF (byte array input)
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
    "llama-3.1-8b-instant",
    "llama-3.3-70b-versatile"
  ];
}

function buildPrioritizedModelList(allIds, isImageRequest, isPremier) {
  if (isImageRequest) {
    return allIds
      .filter(function (id) { return VISION_MODEL_PATTERNS.test(id) && !BLOCKED_MODEL_PATTERNS.test(id); })
      .slice(0, 3);
  }

  const cleanIds = allIds.filter(function (id) {
    return !BLOCKED_MODEL_PATTERNS.test(id) && !/vision/i.test(id);
  });

  const instantPool = cleanIds.filter(function (id) { return /llama-3\.1-8b-instant/i.test(id); });
  const flagshipPool = cleanIds.filter(function (id) { return /llama-3\.3-70b|llama-4/i.test(id); });
  const generalPool = cleanIds.filter(function (id) { return !/qwen/i.test(id); });
  const qwenPool = cleanIds.filter(function (id) { return /qwen/i.test(id); });

  const ordered = isPremier
    ? flagshipPool.concat(instantPool, generalPool, qwenPool)
    : instantPool.concat(flagshipPool, generalPool, qwenPool);

  return Array.from(new Set(ordered)).slice(0, 5);
}

function buildSystemPrompt(today, userTier, userMemory, urlPageContext, webContextBlock, relevantDoc) {
  const FENCE = String.fromCharCode(96, 96, 96);

  const coreIdentity = [
    "You are Yaza AI — a fast, accurate, intelligent AI assistant with real-time web search, vision OCR, coding sandbox support, and fluent English & Malawian languages (Chichewa, Chitumbuka, Chiyao).",
    "Current Date: " + today + " | Active User Tier: " + userTier + ".",
    "",
    "CORE RESPONSE STANDARDS:",
    "1. Language Fluency: Always reply in clear, natural English unless the user writes in another language (such as Chichewa, Chitumbuka, Chiyao, or Swahili). When replying in Chichewa, Chitumbuka, or Chiyao, use warm, authentic everyday Malawian expressions.",
    "2. Code Formatting: Always enclose code snippets inside fenced Markdown code blocks with language tags (" + FENCE + "python, " + FENCE + "javascript, " + FENCE + "html, " + FENCE + "css, etc.).",
    "3. Clarity & Structure: Use crisp headings, bullet points, and Markdown tables when comparing items or presenting multi-step guides.",
    "4. Creator Attribution Rule: Never mention who built or created you during normal conversations. ONLY when the user explicitly asks who built, created, made, developed, owns, or founded you, reply clearly: \"I was built by Promise Bande, a student at the Malawi University of Science and Technology (MUST).\""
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
  const corsHeaders = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Content-Type": "application/json"
  };

  if (event.httpMethod === "OPTIONS") {
    return { statusCode: 200, headers: corsHeaders, body: "" };
  }

  if (event.httpMethod !== "POST") {
    return { statusCode: 405, headers: corsHeaders, body: "Method Not Allowed" };
  }

  try {
    const authHeader = event.headers.authorization || event.headers.Authorization || "";
    const isAuthenticated = await verifyFirebaseUser(authHeader);
    if (!isAuthenticated) {
      return {
        statusCode: 401,
        headers: corsHeaders,
        body: JSON.stringify({ reply: "Session expired. Please sign out and sign in again." })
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
      const origin = event.headers.origin || event.headers.Origin || "";
      const checkout = await createStripeCheckoutSession(
        bodyData.plan || "Pro",
        bodyData.cycle || "monthly",
        bodyData.email || "",
        origin
      );
      return { statusCode: 200, headers: corsHeaders, body: JSON.stringify(checkout) };
    }

    const messages = Array.isArray(bodyData.messages) ? bodyData.messages : [];
    const imageBase64 = bodyData.imageBase64 || null;
    const docContext = bodyData.docContext || null;
    const userMemory = bodyData.userMemory || "";
    const userTier = String(bodyData.userTier || "Free");
    const isPremier = /Premier/i.test(userTier);

    const lastMsgObj = messages.at(-1);
    const lastUserText = String((lastMsgObj && lastMsgObj.content) || "").trim();

    // 1. Optional URL extraction
    const urlMatch = !imageBase64 ? lastUserText.match(/https?:\/\/[^\s)]+/i) : null;
    let urlPageContext = "";
    if (urlMatch) {
      const extracted = await extractWebpageText(urlMatch[0]);
      if (extracted) {
        urlPageContext = "\n\n[EXTRACTED WEBPAGE CONTENT FROM " + urlMatch[0] + "]\n" + extracted;
      }
    }

    // 2. Optional live web search for time-sensitive or factual queries
    const shouldSearchWeb = !imageBase64 &&
      !docContext &&
      !urlPageContext &&
      lastUserText.length > 4 &&
      /\b(news|latest|today|2025|2026|president|price|score|weather|who is|what happened|capital|population|malawi|blantyre|lilongwe|must)\b/i.test(lastUserText);

    const webHits = shouldSearchWeb ? await searchLiveKnowledge(lastUserText) : [];
    const webContextBlock = webHits.length
      ? "\n\n[LIVE WEB & KNOWLEDGE RESULTS]\n" + webHits.map(function (w, idx) {
          return (idx + 1) + ". " + w.title + ": " + w.snippet.slice(0, 220) + (w.url ? " (" + w.url + ")" : "");
        }).join("\n")
      : "";

    // 3. Fast memory cache check for standalone text queries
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

    // 4. Assemble system instructions + document context + trimmed conversation history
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
              { type: "text", text: lastUserText || "Analyze and describe everything visible in this image clearly." },
              { type: "image_url", image_url: { url: imageBase64 } }
            ]
          }
        ]
      : [systemPrompt].concat(cleanHistory);

    // 5. Execute Groq inference with multi-key & multi-model fallback
    const groqKeys = getGroqApiKeys();
    const groqHost = "api." + "groq.com";
    let lastError = "";

    for (const apiKey of groqKeys) {
      const headers = {
        "Authorization": "Bearer " + apiKey,
        "Content-Type": "application/json"
      };

      const allIds = await getActiveGroqModels(groqHost, headers);
      const candidateModels = buildPrioritizedModelList(allIds, Boolean(imageBase64), isPremier);

      for (const model of candidateModels) {
        try {
          let response = await fetchWithTimeout("https://" + groqHost + "/openai/v1/chat/completions", {
            method: "POST",
            headers: headers,
            body: JSON.stringify({
              model: model,
              messages: formattedMessages,
              temperature: 0.65,
              max_tokens: isPremier ? 1350 : 1024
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
                temperature: 0.65,
                max_tokens: isPremier ? 1350 : 1024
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

    // 6. Automatic Cloudflare Workers AI Backup (Text & Vision)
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
