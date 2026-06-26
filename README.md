# Forja Builder Service

Serviço Node.js que gera sites automaticamente usando Claude API.

## Variáveis de Ambiente (Railway)

```
ANTHROPIC_API_KEY=sua_chave_aqui
GITHUB_TOKEN=seu_token_aqui
VERCEL_TOKEN=seu_token_aqui
DATABASE_URL=postgresql://postgres:senha@postgres.railway.internal:5432/railway
PORT=3000
```

## Endpoint

### POST /gerar-site

Recebe dados do lead e gera o site completo.

**Body:**
```json
{
  "id": 2,
  "nome": "Mutare Art Concept - Salão de Beleza Méier",
  "categoria": "Beleza",
  "telefone": "21971549116",
  "endereco": "R. Castro Alves, 99 - Méier, Rio de Janeiro",
  "cidade": "Rio de Janeiro",
  "rating": "4.9",
  "total_reviews": 73,
  "website_url": ""
}
```

**Response:**
```json
{
  "success": true,
  "slug": "mutare-art-concept-salao-de-beleza",
  "site_url": "https://forja-mutare-art-concept.vercel.app",
  "repo_path": "https://github.com/lucaspeskov-stack/nexus/tree/main/clientes/mutare-art-concept",
  "files_count": 8
}
```
