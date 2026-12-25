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
    const body = JSON.parse(event.body || "{}");
    const rawPrompt = String(body.prompt || "").trim();
    const imageBase64 = body.imageBase64 || null;

    if (!rawPrompt) {
      return { statusCode: 400, headers: corsHeaders, body: JSON.stringify({ error: "Prompt is required" }) };
    }

    const accountId = process.env.CLOUDFLARE_ACCOUNT_ID || "";
    const apiToken = process.env.CLOUDFLARE_API_TOKEN || "";

    if (!accountId || !apiToken) {
      return {
        statusCode: 200,
        headers: corsHeaders,
        body: JSON.stringify({
          error: "CLOUDFLARE_ACCOUNT_ID or CLOUDFLARE_API_TOKEN is missing in .env / Netlify Environment Variables."
        })
      };
    }

    const cfHost = "api.cloudflare." + "com";
    const safePrompt = rawPrompt.split(/\s+/).length <= 3
      ? "A clean, family-friendly, high-resolution photograph of " + rawPrompt + " in bright natural daylight, realistic, sharp focus"
      : rawPrompt + ", family-friendly, high resolution, clear lighting";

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

    // 1. Image-to-Image editing when an existing photo is attached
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

    // 2. Multi-model Text-to-Image generation with automatic fallback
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
      body: JSON.stringify({ error: lastErr || "Could not generate image right now. Try describing the scene in a few more words." })
    };
  } catch (err) {
    return {
      statusCode: 200,
      headers: corsHeaders,
      body: JSON.stringify({ error: err.message })
    };
  }
}
