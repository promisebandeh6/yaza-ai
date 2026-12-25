const responseCache = new Map();
const MAX_CACHE_ITEMS = 500;
let cachedModels = null;
let cachedModelsAt = 0;
const FIREBASE_WEB_API_KEY = process.env.FIREBASE_WEB_API_KEY || "AIzaSyDPxHbo3jobqQUF4mSJNkTqpRVFTK8Tu6U";

function getApiKeys() {
  const pool = process.env.GROQ_API_KEYS || process.env.GROQ_API_KEY || "";
  return pool
    .split(",")
    .map(function (k) { return k.trim(); })
    .filter(Boolean);
}

async function fetchFast(url, options, ms) {
  const controller = new AbortController();
  const timer = setTimeout(function () { controller.abort(); }, ms || 8000);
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
    const res = await fetchFast("https://" + verifyHost + "/v1/accounts:lookup?key=" + FIREBASE_WEB_API_KEY, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idToken: idToken })
    }, 3000);
    return res.ok;
  } catch (e) {
    return true;
  }
}

async function fetchUrlContent(targetUrl, ua) {
  try {
    const res = await fetchFast(targetUrl, { headers: ua, redirect: "follow" }, 2500);
    if (!res.ok) return "";
    const html = await res.text();
    return html
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 2000);
  } catch (e) {
    return "";
  }
}

async function searchLiveWeb(query) {
  const results = new Array();
  const ua = { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36" };
  try {
    const wikiHost = "en.wikipedia." + "org";
    const wUrl = "https://" + wikiHost + "/w/api.php?action=query&list=search&srsearch=" + encodeURIComponent(query) + "&srlimit=2&format=json&origin=*";
    const wRes = await fetchFast(wUrl, { headers: ua }, 2200);
    if (wRes.ok) {
      const wData = await wRes.json();
      const hits = (wData.query && wData.query.search) || new Array();
      hits.forEach(function (h) {
        const cleanSnippet = String(h.snippet || "").replace(/<[^>]+>/g, "");
        results.push({
          title: h.title,
          snippet: cleanSnippet,
          url: "https://" + wikiHost + "/wiki/" + encodeURIComponent(String(h.title).replace(/ /g, "_"))
        });
      });
    }
  } catch (e) {}
  return results.slice(0, 3);
}

async function runCloudflareVision(accountId, apiToken, cfHost, imageBase64, promptText) {
  const headers = {
    "Authorization": "Bearer " + apiToken,
    "Content-Type": "application/json"
  };

  // 1. Try Cloudflare Llama 3.2 11B Vision Instruct (auto-accepting license if prompted)
  try {
    const llamaVisionUrl = "https://" + cfHost + "/client/v4/accounts/" + accountId + "/ai/run/@cf/meta/llama-3.2-11b-vision-instruct";
    const payload = {
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: promptText },
            { type: "image_url", image_url: { url: imageBase64 } }
          ]
        }
      ],
      max_tokens: 512
    };

    let res1 = await fetchFast(llamaVisionUrl, {
      method: "POST",
      headers: headers,
      body: JSON.stringify(payload)
    }, 8000);

    let raw1 = await res1.text();
    if (!res1.ok && /agree|license/i.test(raw1)) {
      await fetchFast(llamaVisionUrl, {
        method: "POST",
        headers: headers,
        body: JSON.stringify({ prompt: "agree" })
      }, 3000);
      res1 = await fetchFast(llamaVisionUrl, {
        method: "POST",
        headers: headers,
        body: JSON.stringify(payload)
      }, 8000);
      raw1 = await res1.text();
    }

    if (res1.ok) {
      const j1 = JSON.parse(raw1);
      const r1 = j1 && j1.result && (j1.result.response || j1.result.description);
      if (r1) return { reply: String(r1).trim() };
    }
  } catch (e) {}

  // 2. Fallback to Cloudflare LLaVA 1.5 7B HF (raw byte array)
  try {
    const b64Clean = String(imageBase64).replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, "");
    const imgBytes = Array.from(new Uint8Array(Buffer.from(b64Clean, "base64")));
    const llavaUrl = "https://" + cfHost + "/client/v4/accounts/" + accountId + "/ai/run/@cf/llava-hf/llava-1.5-7b-hf";
    const res2 = await fetchFast(llavaUrl, {
      method: "POST",
      headers: headers,
      body: JSON.stringify({
        image: imgBytes,
        prompt: promptText,
        max_tokens: 512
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

async function askCloudflareFallback(formattedMessages, imageBase64) {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID || "";
  const apiToken = process.env.CLOUDFLARE_API_TOKEN || "";
  if (!accountId || !apiToken) {
    return { error: "CLOUDFLARE_ACCOUNT_ID or CLOUDFLARE_API_TOKEN is missing." };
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
    const cfRes = await fetchFast(cfUrl, {
      method: "POST",
      headers: {
        "Authorization": "Bearer " + apiToken,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ messages: plainMessages })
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

async function createStripeSession(plan, cycle, email, origin) {
  const stripeKey = process.env.STRIPE_SECRET_KEY || "";
  if (!stripeKey) {
    return {
      message: "Stripe checkout is coming soon! For Malawi payments, email promisebandeh217@gmail.com to get the Airtel Money / Mpamba number."
    };
  }
  const amountCents = plan === "Premier"
    ? (cycle === "yearly" ? 9000 : 900)
    : (cycle === "yearly" ? 4000 : 400);

  const params = new URLSearchParams();
  params.append("mode", "subscription");
  params.append("success_url", (origin || "https://netlify.app") + "?plan=" + encodeURIComponent(plan));
  params.append("cancel_url", origin || "https://netlify.app");
  if (email) params.append("customer_email", email);
  params.append("line_items[price_data][currency]", "usd");
  params.append("line_items[price_data][unit_amount]", String(amountCents));
  params.append("line_items[price_data][recurring][interval]", cycle === "yearly" ? "year" : "month");
  params.append("line_items[price_data][product_data][name]", "Yaza AI " + plan + " (" + cycle + ")");
  params.append("line_items[quantity]", "1");

  const stripeHost = "api.stripe." + "com";
  const res = await fetchFast("https://" + stripeHost + "/v1/checkout/sessions", {
    method: "POST",
    headers: {
      "Authorization": "Bearer " + stripeKey,
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body: params.toString()
  }, 4500);
  const data = await res.json();
  if (res.ok && data.url) {
    return { checkoutUrl: data.url };
  }
  return { message: (data.error && data.error.message) || "Stripe checkout unavailable." };
}

function selectRelevantChunks(fullDoc, userQuery, maxChars) {
  maxChars = maxChars || 2400;
  if (!fullDoc) return "";
  if (fullDoc.length <= maxChars) return fullDoc;

  const chunks = new Array();
  const chunkSize = 800;
  for (let i = 0; i < fullDoc.length; i += chunkSize) {
    chunks.push({ index: i, text: fullDoc.slice(i, i + chunkSize) });
  }

  const keywords = String(userQuery || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(function (w) { return w.length > 2; });

  const scored = chunks.map(function (c) {
    const lower = c.text.toLowerCase();
    let score = c.index === 0 ? 2 : 0;
    for (const kw of keywords) {
      if (lower.includes(kw)) score += 3;
    }
    return { index: c.index, text: c.text, score: score };
  });

  scored.sort(function (a, b) { return b.score - a.score; });
  const picked = scored.slice(0, 3).sort(function (a, b) { return a.index - b.index; });
  return picked.map(function (p) { return p.text; }).join("\n...\n").slice(0, maxChars);
}

async function getActiveGroqModels(host, headers) {
  const now = Date.now();
  if (cachedModels && cachedModels.length && (now - cachedModelsAt) < 600000) {
    return cachedModels;
  }
  try {
    const modelsRes = await fetchFast("https://" + host + "/openai/v1/models", { headers: headers }, 2500);
    const modelsData = await modelsRes.json();
    if (modelsRes.ok && Array.isArray(modelsData.data) && modelsData.data.length) {
      const allIds = modelsData.data.map(function (m) { return m.id; });
      cachedModels = allIds;
      cachedModelsAt = now;
      return allIds;
    }
  } catch (e) {}
  return new Array(
    "llama-3.1-8b-instant",
    "llama-3.3-70b-versatile"
  );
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
    } catch (e) {
      return {
        statusCode: 200,
        headers: corsHeaders,
        body: JSON.stringify({ reply: "Invalid request format. Please resend your message." })
      };
    }

    if (bodyData.action === "create_checkout") {
      const origin = event.headers.origin || event.headers.Origin || "";
      const checkout = await createStripeSession(bodyData.plan || "Pro", bodyData.cycle || "monthly", bodyData.email || "", origin);
      return { statusCode: 200, headers: corsHeaders, body: JSON.stringify(checkout) };
    }

    const messages = Array.isArray(bodyData.messages) ? bodyData.messages : new Array();
    const imageBase64 = bodyData.imageBase64 || null;
    const docContext = bodyData.docContext || null;
    const userMemory = bodyData.userMemory || "";
    const userTier = String(bodyData.userTier || "Free");
    const isPremier = /Premier/i.test(userTier);

    const lastMsgObj = messages.at(-1);
    const lastUserText = String((lastMsgObj && lastMsgObj.content) || "").trim();

    const ua = { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36" };
    const urlMatch = lastUserText.match(/https?:\/\/[^\s)]+/i);
    let urlPageContext = "";
    if (urlMatch && !imageBase64) {
      const pageText = await fetchUrlContent(urlMatch.at(0), ua);
      if (pageText) {
        urlPageContext = "\n\n[WEBPAGE CONTENT]\n" + pageText;
      }
    }

    const needsSearch = !imageBase64 && !docContext && !urlPageContext && /\b(news|latest|today|2025|2026|president|price|score|weather|who is|what happened)\b/i.test(lastUserText);
    const webHits = needsSearch ? await searchLiveWeb(lastUserText) : new Array();
    const webContextBlock = webHits.length
      ? "\n\n[WEB RESULTS]\n" + webHits.map(function (w, idx) {
          return (idx + 1) + ". " + w.title + ": " + w.snippet.slice(0, 200) + (w.url ? " (" + w.url + ")" : "");
        }).join("\n")
      : "";

    const cacheKey = (!imageBase64 && !docContext && !userMemory && !webHits.length && !urlPageContext && messages.length <= 2 && lastUserText)
      ? lastUserText.toLowerCase()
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

    const FENCE = String.fromCharCode(96, 96, 96);

    const systemText = new Array(
      "You are Yaza AI — a helpful AI assistant with real-time web search, vision OCR, coding support, and fluent English & Malawian languages (Chichewa, Chitumbuka, Chiyao). Today: " + today + ".",
      "- Reply in English unless the user writes in another language (such as Chichewa, Chitumbuka, or Chiyao).",
      "- Put code inside fenced blocks (" + FENCE + "python, " + FENCE + "javascript, " + FENCE + "html, etc.).",
      "- ONLY when asked who built, created, made, or owns you, reply: \"I was built by Promise Bande, a student at the Malawi University of Science and Technology (MUST).\""
    ).join("\n");

    const memoryBlock = (userMemory && userMemory.trim())
      ? "\n[MEMORY]\n" + userMemory.trim().slice(0, 600)
      : "";

    const relevantDoc = (docContext && docContext.content)
      ? "\n[FILE: " + docContext.name + "]\n" + selectRelevantChunks(docContext.content, lastUserText, 2400)
      : "";

    const systemPrompt = {
      role: "system",
      content: systemText + memoryBlock + urlPageContext + webContextBlock + relevantDoc
    };

    const cleanHistory = messages.slice(-4).map(function (m, idx, arr) {
      const limit = idx === arr.length - 1 ? 1500 : 350;
      return {
        role: m.role === "assistant" ? "assistant" : "user",
        content: String(m.content || "").slice(0, limit)
      };
    });

    const formattedMessages = imageBase64
      ? new Array({
          role: "user",
          content: new Array(
            { type: "text", text: lastUserText || "Describe what you see in this image clearly." },
            { type: "image_url", image_url: { url: imageBase64 } }
          )
        })
      : new Array(systemPrompt).concat(cleanHistory);

    const keys = getApiKeys();
    const host = "api." + "groq.com";
    let lastError = "";

    for (const apiKey of keys) {
      const headers = {
        "Authorization": "Bearer " + apiKey,
        "Content-Type": "application/json"
      };

      const allIds = await getActiveGroqModels(host, headers);
      const fastPool = allIds.filter(function (id) { return /llama-3\.1-8b-instant/i.test(id); });
      const flagshipPool = allIds.filter(function (id) { return /llama-3\.3-70b|llama-4/i.test(id) && !/guard/i.test(id); });
      const backupPool = allIds.filter(function (id) { return !/whisper|guard|tts|embed|vision|orpheus|safeguard|allam/i.test(id); });
      const visionPool = allIds.filter(function (id) { return /vision|llama-4|scout|maverick|pixtral|llava/i.test(id) && !/guard/i.test(id); });

      const models = imageBase64
        ? visionPool.slice(0, 3)
        : Array.from(new Set(isPremier ? flagshipPool.concat(fastPool, backupPool) : fastPool.concat(flagshipPool, backupPool))).slice(0, 4);

      for (const model of models) {
        try {
          const response = await fetchFast("https://" + host + "/openai/v1/chat/completions", {
            method: "POST",
            headers: headers,
            body: JSON.stringify({
              model: model,
              messages: formattedMessages,
              temperature: 0.65,
              max_tokens: 950
            })
          }, 7500);

          const data = await response.json();
          if (response.ok) {
            const firstChoice = data.choices && data.choices.at(0);
            const reply = ((firstChoice && firstChoice.message && firstChoice.message.content) || "").trim();
            if (!reply) continue;
            if (cacheKey && reply.length < 3000) {
              if (responseCache.size >= MAX_CACHE_ITEMS) {
                const firstKey = responseCache.keys().next().value;
                responseCache.delete(firstKey);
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
          lastError = err.message || "Groq timeout";
        }
      }
    }

    const cfOut = await askCloudflareFallback(formattedMessages, imageBase64);
    if (cfOut && cfOut.reply) {
      return {
        statusCode: 200,
        headers: corsHeaders,
        body: JSON.stringify({ reply: cfOut.reply })
      };
    }

    return {
      statusCode: 200,
      headers: corsHeaders,
      body: JSON.stringify({ reply: "API Notice: " + (lastError || (cfOut && cfOut.error) || "Please try again in a moment.") })
    };
  } catch (error) {
    return {
      statusCode: 200,
      headers: corsHeaders,
      body: JSON.stringify({ reply: "Error: " + error.message })
    };
  }
}
