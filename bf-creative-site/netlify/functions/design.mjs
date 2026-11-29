// Função do Netlify: recebe o pedido do cliente e pede o design a uma IA grátis.
// Chaves guardadas no Netlify (GROQ_API_KEY, GEMINI_API_KEY, MISTRAL_API_KEY) — nunca aparecem no site.
const MODELS = (process.env.GEMINI_MODEL || "gemini-flash-latest,gemini-2.5-flash").split(",").map(s => s.trim()).filter(Boolean);
const STYLES = ["Livre", "Minimalista", "Divertido", "Vintage", "Elegante", "Desportivo", "Floral"];

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });

export default async (req) => {
  if (req.method !== "POST") return json({ error: "method" }, 405);

  let b;
  try { b = await req.json(); } catch { return json({ error: "pedido inválido" }, 400); }
  const prompt = String(b.prompt || "").slice(0, 300).trim();
  if (!prompt) return json({ error: "vazio" }, 400);
  const style = STYLES.includes(b.style) ? b.style : "Livre";
  const area = String(b.area || "peça").slice(0, 80);
  const color = String(b.color || "Branco").slice(0, 20);
  const vw = Math.min(Math.max(parseInt(b.vw) || 400, 100), 800);
  const vh = Math.min(Math.max(parseInt(b.vh) || 400, 100), 1200);
  const dark = !!b.dark;

  const ask = `És um designer gráfico de uma loja portuguesa de produtos personalizados (BF Creative). Cria UM design vetorial para impressão no ${area}.
Pedido do cliente: """${prompt}"""
Estilo: ${style === "Livre" ? "à tua escolha, o que fizer mais sentido para o pedido" : style}.
A peça é ${color.toLowerCase()} — ${dark ? "escura, por isso usa cores claras e vivas (branco, tons pastel, dourado) que se vejam bem" : "clara, por isso usa cores escuras e saturadas que contrastem; nunca uses branco como cor principal"}.
Regras técnicas obrigatórias:
- Responde só com JSON: {"svg":"<svg ...>...</svg>","titulo":"nome curto do design em português"}.
- O SVG tem viewBox="0 0 ${vw} ${vh}", fundo transparente (sem retângulo de fundo), composição centrada, margem de 4% e ocupa bem a área.
- Ilustração vetorial plana, pronta a imprimir: formas simples e limpas, no máximo 6 cores, traços com espessura visível.
- Se o pedido tiver texto, nomes ou datas, escreve-os exatamente como pedido, com acentos corretos, grandes e legíveis.
- Para texto usa só font-family genéricas: "Arial, sans-serif", "Georgia, serif", "Impact, sans-serif" ou "cursive", com font-weight.
- Proibido: <image>, <script>, <foreignObject>, <style> com @import, links externos, filtros complexos, animações, logótipos de marcas, clubes ou personagens protegidas por direitos de autor (se pedirem, cria uma alternativa original).
- SVG com menos de 9000 caracteres.`;

  // Tenta vários fornecedores grátis por ordem: Groq → Gemini → Mistral.
  // Só são usados os que tiverem chave configurada no Netlify.
  const parse = (text) => {
    const m = String(text || "").match(/\{[\s\S]*\}/);
    const v = JSON.parse(m ? m[0] : text);
    if (!/^\s*<svg[\s>]/i.test(v.svg || "")) throw new Error("sem svg");
    return { svg: v.svg, titulo: String(v.titulo || "Design").slice(0, 60) };
  };
  const openaiStyle = async (url, key, model, extra = {}) => {
    const body = { model, messages: [{ role: "user", content: ask }], temperature: 0.9, max_tokens: 8000, response_format: { type: "json_object" }, ...extra };
    let r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` }, body: JSON.stringify(body) });
    if (r.status === 400 && Object.keys(extra).length) { // modelo não aceita os extras: tenta sem eles
      for (const k of Object.keys(extra)) delete body[k];
      r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` }, body: JSON.stringify(body) });
    }
    if (!r.ok) throw Object.assign(new Error("http"), { status: r.status });
    const d = await r.json();
    return parse(d.choices?.[0]?.message?.content);
  };
  const gemini = async (key) => {
    let lastErr;
    for (const model of MODELS) {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: ask }] }], generationConfig: { responseMimeType: "application/json", temperature: 0.9, maxOutputTokens: 8192 } }),
      });
      if (!r.ok) { lastErr = Object.assign(new Error("http"), { status: r.status }); if (r.status === 429) throw lastErr; continue; }
      const d = await r.json();
      return parse((d.candidates?.[0]?.content?.parts || []).map(p => p.text || "").join(""));
    }
    throw lastErr || new Error("gemini");
  };
  const providers = [
    process.env.GROQ_API_KEY && (() => openaiStyle("https://api.groq.com/openai/v1/chat/completions", process.env.GROQ_API_KEY, process.env.GROQ_MODEL || "openai/gpt-oss-120b", { reasoning_effort: "low" })),
    process.env.GEMINI_API_KEY && (() => gemini(process.env.GEMINI_API_KEY)),
    process.env.MISTRAL_API_KEY && (() => openaiStyle("https://api.mistral.ai/v1/chat/completions", process.env.MISTRAL_API_KEY, process.env.MISTRAL_MODEL || "mistral-small-latest")),
  ].filter(Boolean);
  if (!providers.length) return json({ error: "sem chave" }, 500);

  let allLimited = true;
  for (const run of providers) {
    try { return json(await run()); }
    catch (e) { if (e.status !== 429) allLimited = false; }
  }
  return json({ error: allLimited ? "limite" : "falhou" }, allLimited ? 429 : 502);
};
