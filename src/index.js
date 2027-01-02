const GITHUB_RAW_BASE = "https://raw.githubusercontent.com/Irpadhi-lang/lr-astrology/main";

const STATIC_MIME_TYPES = {
  "/": "text/html; charset=utf-8",
  "/index.html": "text/html; charset=utf-8",
  "/manifest.json": "application/manifest+json; charset=utf-8",
  "/launchericon-48x48.png": "image/png",
  "/launchericon-72x72.png": "image/png",
  "/launchericon-96x96.png": "image/png",
  "/launchericon-144x144.png": "image/png",
  "/launchericon-192x192.png": "image/png",
  "/launchericon-512x512.png": "image/png",
  "/favicon.ico": "image/png"
};


// ===================== నా డైరీ క్లౌడ్ సింక్ =====================
const DIARY_CLIENT_ID = '158096291133-8jlcteedgoq2jvj67ebkpo99b4592nv6.apps.googleusercontent.com';
const DIARY_CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS'
};

// Google ID టోకెన్ ధృవీకరణ (ఉచితం — Google తోనే)
async function diaryVerifyGoogle(idToken) {
  if (!idToken) return null;
  try {
    const r = await fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(idToken));
    if (!r.ok) return null;
    const j = await r.json();
    if (DIARY_CLIENT_ID && j.aud !== DIARY_CLIENT_ID) return null;
    if (!j.email) return null;
    if (j.exp && Number(j.exp) * 1000 < Date.now()) return null;
    return { email: String(j.email).toLowerCase(), name: j.name || '' };
  } catch (e) {
    return null;
  }
}

// రెండు జాబితాలను id ప్రకారం కలపడం (కొత్తవి ముందు)
function diaryMergeById(a, b) {
  const map = new Map();
  (a || []).forEach(function (x) { if (x && x.id != null) map.set(String(x.id), x); });
  (b || []).forEach(function (x) { if (x && x.id != null) map.set(String(x.id), x); });
  return Array.from(map.values()).sort(function (x, y) { return Number(y.id) - Number(x.id); });
}
// ================================================================

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // CORS Preflight
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type"
        }
      });
    }


    // 0a. యాప్ (WebView) కోసం లాగిన్ కోడ్ — Chrome లో లాగిన్ చేసి కోడ్ ద్వారా టోకెన్ అందుకోవడం
    if (url.pathname === "/diary/code") {
      const codeJson = Object.assign({ 'Content-Type': 'application/json' }, DIARY_CORS);
      if (request.method === "POST") {
        let b = {};
        try { b = await request.json(); } catch (e) { }
        const code = String(b.code || "").toUpperCase().slice(0, 12);
        if (!code || !b.idToken) {
          return new Response(JSON.stringify({ error: "bad" }), { status: 400, headers: codeJson });
        }
        const who = await diaryVerifyGoogle(b.idToken);
        if (!who) return new Response(JSON.stringify({ error: "unauthorized" }), { status: 401, headers: codeJson });
        await env.DIARY.put("code:" + code, JSON.stringify({ idToken: b.idToken, email: who.email }), { expirationTtl: 600 });
        return new Response(JSON.stringify({ ok: true }), { headers: codeJson });
      }
      if (request.method === "GET") {
        const code = (url.searchParams.get("code") || "").toUpperCase();
        if (!code) return new Response(JSON.stringify({ error: "no code" }), { status: 400, headers: codeJson });
        const cur = await env.DIARY.get("code:" + code);
        if (!cur) return new Response(JSON.stringify({ pending: true }), { headers: codeJson });
        return new Response(cur, { headers: codeJson });
      }
    }

    // 0. నా డైరీ క్లౌడ్ సింక్ — Google లాగిన్ తో
    if (url.pathname === "/diary/sync") {
      const diaryJson = Object.assign({ 'Content-Type': 'application/json' }, DIARY_CORS);
      if (request.method !== "POST") {
        return new Response("use POST /diary/sync", { status: 405, headers: DIARY_CORS });
      }
      let diaryBody = {};
      try { diaryBody = await request.json(); } catch (e) { diaryBody = {}; }
      const diaryWho = await diaryVerifyGoogle(diaryBody.idToken || "");
      if (!diaryWho) {
        return new Response(JSON.stringify({ error: "unauthorized" }), { status: 401, headers: diaryJson });
      }
      if (!env.DIARY) {
        return new Response(JSON.stringify({ error: "KV binding DIARY missing" }), { status: 500, headers: diaryJson });
      }
      try {
        const diaryKey = "diary:" + diaryWho.email;
        let diaryStored = { profiles: [], porutham: [] };
        try {
          const cur = await env.DIARY.get(diaryKey);
          if (cur) diaryStored = JSON.parse(cur);
        } catch (e) { }
        const diaryMerged = {
          profiles: diaryMergeById(diaryStored.profiles, diaryBody.profiles),
          porutham: diaryMergeById(diaryStored.porutham, diaryBody.porutham)
        };
        if ((diaryBody.profiles && diaryBody.profiles.length) || (diaryBody.porutham && diaryBody.porutham.length)) {
          await env.DIARY.put(diaryKey, JSON.stringify(diaryMerged));
        }
        return new Response(JSON.stringify({
          ok: true, email: diaryWho.email,
          profiles: diaryMerged.profiles, porutham: diaryMerged.porutham
        }), { headers: diaryJson });
      } catch (e) {
        return new Response(JSON.stringify({ error: "server", detail: String(e) }), { status: 500, headers: diaryJson });
      }
    }

    // 1. Razorpay Order Create Route
    if (
      (url.pathname === "/api/razorpay/create-order" || url.pathname === "/create-order") &&
      request.method === "POST"
    ) {
      if (!env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET) {
        return new Response(
          JSON.stringify({ error: "Razorpay keys not configured in Cloudflare" }),
          {
            status: 500,
            headers: {
              "Content-Type": "application/json",
              "Access-Control-Allow-Origin": "*"
            }
          }
        );
      }

      try {
        const body = await request.json();
        const amountRupees = Number(body.amount);
        if (!amountRupees || amountRupees <= 0) {
          return new Response(
            JSON.stringify({ error: "Invalid amount" }),
            {
              status: 400,
              headers: {
                "Content-Type": "application/json",
                "Access-Control-Allow-Origin": "*"
              }
            }
          );
        }

        const amountPaise = Math.round(amountRupees * 100);
        const basicAuth = btoa(`${env.RAZORPAY_KEY_ID.trim()}:${env.RAZORPAY_KEY_SECRET.trim()}`);

        const rzpRes = await fetch("https://api.razorpay.com/v1/orders", {
          method: "POST",
          headers: {
            "Authorization": `Basic ${basicAuth}`,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            amount: amountPaise,
            currency: "INR",
            receipt: `rcpt_${Date.now()}`,
            notes: {
              purpose: body.purpose || "wallet_recharge",
              page: "/visitor"
            }
          })
        });

        const orderData = await rzpRes.json();
        if (!rzpRes.ok) {
          return new Response(
            JSON.stringify({ error: "Failed to create Razorpay order", details: orderData }),
            {
              status: rzpRes.status,
              headers: {
                "Content-Type": "application/json",
                "Access-Control-Allow-Origin": "*"
              }
            }
          );
        }

        return new Response(
          JSON.stringify({
            orderId: orderData.id,
            order_id: orderData.id,
            amount: orderData.amount,
            currency: orderData.currency,
            keyId: env.RAZORPAY_KEY_ID.trim()
          }),
          {
            status: 200,
            headers: {
              "Content-Type": "application/json",
              "Access-Control-Allow-Origin": "*",
              "Cache-Control": "no-store"
            }
          }
        );
      } catch (err) {
        return new Response(
          JSON.stringify({ error: "Order creation error", details: err.message }),
          {
            status: 500,
            headers: {
              "Content-Type": "application/json",
              "Access-Control-Allow-Origin": "*"
            }
          }
        );
      }
    }

    // 2. Razorpay Payment Signature Verification Route
    if (
      (url.pathname === "/api/razorpay/verify-payment" || url.pathname === "/verify-payment") &&
      request.method === "POST"
    ) {
      if (!env.RAZORPAY_KEY_SECRET) {
        return new Response(
          JSON.stringify({ error: "RAZORPAY_KEY_SECRET not set" }),
          {
            status: 500,
            headers: {
              "Content-Type": "application/json",
              "Access-Control-Allow-Origin": "*"
            }
          }
        );
      }

      try {
        const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = await request.json();
        const payload = `${razorpay_order_id}|${razorpay_payment_id}`;

        const encoder = new TextEncoder();
        const key = await crypto.subtle.importKey(
          "raw",
          encoder.encode(env.RAZORPAY_KEY_SECRET.trim()),
          { name: "HMAC", hash: "SHA-256" },
          false,
          ["sign"]
        );
        const sigBuf = await crypto.subtle.sign("HMAC", key, encoder.encode(payload));
        const expectedHex = Array.from(new Uint8Array(sigBuf))
          .map((b) => b.toString(16).padStart(2, "0"))
          .join("");

        const isValid = expectedHex === razorpay_signature;

        return new Response(
          JSON.stringify({
            ok: isValid,
            verified: isValid,
            paymentId: razorpay_payment_id,
            orderId: razorpay_order_id
          }),
          {
            status: isValid ? 200 : 400,
            headers: {
              "Content-Type": "application/json",
              "Access-Control-Allow-Origin": "*"
            }
          }
        );
      } catch (err) {
        return new Response(
          JSON.stringify({ error: "Verification error", details: err.message }),
          {
            status: 500,
            headers: {
              "Content-Type": "application/json",
              "Access-Control-Allow-Origin": "*"
            }
          }
        );
      }
    }

    if (url.pathname === "/api/agora-token") {
      const channel = (url.searchParams.get("channel") || "astrology-room").trim();
      const uidStr = (url.searchParams.get("uid") || "0").trim();
      const roleParam = (url.searchParams.get("role") || "publisher").toLowerCase();
      const expireSeconds = Math.min(
        Math.max(parseInt(url.searchParams.get("expire") || "3600", 10) || 3600, 60),
        86400
      );

      if (!env.AGORA_APP_ID || !env.AGORA_APP_CERTIFICATE) {
        return new Response(
          JSON.stringify({
            error: "AGORA_APP_ID or AGORA_APP_CERTIFICATE not set in Cloudflare"
          }),
          {
            status: 500,
            headers: {
              "Content-Type": "application/json",
              "Access-Control-Allow-Origin": "*"
            }
          }
        );
      }

      try {
        const uidNum = /^\d+$/.test(uidStr) ? parseInt(uidStr, 10) : 0;
        const privilegeExpireTs = Math.floor(Date.now() / 1000) + expireSeconds;
        const token = await buildRtcToken007({
          appId: env.AGORA_APP_ID.trim(),
          appCertificate: env.AGORA_APP_CERTIFICATE.trim(),
          channelName: channel,
          uid: uidNum,
          role: roleParam === "subscriber" ? "subscriber" : "publisher",
          privilegeExpireTs
        });

        return new Response(
          JSON.stringify({
            token,
            appId: env.AGORA_APP_ID.trim(),
            channel,
            uid: uidNum,
            expireAt: privilegeExpireTs
          }),
          {
            status: 200,
            headers: {
              "Content-Type": "application/json",
              "Access-Control-Allow-Origin": "*",
              "Cache-Control": "no-store"
            }
          }
        );
      } catch (err) {
        return new Response(
          JSON.stringify({ error: "Token generation failed", details: err.message }),
          {
            status: 500,
            headers: {
              "Content-Type": "application/json",
              "Access-Control-Allow-Origin": "*"
            }
          }
        );
      }
    }
    // ---- AI సహాయం (కొత్త ప్రశ్నలకు) ----
    if (url.pathname === "/api/ai-ask" && request.method === "POST") {
      if (!env.SARVAM_API_KEY) {
        return new Response(JSON.stringify({ error: "SARVAM_API_KEY not set" }), {
          status: 500,
          headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" }
        });
      }
      try {
        const body = await request.json();
        const question = String(body.question || "").slice(0, 600).trim();
        if (!question) {
          return new Response(JSON.stringify({ error: "no question" }), {
            status: 400,
            headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" }
          });
        }
        const imageText = String(body.image_text || "").slice(0, 1500).trim();
        const c = body.chart || {};
        const chartLine = [
          "లగ్నం: " + (c.lagna || ""),
          "చంద్ర రాశి: " + (c.rashi || ""),
          "జన్మ నక్షత్రం: " + (c.nakshatra || ""),
          "గ్రహ స్థితులు: " + Object.keys(c.grahaBhavalu || {})
            .map((k) => k + " " + c.grahaBhavalu[k] + "వ భావంలో").join(", ")
        ].join("\n");

        const sys = "నీవు అనుభవజ్ఞుడైన తెలుగు వేద జ్యోతిష్య నిపుణుడు. " +
          "క్లయింట్ అడిగిన విషయానికి మాత్రమే సమాధానం చెప్పు. ఇచ్చిన జాతక వివరాల ఆధారంగానే చెప్పు, " +
          "లేని విషయాలు ఊహించకు. శాతాలు, డిగ్రీలు, అంకెలు రాయకు. " +
          "ఆధ్యాత్మిక ప్రసంగం, మోక్షం గురించి మాట్లాడకు. 'గ్రంథం' అని ఎక్కడా చెప్పకు. " +
          "సమాధానం తెలుగులో, పది పదిహేను వాక్యాలలో, చివరలో అవసరమైతే పరిహార మార్గంతో.";

        const aiRes = await fetch("https://api.sarvam.ai/v1/chat/completions", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "api-subscription-key": env.SARVAM_API_KEY
          },
          body: JSON.stringify({
            model: "sarvam-105b",
            temperature: 0.6,
            max_tokens: 900,
            messages: [
              { role: "system", content: sys },
              { role: "user", content: chartLine +
                (imageText ? "\n\nక్లయింట్ పంపిన చిత్రం నుంచి చదివిన వివరాలు:\n" + imageText : "") +
                "\n\nప్రశ్న: " + question }
            ]
          })
        });

        if (!aiRes.ok) {
          const t = await aiRes.text();
          return new Response(JSON.stringify({ error: "upstream", detail: t.slice(0, 300) }), {
            status: 502,
            headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" }
          });
        }
        const aiJson = await aiRes.json();
        const answer = aiJson?.choices?.[0]?.message?.content || "";
        return new Response(JSON.stringify({ answer }), {
          headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" }
        });
      } catch (e) {
        return new Response(JSON.stringify({ error: String(e) }), {
          status: 500,
          headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" }
        });
      }
    }


    

    // ---- ఫోటో నుంచి టెక్స్ట్ చదవడం (Sarvam Document AI) ----
    if (url.pathname === "/api/ocr" && request.method === "POST") {
      const H = { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" };
      if (!env.SARVAM_API_KEY) {
        return new Response(JSON.stringify({ error: "SARVAM_API_KEY not set" }), { status: 500, headers: H });
      }
      try {
        const body = await request.json();
        const dataUrl = String(body.image || "");
        const lang = String(body.language || "te-IN");
        const kind = String(body.contentType || "mixed");
        const m = dataUrl.match(/^data:([^;]+);base64,(.*)$/);
        if (!m) {
          return new Response(JSON.stringify({ error: "bad image" }), { status: 400, headers: H });
        }
        const mime = m[1];
        const bytes = Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0));
        if (bytes.length > 8 * 1024 * 1024) {
          return new Response(JSON.stringify({ error: "too large" }), { status: 413, headers: H });
        }

        const form = new FormData();
        form.append("file", new Blob([bytes], { type: mime }), "page.jpg");
        form.append("language", lang);
        form.append("output_format", "md");
        form.append("content_type", kind);

        const sub = await fetch("https://api.sarvam.ai/doc-ai/v1/job/parse", {
          method: "POST",
          headers: { "api-subscription-key": env.SARVAM_API_KEY },
          body: form
        });
        if (!sub.ok) {
          const t = await sub.text();
          return new Response(JSON.stringify({ error: "submit failed", detail: t.slice(0, 300) }),
            { status: 502, headers: H });
        }
        const job = await sub.json();
        const id = job.job_id;

        let status = job.status || "pending";
        for (let i = 0; i < 12; i++) {
          if (["completed", "partially_completed", "failed", "rejected"].includes(status)) break;
          await new Promise((r) => setTimeout(r, 1500));
          const st = await fetch(`https://api.sarvam.ai/doc-ai/v1/job/${id}/status`, {
            headers: { "api-subscription-key": env.SARVAM_API_KEY }
          });
          if (!st.ok) break;
          const sj = await st.json();
          status = sj.status || status;
        }
        if (status === "failed" || status === "rejected") {
          return new Response(JSON.stringify({ error: "job " + status }), { status: 502, headers: H });
        }

        const rs = await fetch(`https://api.sarvam.ai/doc-ai/v1/job/${id}/results`, {
          headers: { "api-subscription-key": env.SARVAM_API_KEY }
        });
        if (!rs.ok) {
          return new Response(JSON.stringify({ error: "results unavailable" }), { status: 502, headers: H });
        }
        const rj = await rs.json();
        let text = "";
        (rj.documents || []).forEach((d) => {
          (d.pages || []).forEach((p) => {
            (p.blocks || []).forEach((b) => {
              if (b.text) text += b.text + "\n";
            });
          });
        });
        text = text.replace(/\n{3,}/g, "\n\n").trim().slice(0, 1200);
        return new Response(JSON.stringify({ text, pages: 1 }), { headers: H });
      } catch (e) {
        return new Response(JSON.stringify({ error: String(e) }), { status: 500, headers: H });
      }
    }

    // ASSETS బైండింగ్ ఉంటే దాన్ని వాడండి, లేకపోతే ఫైళ్లను సురక్షితంగా సర్వ్ చేయండి
    if (env && env.ASSETS && typeof env.ASSETS.fetch === "function") {
      return env.ASSETS.fetch(request);
    }

    const cleanPath = url.pathname === "/" ? "/index.html" : url.pathname;
    const rawFilePath = cleanPath === "/favicon.ico" ? "/launchericon-48x48.png" : cleanPath;
    const contentType = STATIC_MIME_TYPES[url.pathname] || STATIC_MIME_TYPES[cleanPath];

    if (contentType) {
      const upstream = await fetch(`${GITHUB_RAW_BASE}${rawFilePath}`, {
        cf: { cacheTtl: 300, cacheEverything: true }
      });

      if (upstream.ok) {
        const headers = new Headers(upstream.headers);
        headers.set("Content-Type", contentType);
        headers.set("Access-Control-Allow-Origin", "*");
        return new Response(upstream.body, {
          status: upstream.status,
          headers
        });
      }
    }

    return new Response("Not Found", { status: 404 });
  }
};

// --- Agora AccessToken2 (007) Implementation using Web Crypto API ---
const VERSION = "007";
const SERVICE_RTC = 1;
const PRIVILEGE_JOIN_CHANNEL = 1;
const PRIVILEGE_PUBLISH_AUDIO = 2;
const PRIVILEGE_PUBLISH_VIDEO = 3;
const PRIVILEGE_PUBLISH_DATA = 4;

async function buildRtcToken007({
  appId,
  appCertificate,
  channelName,
  uid,
  role,
  privilegeExpireTs
}) {
  const issueTs = Math.floor(Date.now() / 1000);
  const expire = 0; // service level expire (0 = use privilege map)
  const salt = (crypto.getRandomValues(new Uint32Array(1))[0] % 99999999) + 1;

  // 1. Signing key = HMAC-SHA256(appCertificate, packUint32(issueTs)) -> HMAC-SHA256(..., packUint32(salt))
  const key1 = await hmacSha256(
    new TextEncoder().encode(appCertificate),
    packUint32(issueTs)
  );
  const signingKey = await hmacSha256(key1, packUint32(salt));

  // 2. Privileges map
  const privileges = new Map();
  privileges.set(PRIVILEGE_JOIN_CHANNEL, privilegeExpireTs);
  if (role === "publisher") {
    privileges.set(PRIVILEGE_PUBLISH_AUDIO, privilegeExpireTs);
    privileges.set(PRIVILEGE_PUBLISH_VIDEO, privilegeExpireTs);
    privileges.set(PRIVILEGE_PUBLISH_DATA, privilegeExpireTs);
  }

  // 3. RTC Service message
  const rtcServicePack = concatBytes([
    packUint16(SERVICE_RTC),
    packString(channelName),
    packString(uid === 0 ? "" : String(uid)),
    packMapUint32(privileges)
  ]);

  // 4. Inner message (appId, issueTs, expire, salt, services count + rtcServicePack)
  const innerMessage = concatBytes([
    packString(appId),
    packUint32(issueTs),
    packUint32(expire),
    packUint32(salt),
    packUint16(1), // 1 service
    rtcServicePack
  ]);

  // 5. Signature = HMAC-SHA256(signingKey, innerMessage)
  const signature = new Uint8Array(await hmacSha256(signingKey, innerMessage));

  // 6. Content = packString(signature) + innerMessage
  const content = concatBytes([packStringBytes(signature), innerMessage]);

  // 7. Compress with deflate-raw (if supported) or raw
  const compressed = await deflateRaw(content);

  return VERSION + toBase64(compressed);
}

function packUint16(val) {
  const buf = new ArrayBuffer(2);
  new DataView(buf).setUint16(0, val, true);
  return new Uint8Array(buf);
}

function packUint32(val) {
  const buf = new ArrayBuffer(4);
  new DataView(buf).setUint32(0, val >>> 0, true);
  return new Uint8Array(buf);
}

function packString(str) {
  const bytes = new TextEncoder().encode(str);
  return concatBytes([packUint16(bytes.length), bytes]);
}

function packStringBytes(bytes) {
  return concatBytes([packUint16(bytes.length), bytes]);
}

function packMapUint32(map) {
  const parts = [packUint16(map.size)];
  for (const [k, v] of map.entries()) {
    parts.push(packUint16(k), packUint32(v));
  }
  return concatBytes(parts);
}

function concatBytes(arrays) {
  const total = arrays.reduce((sum, a) => sum + a.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) {
    out.set(a, offset);
    offset += a.length;
  }
  return out;
}

async function hmacSha256(keyBytes, dataBytes) {
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  return crypto.subtle.sign("HMAC", cryptoKey, dataBytes);
}

async function deflateRaw(bytes) {
  if (typeof CompressionStream !== "undefined") {
    const cs = new CompressionStream("deflate-raw");
    const writer = cs.writable.getWriter();
    writer.write(bytes);
    writer.close();
    const buf = await new Response(cs.readable).arrayBuffer();
    return new Uint8Array(buf);
  }
  return bytes;
}

function toBase64(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}