const express = require("express");
const path = require("path");
const app = express();
app.use(express.json({ limit: "1mb" }));
app.use(express.static(path.join(__dirname, "public")));
const PORT = process.env.PORT || 3000;

app.get("/api/status", (_req, res) => {
  res.json({
    aiConfigured: Boolean(process.env.GEMINI_API_KEY || process.env.OPENAI_API_KEY),
    homeAssistantConfigured: Boolean(process.env.HOME_ASSISTANT_URL && process.env.HOME_ASSISTANT_TOKEN)
  });
});

app.post("/api/chat", async (req, res) => {
  try {
    const message = String(req.body.message || "").trim();
    const history = Array.isArray(req.body.history) ? req.body.history.slice(-12) : [];
    if (!message) return res.status(400).json({ error: "Escreva uma mensagem." });
    const system = "Você é Atlas, um assistente pessoal em português do Brasil. Responda de forma natural, objetiva e útil. Não invente ações realizadas. Para controlar dispositivos, use as ferramentas da interface ou explique claramente o que falta.";
    if (process.env.GEMINI_API_KEY) {
      const contents = [
        ...history.map(m => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: String(m.text || "") }] })),
        { role: "user", parts: [{ text: message }] }
      ];
      const response = await fetch("https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=" + encodeURIComponent(process.env.GEMINI_API_KEY), {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents, generationConfig: { temperature: 0.7, maxOutputTokens: 900 } })
      });
      const data = await response.json();
      if (!response.ok) return res.status(502).json({ error: data.error?.message || "Falha ao consultar a IA." });
      return res.json({ reply: data.candidates?.[0]?.content?.parts?.map(p => p.text || "").join("") || "Não consegui gerar uma resposta." });
    }
    if (process.env.OPENAI_API_KEY) {
      const response = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + process.env.OPENAI_API_KEY },
        body: JSON.stringify({ model: process.env.OPENAI_MODEL || "gpt-4o-mini", messages: [{ role: "system", content: system }, ...history.map(m => ({ role: m.role === "assistant" ? "assistant" : "user", content: String(m.text || "") })), { role: "user", content: message }] })
      });
      const data = await response.json();
      if (!response.ok) return res.status(502).json({ error: data.error?.message || "Falha ao consultar a IA." });
      return res.json({ reply: data.choices?.[0]?.message?.content || "Não consegui gerar uma resposta." });
    }
    return res.status(503).json({ error: "A IA ainda não foi configurada. Adicione GEMINI_API_KEY ou OPENAI_API_KEY nas variáveis do serviço." });
  } catch (error) {
    res.status(500).json({ error: "Erro interno ao conversar com Atlas." });
  }
});

async function haRequest(endpoint, options = {}) {
  const base = process.env.HOME_ASSISTANT_URL;
  const token = process.env.HOME_ASSISTANT_TOKEN;
  if (!base || !token) throw new Error("Configure HOME_ASSISTANT_URL e HOME_ASSISTANT_TOKEN no servidor.");
  const response = await fetch(base.replace(/\/$/, "") + endpoint, {
    ...options, headers: { Authorization: "Bearer " + token, "Content-Type": "application/json", ...(options.headers || {}) }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || "Home Assistant retornou um erro.");
  return data;
}

app.get("/api/devices", async (_req, res) => {
  try {
    const states = await haRequest("/api/states");
    res.json(states.filter(s => /^(light|switch|fan|cover|climate|media_player)\./.test(s.entity_id)).map(s => ({
      entity_id: s.entity_id, name: s.attributes.friendly_name || s.entity_id,
      state: s.state, domain: s.entity_id.split(".")[0]
    })));
  } catch (e) { res.status(503).json({ error: e.message }); }
});

app.post("/api/devices/:domain/:service", async (req, res) => {
  try {
    const { domain, service } = req.params;
    const entity_id = String(req.body.entity_id || "");
    if (!/^[a-z_]+$/.test(domain) || !/^[a-z_]+$/.test(service) || !entity_id.startsWith(domain + ".")) {
      return res.status(400).json({ error: "Comando ou dispositivo inválido." });
    }
    const result = await haRequest("/api/services/" + domain + "/" + service, {
      method: "POST", body: JSON.stringify({ entity_id })
    });
    res.json({ ok: true, result });
  } catch (e) { res.status(502).json({ error: e.message }); }
});

app.get("*", (_req, res) => res.sendFile(path.join(__dirname, "public", "index.html")));
app.listen(PORT, "0.0.0.0", () => console.log("Atlas online na porta " + PORT));
