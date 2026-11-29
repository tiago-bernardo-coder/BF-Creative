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
- SVG com menos de 6000 caracteres. Responde apenas com o JSON, sem explicações.`;

  // Tenta vários fornecedores grátis por ordem: Groq → Gemini → Mistral.
  // Só são usados os que tiverem chave configurada no Netlify.
  const parse = (text) => {
    const t = String(text || "").replace(/```(?:json|svg|xml)?/gi, "");
    let svg = "", titulo = "Design";
    try { const m = t.match(/\{[\s\S]*\}/); const v = JSON.parse(m ? m[0] : t); svg = v.svg || ""; titulo = v.titulo || titulo; } catch {}
    if (!/^\s*<svg[\s>]/i.test(svg)) { const m = t.match(/<svg[\s\S]*<\/svg>/i); svg = m ? m[0].replace(/\\"/g, '"').replace(/\\n/g, "\n") : ""; }
    if (!svg) throw Object.assign(new Error("sem svg na resposta"), { status: 422 });
    return { svg, titulo: String(titulo).slice(0, 60) };
  };
  const post = (url, headers, body) => fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
  const openaiStyle = async (url, key, models, extra = {}) => {
    let err;
    for (const model of models) {
      const body = { model, messages: [{ role: "user", content: ask }], temperature: 0.8, max_tokens: 6000, ...extra };
      let r = await post(url, { Authorization: `Bearer ${key}` }, body);
      if (r.status === 400 && Object.keys(extra).length) { for (const k of Object.keys(extra)) delete body[k]; r = await post(url, { Authorization: `Bearer ${key}` }, body); }
      if (r.status === 429) throw Object.assign(new Error("limite"), { status: 429 });
      if (!r.ok) { err = Object.assign(new Error((await r.text()).slice(0, 200)), { status: r.status, model }); continue; }
      const d = await r.json();
      try { return parse(d.choices?.[0]?.message?.content); } catch (e) { err = Object.assign(e, { model }); }
    }
    throw err || new Error("sem modelos");
  };
  const gemini = async (key) => {
    let err;
    for (const model of MODELS) {
      const r = await post(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, { "x-goog-api-key": key },
        { contents: [{ role: "user", parts: [{ text: ask }] }], generationConfig: { temperature: 0.8, maxOutputTokens: 8192 } });
      if (r.status === 429) throw Object.assign(new Error("limite"), { status: 429 });
      if (!r.ok) { err = Object.assign(new Error((await r.text()).slice(0, 200)), { status: r.status, model }); continue; }
      const d = await r.json();
      try { return parse((d.candidates?.[0]?.content?.parts || []).map(p => p.text || "").join("")); } catch (e) { err = Object.assign(e, { model }); }
    }
    throw err || new Error("gemini");
  };
  const list = (v, def) => (v || def).split(",").map(x => x.trim()).filter(Boolean);
  const providers = [
    process.env.GROQ_API_KEY && ["groq", () => openaiStyle("https://api.groq.com/openai/v1/chat/completions", process.env.GROQ_API_KEY, list(process.env.GROQ_MODEL, "openai/gpt-oss-120b,llama-3.3-70b-versatile,openai/gpt-oss-20b"), { reasoning_effort: "low" })],
    process.env.GEMINI_API_KEY && ["gemini", () => gemini(process.env.GEMINI_API_KEY)],
    process.env.MISTRAL_API_KEY && ["mistral", () => openaiStyle("https://api.mistral.ai/v1/chat/completions", process.env.MISTRAL_API_KEY, list(process.env.MISTRAL_MODEL, "mistral-small-latest"))],
  ].filter(Boolean);
  if (!providers.length) return json({ error: "sem chave", detail: "Nenhuma chave configurada no Netlify (GROQ_API_KEY)." }, 500);

  let allLimited = true; const detail = [];
  for (const [name, run] of providers) {
    try { return json(await run()); }
    catch (e) { if (e.status !== 429) allLimited = false; detail.push({ ia: name, modelo: e.model, estado: e.status, erro: String(e.message).slice(0, 200) }); }
  }
  return json({ error: allLimited ? "limite" : "falhou", detail }, allLimited ? 429 : 502);
};
