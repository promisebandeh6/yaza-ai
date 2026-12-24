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
    const prompt = String(body.prompt || "").trim();
    if (!prompt) {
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
    const cfUrl = "https://" + cfHost + "/client/v4/accounts/" + accountId + "/ai/run/@cf/black-forest-labs/flux-1-schnell";

    const cfRes = await fetch(cfUrl, {
      method: "POST",
      headers: {
        "Authorization": "Bearer " + apiToken,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        prompt: prompt
      })
    });

    if (!cfRes.ok) {
      const errText = await cfRes.text();
      return {
        statusCode: 200,
        headers: corsHeaders,
        body: JSON.stringify({ error: "Cloudflare AI error (" + cfRes.status + "): " + errText.slice(0, 200) })
      };
    }

    const contentType = cfRes.headers.get("content-type") || "";
    if (contentType.includes("application/json")) {
      const json = await cfRes.json();
      const b64 = json && json.result && json.result.image;
      if (b64) {
        return {
          statusCode: 200,
          headers: corsHeaders,
          body: JSON.stringify({ imageUrl: "data:image/png;base64," + b64 })
        };
      }
      return {
        statusCode: 200,
        headers: corsHeaders,
        body: JSON.stringify({ error: "No image returned from Cloudflare FLUX." })
      };
    }

    const arrayBuf = await cfRes.arrayBuffer();
    const base64Image = Buffer.from(arrayBuf).toString("base64");
    return {
      statusCode: 200,
      headers: corsHeaders,
      body: JSON.stringify({ imageUrl: "data:image/png;base64," + base64Image })
    };
  } catch (err) {
    return {
      statusCode: 200,
      headers: corsHeaders,
      body: JSON.stringify({ error: err.message })
    };
  }
}
