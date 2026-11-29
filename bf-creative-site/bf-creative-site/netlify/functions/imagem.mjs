// Função do Netlify: cria o design como IMAGEM a sério (modelo Flux, grátis na Cloudflare).
// 1) a Groq transforma o pedido do cliente num "brief" profissional em inglês;
// 2) a Cloudflare Workers AI desenha a imagem (FLUX.2 klein → FLUX.1 schnell).
// Chaves só nas variáveis do Netlify: CF_ACCOUNT_ID, CF_API_TOKEN (e GROQ_API_KEY, opcional).
const STYLES = {
  Livre: "the art style that best suits the request (e.g. modern illustration, watercolor, cute cartoon or elegant lettering)",
  Minimalista: "minimalist modern line art, clean uniform strokes, 1-2 colours, lots of negative space, Scandinavian aesthetic",
  Divertido: "cute kawaii cartoon illustration, bold clean outlines, vibrant cheerful colours, adorable expressions",
  Vintage: "retro vintage badge/emblem, screen-print style with subtle distressed texture, muted earthy palette (cream, mustard, terracotta, teal)",
  Elegante: "elegant fine-line illustration with delicate botanical details, black and gold palette, refined serif and script typography",
  Desportivo: "bold athletic varsity/college style, strong contrast, dynamic shapes, team-jersey look",
  Floral: "soft watercolor florals arranged as a wreath or bouquet, pastel palette with sage greens, romantic and delicate",
};
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
const post = (url, init, ms) => fetch(url, { method: "POST", ...init, signal: AbortSignal.timeout(ms) });

export default async (req) => {
  if (req.method !== "POST") return json({ error: "method" }, 405);
  const ACC = process.env.CF_ACCOUNT_ID, TOK = process.env.CF_API_TOKEN;
  if (!ACC || !TOK) return json({ error: "sem chave" }, 501); // o site volta ao modo antigo

  let b; try { b = await req.json(); } catch { return json({ error: "pedido inválido" }, 400); }
  const pedido = String(b.prompt || "").slice(0, 300).trim();
  if (!pedido) return json({ error: "vazio" }, 400);
  const style = STYLES[b.style] ? b.style : "Livre";
  const area = String(b.area || "product").slice(0, 60);
  const dark = !!b.dark, variant = parseInt(b.variant) === 1 ? 1 : 0;
  const ratio = Math.min(Math.max(Number(b.ratio) || 1, 0.5), 2); // largura/altura da zona de impressão
  const bg = dark ? "solid pure black background (#000000)" : "solid pure white background (#FFFFFF)";

  // 1) brief em inglês (Groq). Se falhar, usa um brief simples.
  let brief = "", titulo = "Design";
  const GROQ = process.env.GROQ_API_KEY;
  if (GROQ) {
    const ask = `You are the senior art director of a Portuguese personalised-gifts shop. Write ONE prompt (60-110 words, English) for the FLUX image model to create a professional, print-ready standalone artwork (it will later be printed on a ${area}, but the image itself must show ONLY the artwork).
Customer request (Portuguese): """${pedido}"""
Art style: ${STYLES[style]}.
${variant ? "Make it a CLEARLY DIFFERENT concept from the obvious one (different composition, framing or art treatment)." : "Make the most appealing, direct interpretation of the request."}
Rules:
- Bestseller quality, like top Etsy/Redbubble designs: one strong focal subject, balanced centered composition, rich detail, harmonious palette.
- ${dark ? "Bright, light colours that pop on a dark garment." : "Saturated colours that look great printed on a white product."}
- Only if the customer asked for text (a name, phrase or date), include it in double quotes EXACTLY as written (keep accents) and describe beautiful typography for it. Otherwise say "no text". Never add other words, logos or signatures.
- No copyrighted characters, team crests or brand logos: describe an original alternative.
- NEVER mention or depict the product (no mug, cup, bottle, shirt, phone case, label or packaging shape) and no coloured background panel behind the art.
- End with: "isolated on a ${bg}, flat 2D artwork only, no product, no mockup, no frame, no border, no shadow on the background".
Reply only with JSON: {"prompt":"...","titulo":"short title in European Portuguese"}`;
    for (const model of ["llama-3.3-70b-versatile", "openai/gpt-oss-20b", "llama-3.1-8b-instant"]) {
      try {
        const r = await post("https://api.groq.com/openai/v1/chat/completions", {
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${GROQ}` },
          body: JSON.stringify({ model, messages: [{ role: "user", content: ask }], temperature: variant ? 1 : 0.7, max_tokens: 700, response_format: { type: "json_object" }, ...(model.includes("gpt-oss") ? { reasoning_effort: "low" } : {}) }),
        }, 6000);
        if (!r.ok) continue;
        const d = await r.json(); const v = JSON.parse(d.choices?.[0]?.message?.content || "{}");
        if (v.prompt && v.prompt.length > 20) { brief = String(v.prompt).slice(0, 1500); titulo = String(v.titulo || titulo).slice(0, 60); break; }
      } catch {}
    }
  }
  if (!brief) brief = `Professional print-ready standalone artwork: ${pedido}. Style: ${STYLES[style]}. ${variant ? "Alternative creative composition." : ""} Bestseller quality, centered composition, isolated on a ${bg}, flat 2D artwork only, no product, no mockup, no frame, no border.`;

  // 2) imagem (Cloudflare Workers AI) — tamanho próximo da proporção da zona de impressão
  const r64 = (x) => Math.max(512, Math.round(x / 64) * 64);
  const W = ratio >= 1 ? 1024 : r64(1024 * ratio), H = ratio >= 1 ? r64(1024 / ratio) : 1024;
  const seed = Math.floor(Math.random() * 2147483647);
  const base = `https://api.cloudflare.com/client/v4/accounts/${ACC}/ai/run/`;
  const pick = (d) => d?.result?.image || d?.image || "";
  const tries = [
    ["@cf/black-forest-labs/flux-2-klein-4b", async (m) => {
      const f = new FormData(); f.append("prompt", brief); f.append("width", String(W)); f.append("height", String(H));
      return post(base + m, { headers: { Authorization: `Bearer ${TOK}` }, body: f }, 30000);
    }],
    ["@cf/black-forest-labs/flux-1-schnell", (m) => post(base + m, {
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOK}` },
      body: JSON.stringify({ prompt: brief, steps: 6, seed }),
    }, 25000)],
  ];
  const detail = []; let limit = true;
  for (const [model, run] of tries) {
    try {
      const r = await run(model);
      if (!r.ok) { const t = (await r.text()).slice(0, 200); if (r.status !== 429 && !/neuron|quota|limit/i.test(t)) limit = false; detail.push({ modelo: model, estado: r.status, erro: t }); continue; }
      const img = pick(await r.json());
      if (!img) { limit = false; detail.push({ modelo: model, erro: "sem imagem" }); continue; }
      const mime = img.startsWith("iVBOR") ? "image/png" : img.startsWith("UklGR") ? "image/webp" : "image/jpeg";
      return json({ img: `data:${mime};base64,${img}`, titulo, modelo: model });
    } catch (e) { limit = false; detail.push({ modelo: model, erro: String(e.message || e).slice(0, 120) }); }
  }
  return json({ error: limit ? "limite" : "falhou", detail }, limit ? 429 : 502);
};
