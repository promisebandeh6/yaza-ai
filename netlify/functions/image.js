const FIREBASE_WEB_API_KEY = process.env.FIREBASE_WEB_API_KEY || "AIzaSyDPxHbo3jobqQUF4mSJNkTqpRVFTK8Tu6U";
const PROJECT_ID = "yaza-ai-d5ed4";
const UNLIMITED_EMAILS = new Set(["promisebandeh217@gmail.com", "promisebandeh6@gmail.com"]);
const imageCooldowns = new Map();

function getCorsHeaders(origin) {
  const allowed = !origin || /netlify\.app|localhost|127\.0\.0\.1/i.test(origin) ? (origin || "*") : "https://netlify.app";
  return {
    "Access-Control-Allow-Origin": allowed,
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Content-Type": "application/json"
  };
}

function expandKnownEntities(query) {
  const map = [
    { rx: /\bmust\b/i, full: "Malawi University of Science and Technology" },
    { rx: /\bunima\b/i, full: "University of Malawi" },
    { rx: /\bmubas\b/i, full: "Malawi University of Business and Applied Sciences" },
    { rx: /\bluanar\b/i, full: "Lilongwe University of Agriculture and Natural Resources" },
    { rx: /\bmzuni\b/i, full: "Mzuzu University" }
  ];
  let expanded = query;
  for (const item of map) {
    if (item.rx.test(expanded) && !expanded.toLowerCase().includes(item.full.toLowerCase())) {
      expanded = expanded.replace(item.rx, item.full);
    }
  }
  return expanded;
}

async function fetchRealWebImageBase64(rawQuery) {
  const ua = { "User-Agent": "YazaAI/1.0 (https://netlify.app)" };
  const expandedQuery = expandKnownEntities(rawQuery);
  const searchTerms = Array.from(new Set([expandedQuery, rawQuery]));

  for (const term of searchTerms) {
    // 1. Search Wikimedia Commons for official logos, emblems, and real photographs
    try {
      const commonsHost = "commons.wikimedia." + "org";
      const searchUrl = "https://" + commonsHost + "/w/api.php?action=query&generator=search&gsrsearch=" +
        encodeURIComponent(term) + "&gsrnamespace=6&gsrlimit=5&prop=imageinfo&iiprop=url&iiurlwidth=512&format=json&origin=*";
      const res = await fetch(searchUrl, { headers: ua });
      if (res.ok) {
        const data = await res.json();
        const pages = (data.query && data.query.pages) ? Object.values(data.query.pages) : [];
        for (const p of pages) {
          const info = p.imageinfo && p.imageinfo[0];
          const thumbUrl = info && (info.thumburl || info.url);
          if (thumbUrl && /\.(png|jpg|jpeg)$/i.test(thumbUrl)) {
            const imgRes = await fetch(thumbUrl, { headers: ua });
            if (imgRes.ok) {
              const buf = await imgRes.arrayBuffer();
              if (buf.byteLength > 250) {
                const mime = thumbUrl.toLowerCase().endsWith(".png") ? "image/png" : "image/jpeg";
                return "data:" + mime + ";base64," + Buffer.from(buf).toString("base64");
              }
            }
          }
        }
      }
    } catch (e) {}

    // 2. Search Wikipedia Main Page Image (pageimages) for organizations, universities, people, and places
    try {
      const wikiHost = "en.wikipedia." + "org";
      const cleanEntity = term.replace(/\b(official|real|logo|emblem|crest|seal|photo|picture|image|of|the)\b/gi, " ").replace(/\s+/g, " ").trim();
      if (cleanEntity.length >= 2) {
        const wUrl = "https://" + wikiHost + "/w/api.php?action=query&generator=search&gsrsearch=" +
          encodeURIComponent(cleanEntity) + "&gsrlimit=3&prop=pageimages&pithumbsize=512&format=json&origin=*";
        const wRes = await fetch(wUrl, { headers: ua });
        if (wRes.ok) {
          const wData = await wRes.json();
          const wPages = (wData.query && wData.query.pages) ? Object.values(wData.query.pages) : [];
          for (const wp of wPages) {
            const src = wp.thumbnail && wp.thumbnail.source;
            if (src && /\.(png|jpg|jpeg)$/i.test(src)) {
              const iRes = await fetch(src, { headers: ua });
              if (iRes.ok) {
                const buf = await iRes.arrayBuffer();
                if (buf.byteLength > 250) {
                  const mime = src.toLowerCase().endsWith(".png") ? "image/png" : "image/jpeg";
                  return "data:" + mime + ";base64," + Buffer.from(buf).toString("base64");
                }
              }
            }
          }
        }
      }
    } catch (e) {}
  }

  return null;
}

async function verifyAndCheckQuota(authHeader, skipCooldown) {
  const idToken = String(authHeader || "").replace(/^Bearer\s+/i, "").trim();
  if (!idToken) return { ok: false, status: 401, error: "Sign in required." };

  try {
    const idHost = "identitytoolkit." + "googleapis.com";
    const authRes = await fetch("https://" + idHost + "/v1/accounts:lookup?key=" + FIREBASE_WEB_API_KEY, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idToken: idToken })
    });
    if (!authRes.ok) return { ok: false, status: 401, error: "Session expired. Please sign in again." };
    const authData = await authRes.json();
    const userObj = authData.users && authData.users[0];
    if (!userObj) return { ok: false, status: 401, error: "Invalid user." };

    const uid = userObj.localId;
    const email = String(userObj.email || "").toLowerCase().trim();

    if (!skipCooldown) {
      const now = Date.now();
      const lastHit = imageCooldowns.get(uid) || 0;
      if (now - lastHit < 3500) {
        return { ok: false, status: 429, error: "Please wait a few seconds between picture requests." };
      }
      imageCooldowns.set(uid, now);
    }

    if (UNLIMITED_EMAILS.has(email)) {
      return { ok: true, uid: uid, email: email, tier: "Premier" };
    }

    const fsHost = "firestore." + "googleapis.com";
    const docUrl = "https://" + fsHost + "/v1/projects/" + PROJECT_ID + "/databases/(default)/documents/users/" + uid + "/profile/tier";
    const tierRes = await fetch(docUrl, { headers: { "Authorization": "Bearer " + idToken } });
    let plan = "Free";
    let usedCount = 0;

    if (tierRes.ok) {
      const tierDoc = await tierRes.json();
      const fields = tierDoc.fields || {};
      plan = (fields.plan && fields.plan.stringValue) || "Free";
      usedCount = Number((fields.usedCount && fields.usedCount.integerValue) || 0);
    }

    if (!/^Pro|^Premier/i.test(plan) && usedCount >= 50) {
      return { ok: false, status: 403, error: "You have reached your 50 free requests limit. Please upgrade to Yaza Pro or Premier!" };
    }

    return { ok: true, uid: uid, email: email, tier: plan };
  } catch (e) {
    return { ok: true, uid: "fallback", email: "", tier: "Free" };
  }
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
    const body = JSON.parse(event.body || "{}");
    const isLogoFetch = body.action === "fetch_logo" || body.preferReal === true;

    const authHeader = event.headers.authorization || event.headers.Authorization || "";
    const guard = await verifyAndCheckQuota(authHeader, isLogoFetch);
    if (!guard.ok) {
      return {
        statusCode: guard.status || 403,
        headers: corsHeaders,
        body: JSON.stringify({ error: guard.error })
      };
    }

    if (body.action === "fetch_logo") {
      const instName = String(body.institution || "").trim();
      const logoBase64 = instName ? await fetchRealWebImageBase64(instName + " logo") : null;
      return {
        statusCode: 200,
        headers: corsHeaders,
        body: JSON.stringify({ logoBase64: logoBase64 })
      };
    }

    const rawPrompt = String(body.prompt || "").trim().slice(0, 600);
    const imageBase64 = body.imageBase64 || null;

    if (!rawPrompt) {
      return { statusCode: 400, headers: corsHeaders, body: JSON.stringify({ error: "Prompt is required" }) };
    }

    // When the user asks for an official logo, emblem, crest, or real image of an institution/brand, fetch the authentic image first
    if (!imageBase64 && (body.preferReal || /\b(logo|emblem|crest|seal|flag|official|real\s+one|authentic)\b/i.test(rawPrompt))) {
      const realImg = await fetchRealWebImageBase64(rawPrompt);
      if (realImg) {
        return {
          statusCode: 200,
          headers: corsHeaders,
          body: JSON.stringify({ imageUrl: realImg, isRealSource: true })
        };
      }
    }

    const accountId = process.env.CLOUDFLARE_ACCOUNT_ID || "";
    const apiToken = process.env.CLOUDFLARE_API_TOKEN || "";

    if (!accountId || !apiToken) {
      return {
        statusCode: 200,
        headers: corsHeaders,
        body: JSON.stringify({
          error: "CLOUDFLARE_ACCOUNT_ID or CLOUDFLARE_API_TOKEN is missing in Netlify Environment Variables."
        })
      };
    }

    const cfHost = "api.cloudflare." + "com";
    const expanded = expandKnownEntities(rawPrompt);
    const safePrompt = expanded.split(/\s+/).length <= 3
      ? "A clean, family-friendly, high-resolution photograph of " + expanded + " in bright natural daylight, realistic, sharp focus"
      : expanded + ", family-friendly, high resolution, clear lighting";

    async function extractImageResponse(res) {
      if (!res.ok) return null;
      const ct = res.headers.get("content-type") || "";
      if (ct.includes("application/json")) {
        const j = await res.json();
        const b64 = j && j.result && j.result.image;
        return b64 ? ("data:image/png;base64," + b64) : null;
      }
      const buf = await res.arrayBuffer();
      return buf.byteLength > 100 ? ("data:image/png;base64," + Buffer.from(buf).toString("base64")) : null;
    }

    if (imageBase64) {
      const b64Clean = String(imageBase64).replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, "");
      const imgBytes = Array.from(new Uint8Array(Buffer.from(b64Clean, "base64")));

      const editUrl = "https://" + cfHost + "/client/v4/accounts/" + accountId + "/ai/run/@cf/runwayml/stable-diffusion-v1-5-img2img";
      const editRes = await fetch(editUrl, {
        method: "POST",
        headers: {
          "Authorization": "Bearer " + apiToken,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          prompt: safePrompt,
          image: imgBytes,
          strength: 0.65
        })
      });

      const editedImg = await extractImageResponse(editRes);
      if (editedImg) {
        return {
          statusCode: 200,
          headers: corsHeaders,
          body: JSON.stringify({ imageUrl: editedImg })
        };
      }
    }

    const models = [
      "@cf/black-forest-labs/flux-1-schnell",
      "@cf/bytedance/stable-diffusion-xl-lightning",
      "@cf/stabilityai/stable-diffusion-xl-base-1.0"
    ];

    let lastErr = "";
    for (const model of models) {
      const cfUrl = "https://" + cfHost + "/client/v4/accounts/" + accountId + "/ai/run/" + model;
      const cfRes = await fetch(cfUrl, {
        method: "POST",
        headers: {
          "Authorization": "Bearer " + apiToken,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ prompt: safePrompt })
      });

      const imgDataUrl = await extractImageResponse(cfRes);
      if (imgDataUrl) {
        return {
          statusCode: 200,
          headers: corsHeaders,
          body: JSON.stringify({ imageUrl: imgDataUrl })
        };
      }

      const errTxt = await cfRes.text();
      lastErr = "Cloudflare AI (" + cfRes.status + "): " + errTxt.slice(0, 160);
    }

    return {
      statusCode: 200,
      headers: corsHeaders,
      body: JSON.stringify({ error: lastErr || "Could not generate image right now." })
    };
  } catch (err) {
    return {
      statusCode: 200,
      headers: corsHeaders,
      body: JSON.stringify({ error: err.message })
    };
  }
}
