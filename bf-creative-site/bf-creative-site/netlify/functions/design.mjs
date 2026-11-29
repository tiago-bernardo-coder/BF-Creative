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

  const variant = parseInt(b.variant) === 1 ? 1 : 0;
  const GUIDE = {
    Livre: "escolhe o estilo que melhor serve o pedido (ilustração cartoon limpa com texto, ou emblema, ou tipografia decorada)",
    Minimalista: "linhas finas e uniformes (stroke 3-5), 1 ou 2 cores, muito espaço livre, um ícone simples e texto pequeno em maiúsculas com letter-spacing largo",
    Divertido: "cartoon fofo com contorno escuro grosso (stroke 8-10), cores vivas e alegres, olhos grandes e expressões simpáticas, texto em letras grossas e arredondadas",
    Vintage: "emblema/badge retro circular ou em escudo, cores terrosas (#f3e3c3 creme, #d9a441 mostarda, #c4572e terracota, #2f5d62 petróleo, #2b2b2b), texto em arco com <textPath>, estrelas, raios e linhas decorativas",
    Elegante: "traço fino e delicado, tipografia serif itálica (Georgia), paleta preto/dourado (#b8901f)/bordeaux (#7a1f2b), pequenos ramos de folhas finas e ornamentos simétricos",
    Desportivo: "escudo ou número grande, letras condensadas e muito grossas (Impact), cores fortes e contrastantes, faixas diagonais e estrelas, aspeto de equipamento de clube",
    Floral: "flores (5 pétalas, rosas em espiral) e folhas à volta do texto em forma de coroa ou ramo, tons pastel (#f4a6b8, #f9d27a, #b8d8a8) com verde (#4f8a5b) e texto escuro"
  };
  const ask = `És diretor de arte de uma marca portuguesa de presentes personalizados (BF Creative). Cria UMA arte vetorial SVG profissional para imprimir no ${area}.

PEDIDO DO CLIENTE: """${prompt}"""
ESTILO: ${style} — ${GUIDE[style]}.
${variant ? "PROPOSTA B: faz uma abordagem claramente diferente da óbvia (por exemplo, emblema em vez de ilustração solta, ou composição mais tipográfica, ou outro enquadramento)." : "PROPOSTA A: a interpretação mais direta e apelativa do pedido."}
COR DA PEÇA: ${color.toLowerCase()} — ${dark ? "escura: usa cores claras e vivas (branco, creme, pastel, dourado) para contrastar" : "clara: usa cores escuras e saturadas; o branco só serve para brilhos dentro de formas coloridas"}.

COMO FAZER UM DESIGN BONITO (segue à risca):
1. Hierarquia: UM elemento principal grande (ilustração, ícone ou palavra-chave), um secundário (texto ou detalhe) e no máximo 2-3 pormenores decorativos.
2. Ilustração: constrói com formas sobrepostas (círculos, elipses, retângulos arredondados e <path> com curvas Q/C), contorno escuro uniforme (stroke-linejoin="round", stroke-linecap="round"), preenchimentos planos, uma sombra simples (mesma forma deslocada 6-10px numa cor mais escura) e 1-2 brilhos brancos semitransparentes.
3. Torna o assunto reconhecível pelos traços típicos: cão = focinho alongado, nariz, orelhas caídas; gato = orelhas triangulares, bigodes; chávena = pires, asa, vapor ondulado; coração, estrelas, flores com centro; pessoas em estilo simples e amigável.
4. Paleta: 3 a 5 cores harmoniosas e consistentes (define-as primeiro e reutiliza-as).
5. Tipografia: só escreve texto se o cliente pediu texto (um nome, uma frase, uma data). Nunca inventes texto, nunca escrevas "BF Creative" nem o nome do desenho. Se houver texto, escreve-o exatamente como pedido (acentos corretos). Título com font-weight 700-900 e font-size entre 12% e 22% da largura; texto secundário pequeno em maiúsculas com letter-spacing. Usa text-anchor="middle". O texto nunca pode sair da área nem sobrepor-se de forma ilegível.
6. Composição: centrada e equilibrada, ocupa 80-90% da área, margens de 5%. Podes usar moldura (círculo, escudo, fita/banner) para dar acabamento profissional.
7. Fundo transparente: não desenhes retângulos a cobrir a área toda.

REGRAS TÉCNICAS OBRIGATÓRIAS:
- Responde só com JSON: {"svg":"<svg ...>...</svg>","titulo":"nome curto do design em português"}.
- <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${vw} ${vh}">. Coordenadas sempre dentro do viewBox.
- Fontes permitidas: "Arial, sans-serif", "Georgia, serif", "Impact, sans-serif", "Trebuchet MS, sans-serif", "cursive". <textPath> pode usar href="#id" de um <path> em <defs>.
- Proibido: <image>, <script>, <foreignObject>, <style> com @import, links externos, filtros, animações, logótipos de marcas, clubes ou personagens protegidas por direitos de autor (se pedirem, cria uma alternativa original).
- SVG com menos de 7000 caracteres. Responde apenas com o JSON, sem explicações.`;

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
  const T0 = Date.now();
  const post = (url, headers, body, ms) => fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body), signal: ms ? AbortSignal.timeout(ms) : undefined });
  const openaiStyle = async (url, key, models, extra = {}) => {
    let err, lim = false;
    for (const [i, model] of models.entries()) {
      const body = { model, messages: [{ role: "user", content: ask }], temperature: variant ? 1 : 0.7, max_tokens: 8000, ...(i === 0 ? extra : {}) };
      // o 1.º modelo (que "pensa" mais) tem até 7 s; se demorar, passa a um modelo mais rápido para não exceder o tempo do Netlify
      const left = 9500 - (Date.now() - T0), ms = i === 0 && models.length > 1 ? Math.min(7000, left) : left;
      let r;
      try {
        r = await post(url, { Authorization: `Bearer ${key}` }, body, ms);
        if (r.status === 400 && i === 0 && Object.keys(extra).length) { for (const k of Object.keys(extra)) delete body[k]; r = await post(url, { Authorization: `Bearer ${key}` }, body, Math.max(1000, 9500 - (Date.now() - T0))); }
      } catch (e) { err = Object.assign(new Error("demorou demasiado"), { status: 504, model }); continue; }
      if (r.status === 429) { lim = true; err = Object.assign(new Error("limite"), { status: 429, model }); continue; } // cada modelo tem o seu limite: tenta o seguinte
      if (!r.ok) { err = Object.assign(new Error((await r.text()).slice(0, 200)), { status: r.status, model }); continue; }
      const d = await r.json();
      try { return parse(d.choices?.[0]?.message?.content); } catch (e) { err = Object.assign(e, { model }); }
    }
    if (err && lim && err.status !== 429 && err.status !== 504) throw err;
    throw lim ? Object.assign(new Error("limite"), { status: 429 }) : (err || new Error("sem modelos"));
  };
  const gemini = async (key) => {
    let err;
    for (const model of MODELS) {
      const r = await post(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, { "x-goog-api-key": key },
        { contents: [{ role: "user", parts: [{ text: ask }] }], generationConfig: { temperature: variant ? 1 : 0.7, maxOutputTokens: 8192 } });
      if (r.status === 429) throw Object.assign(new Error("limite"), { status: 429 });
      if (!r.ok) { err = Object.assign(new Error((await r.text()).slice(0, 200)), { status: r.status, model }); continue; }
      const d = await r.json();
      try { return parse((d.candidates?.[0]?.content?.parts || []).map(p => p.text || "").join("")); } catch (e) { err = Object.assign(e, { model }); }
    }
    throw err || new Error("gemini");
  };
  const list = (v, def = "") => (v || def).split(",").map(x => x.trim()).filter(Boolean);
  const providers = [
    process.env.GROQ_API_KEY && ["groq", () => openaiStyle("https://api.groq.com/openai/v1/chat/completions", process.env.GROQ_API_KEY, (process.env.GROQ_MODEL ? list(process.env.GROQ_MODEL) : (variant ? ["openai/gpt-oss-20b", "openai/gpt-oss-120b", "llama-3.3-70b-versatile"] : ["openai/gpt-oss-120b", "openai/gpt-oss-20b", "llama-3.3-70b-versatile"])), { reasoning_effort: process.env.GROQ_REASONING || "medium" })],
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
