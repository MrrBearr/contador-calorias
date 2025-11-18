// api/parse-food.js  (COLE SOBRE O ARQUIVO EXISTENTE)
import PRetry from "p-retry";
import { GoogleGenAI } from "@google/genai";

/**
 * Helper: basic numeric sanity checks
 */
function isReasonableItem(it){
  if(!it || typeof it !== 'object') return false;
  const needed = ['name','quantity','unit','kcal','carbs','protein','fat','sodium'];
  for(const k of needed) if(!(k in it)) return false;
  // types
  if(typeof it.name !== 'string') return false;
  // numbers (allow strings that parse to numbers)
  const nums = ['quantity','kcal','carbs','protein','fat','sodium'];
  for(const n of nums){
    const v = Number(it[n]);
    if(Number.isNaN(v)) return false;
    // simple sanity ranges
    if(n === 'quantity' && (v <= 0 || v > 5000)) return false;
    if(n === 'kcal' && (v < 0 || v > 2000)) return false;
    if(n === 'protein' && (v < 0 || v > 500)) return false;
    if(n === 'carbs' && (v < 0 || v > 1000)) return false;
    if(n === 'fat' && (v < 0 || v > 500)) return false;
    if(n === 'sodium' && (v < 0 || v > 20000)) return false;
  }
  // unit small check
  if(typeof it.unit !== 'string' || it.unit.length > 10) return false;
  return true;
}

/**
 * Local fallback deterministic parser:
 * - tenta extrair por regex e por tabela local (simples).
 * - deve retornar array de items com as mesmas chaves.
 * (implemente aqui a sua tabela NUTR_TABLE ou compartilhe do projeto)
 */
function localFallback(inputText){
  // implementação simples: split por + e usar heurística básica
  const parts = inputText.split(/\+|,/).map(s=>s.trim()).filter(Boolean);
  // exemplo de tabela mínima — você pode expandir com sua tabela real
  const table = {
    'ovo': {kcal:78, protein:6.3, carbs:0.6, fat:5.3, sodium:62, unit:'un'},
    'pão': {kcal:70, protein:3.5, carbs:12, fat:1.2, sodium:120, unit:'un'},
    'peito de frango': {kcal:165, protein:31, carbs:0, fat:3.6, sodium:74, unit:'100g'}
  };

  function extractQty(s){
    const m = s.match(/(\d+(?:[.,]\d+)?)/);
    if(!m) return 1;
    return Number(m[1].replace(',','.'));
  }

  const items = parts.map(seg => {
    const lower = seg.toLowerCase();
    let key = Object.keys(table).find(k => lower.includes(k));
    const qty = extractQty(lower);
    if(key){
      const base = table[key];
      if(base.unit && base.unit.includes('100')){
        const factor = qty/100;
        return {
          name: seg,
          quantity: qty,
          unit: 'g',
          kcal: Math.round(base.kcal*factor),
          carbs: +(base.carbs*factor).toFixed(1),
          protein: +(base.protein*factor).toFixed(1),
          fat: +(base.fat*factor).toFixed(1),
          sodium: Math.round(base.sodium*factor)
        };
      } else {
        return {
          name: seg,
          quantity: qty,
          unit: base.unit || 'un',
          kcal: Math.round(base.kcal*qty),
          carbs: +(base.carbs*qty).toFixed(1),
          protein: +(base.protein*qty).toFixed(1),
          fat: +(base.fat*qty).toFixed(1),
          sodium: Math.round(base.sodium*qty)
        };
      }
    }
    // unknown: return placeholder conservative values (small)
    return {
      name: seg,
      quantity: qty,
      unit: 'un',
      kcal: 50 * qty,
      carbs: 10 * qty,
      protein: 2 * qty,
      fat: 2 * qty,
      sodium: 50 * qty
    };
  });

  return items;
}

/**
 * Build a very strict few-shot prompt that forces JSON-only output.
 * Include several examples (few-shot) to reduce hallucination.
 */
function buildPrompt(input){
  const examples = [
`Input: 2 ovos + 1 fatia de pão
Output: [
  {"name":"Ovo","quantity":2,"unit":"un","kcal":156,"carbs":1.2,"protein":12.6,"fat":10.6,"sodium":124},
  {"name":"Fatia de pão","quantity":1,"unit":"un","kcal":70,"carbs":12,"protein":3.5,"fat":1.2,"sodium":120}
]`,
`Input: 150g peito de frango grelhado
Output: [
  {"name":"Peito de frango","quantity":150,"unit":"g","kcal":248,"carbs":0,"protein":46.5,"fat":5.4,"sodium":111}
]`,
`Input: 1 maçã pequena
Output: [
  {"name":"Maçã","quantity":100,"unit":"g","kcal":52,"carbs":14,"protein":0.3,"fat":0.2,"sodium":1}
]`
  ];

  const prompt = `
You are a strict JSON-only converter. For the given Input line, RETURN ONLY a strict JSON ARRAY with objects that include exactly these keys:
name (string), quantity (number), unit (string, 'g' or 'un'), kcal (number), carbs (number), protein (number), fat (number), sodium (number).
Do NOT include any extra text, explanation, or markdown. Output must be pure JSON.

${examples.join("\n\n")}

Input: ${input}
Output:
`;
  return prompt;
}

function sanitizeAndValidateArray(arr){
  if(!Array.isArray(arr)) return {ok:false,reason:'not_array'};
  const out = [];
  for(const raw of arr){
    // try to coerce fields
    const name = raw.name || raw.nome || raw.item || null;
    const quantity = Number(raw.quantity ?? raw.qty ?? raw.q) || 0;
    const unit = (raw.unit || raw.unidade || 'un') + '';
    const kcal = Number(raw.kcal ?? raw.kcalories ?? raw.energy) || 0;
    const carbs = Number(raw.carbs ?? raw.carbo ?? raw.carbohydrates) || 0;
    const protein = Number(raw.protein ?? raw.proteina) || 0;
    const fat = Number(raw.fat ?? raw.gordura) || 0;
    const sodium = Number(raw.sodium ?? raw.sodio) || 0;

    const item = {name, quantity, unit, kcal, carbs, protein, fat, sodium};
    if(!isReasonableItem(item)) return {ok:false,reason:'invalid_item',item};
    out.push(item);
  }
  return {ok:true,items:out};
}

/* ========== main handler ========== */
export default async function handler(req, res){
  if(req.method !== 'POST') return res.status(405).json({ok:false,error:'method'});
  const { prompt } = req.body ?? {};
  if(!prompt) return res.status(400).json({ok:false,error:'prompt required'});

  const rawKeys = (process.env.GENAI_KEYS || '').split(';').map(s=>s.trim()).filter(Boolean);
  if(rawKeys.length === 0) return res.status(500).json({ok:false,error:'no_keys'});

  const chosenKey = rawKeys[Math.floor(Date.now()/30000) % rawKeys.length]; // deterministic slot rotate
  const client = new GoogleGenAI({ apiKey: chosenKey });

  const fullPrompt = buildPrompt(prompt);

  try {
    const result = await PRetry(async ()=>{
      const r = await client.models.generateContent({ model: 'gemini-2.5-pro', contents: fullPrompt });
      if(!r || (typeof r.text === 'undefined' && typeof r.output === 'undefined')) throw new Error('invalid_response');
      return r;
    }, { retries: 2 });

    const text = result.text ?? result.output ?? String(result);
    // extract first JSON array
    const m = text.match(/(\[.*\])/s);
    if(!m) {
      // no JSON found -> fallback
      const items = localFallback(prompt);
      return res.json({ok:true,source:'fallback',confidence:'low',items});
    }

    let parsed;
    try {
      parsed = JSON.parse(m[1]);
    } catch(e){
      // invalid JSON -> fallback
      const items = localFallback(prompt);
      return res.json({ok:true,source:'fallback',confidence:'low',items});
    }

    // validate & sanitize
    const validated = sanitizeAndValidateArray(parsed);
    if(!validated.ok){
      // IA returned malformed / unrealistic -> fallback
      const items = localFallback(prompt);
      return res.json({ok:true,source:'fallback',confidence:'low',items, reason: validated.reason || 'invalid'});
    }

    // success
    return res.json({ok:true,source:'ai',confidence:'high',items: validated.items});
  } catch(err){
    console.error('parse-food error', err && err.message);
    // final fallback
    const items = localFallback(prompt);
    return res.json({ok:true,source:'fallback',confidence:'low',items, error: err && err.message});
  }
}
