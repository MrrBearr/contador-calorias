CONTADOR de CALORIAS — Vercel-ready (Animated)

O que tem aqui:
- index.html (client) com animações
- api/parse-food.js (Vercel serverless function) que chama Gemini 2.5 Pro
- vercel.json configuração de build/routes

ATENÇÃO sobre rate-limiting:
- Serverless functions são efêmeras. Para aproximar a política "2 req / 60s por chave" nós usamos um esquema baseado em *30s slots* que escolhe a chave de forma determinística por tempo.
- Isso distribui chamadas entre chaves e limita a chave para aproximadamente 2 usos/min, mas NÃO garante estrita contagem global em alto tráfego. Para garantia absoluta use um servidor com estado (Redis) ou um serviço dedicado.

Como implantar no Vercel:
1) Crie um repositório Git com estes arquivos e conecte no Vercel OR faça deploy direto via CLI:
   - `vercel login`
   - `vercel` (no diretório deste projeto)
2) Configure as variáveis de ambiente em Vercel (Project Settings -> Environment Variables):
   - GENAI_KEYS = sk_YOURKEY1;sk_YOURKEY2
3) Deploy. O endpoint ficará em /api/parse-food

Testar localmente:
- Instale Vercel CLI (`npm i -g vercel`) e rode `vercel dev` (requer login). Ou você pode testar a função diretamente com um pequeno Node server.

Observações:
- NÃO exponha chaves no frontend.
- Se quiser, posso gerar o repositório ZIP pronto e instrui você a subir — quer que eu gere o ZIP e te mande o link pra baixar?
