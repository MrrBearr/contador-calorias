import PRetry from "p-retry";
import { GoogleGenAI } from "@google/genai";

const RATE_SLOTS_MS = 30_000; // 30s slot
// We'll map time slots to keys so each key is allowed up to 2 uses per minute
function chooseKey(keys) {
  if (!keys || keys.length === 0) return null;
  // slot index rotates every 30s, total slots per minute = 2 * keys.length
  const slotIndex = Math.floor(Date.now() / RATE_SLOTS_MS) % (keys.length * 2);
  const keyIndex = slotIndex % keys.length;
  return keys[keyIndex];
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  const { prompt } = req.body ?? {};
  if (!prompt) return res.status(400).json({ error: "prompt is required" });

  const raw = (process.env.GENAI_KEYS || "").split(";").map(s => s.trim()).filter(Boolean);
  if (raw.length === 0) return res.status(500).json({ error: "No GENAI_KEYS configured" });

  const chosenKey = chooseKey(raw);
  if (!chosenKey) return res.status(500).json({ error: "No key available" });

  const client = new GoogleGenAI({ apiKey: chosenKey });

  const fullPrompt = `
You are an assistant that converts food descriptions into strict JSON array.
Input: ${prompt}

RETURN ONLY VALID JSON (no extra text). Format:
[
  {"name":"Peito de frango","quantity":150,"unit":"g","kcal":248,"carbs":0,"protein":46.5,"fat":5.4,"sodium":111}
]
Always return a JSON array.
`;

  try {
    const result = await PRetry(async () => {
      const r = await client.models.generateContent({ model: "gemini-2.5-pro", contents: fullPrompt });
      if (!r || (typeof r.text === "undefined" && typeof r.output === "undefined")) throw new Error("Invalid response");
      return r;
    }, { retries: 2 });

    const text = result.text ?? result.output ?? String(result);
    const jsonMatch = text.match(/(\[.*\])/s);
    if (!jsonMatch) return res.status(500).json({ ok:false, error: "AI didn't return JSON", raw: text });
    let items;
    try { items = JSON.parse(jsonMatch[1]); } catch(e) { return res.status(500).json({ ok:false, error:"Failed parsing JSON", raw: jsonMatch[1] }); }
    return res.json({ ok:true, items });
  } catch (err) {
    console.error("Parse error:", err);
    return res.status(500).json({ ok:false, error: err.message ?? String(err) });
  }
}
