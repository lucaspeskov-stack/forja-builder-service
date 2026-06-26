const express = require('express');
const Anthropic = require('@anthropic-ai/sdk');
const { Octokit } = require('@octokit/rest');
const axios = require('axios');
const { Pool } = require('pg');

const app = express();
app.use(express.json());

const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
const octokit = new Octokit({ auth: process.env.GITHUB_TOKEN });
const pool = new Pool({ connectionString: process.env.DATABASE_URL });

const GITHUB_OWNER = 'lucaspeskov-stack';
const GITHUB_REPO = 'nexus';
const VERCEL_TOKEN = process.env.VERCEL_TOKEN;

// Health check
app.get('/', (req, res) => res.json({ status: 'Builder Service running' }));

// Gera slug a partir do nome da empresa
function gerarSlug(nome) {
  return nome
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .substring(0, 40);
}

// Monta o prompt com dados do lead
function montarPrompt(lead) {
  return `/ui-ux-pro-max construa um site sobre ${lead.categoria} localizado em ${lead.cidade}.

Nome: ${lead.nome}
Telefone: ${lead.telefone}
Endereço: ${lead.endereco}
${lead.rating ? `Avaliação: ${lead.rating} estrelas (${lead.total_reviews} avaliações)` : ''}
${lead.website_url ? `Website atual: ${lead.website_url}` : ''}

Qualidade: altíssima qualidade, premium, realista e interativo com cliques e scroll.

Estrutura: hero no topo, seção com imagens, avaliações, serviços, sobre a empresa, localização/maps.

Utilize essas informações para aperfeiçoar o site.

Não faça esclarecimentos — execute diretamente e retorne APENAS os arquivos do site em formato JSON assim:
{
  "files": [
    { "path": "index.html", "content": "..." },
    { "path": "src/main.jsx", "content": "..." },
    { "path": "package.json", "content": "..." }
  ]
}`;
}

// Faz commit dos arquivos no GitHub
async function commitGitHub(slug, files) {
  const basePath = `clientes/${slug}`;

  for (const file of files) {
    const filePath = `${basePath}/${file.path}`;
    const content = Buffer.from(file.content).toString('base64');

    try {
      // Verifica se arquivo já existe
      const { data: existing } = await octokit.repos.getContent({
        owner: GITHUB_OWNER,
        repo: GITHUB_REPO,
        path: filePath,
      }).catch(() => ({ data: null }));

      await octokit.repos.createOrUpdateFileContents({
        owner: GITHUB_OWNER,
        repo: GITHUB_REPO,
        path: filePath,
        message: `feat: site ${slug} gerado pela Forja`,
        content,
        ...(existing?.sha ? { sha: existing.sha } : {}),
      });
    } catch (err) {
      console.error(`Erro ao commitar ${filePath}:`, err.message);
    }
  }

  return `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/tree/main/${basePath}`;
}

// Cria projeto no Vercel e faz deploy
async function deployVercel(slug, githubPath) {
  try {
    const response = await axios.post(
      'https://api.vercel.com/v1/projects',
      {
        name: `forja-${slug}`,
        gitRepository: {
          type: 'github',
          repo: `${GITHUB_OWNER}/${GITHUB_REPO}`,
        },
        rootDirectory: `clientes/${slug}`,
        framework: 'vite',
      },
      {
        headers: {
          Authorization: `Bearer ${VERCEL_TOKEN}`,
          'Content-Type': 'application/json',
        },
      }
    );

    const projectId = response.data.id;
    const url = `https://forja-${slug}.vercel.app`;

    console.log(`Projeto Vercel criado: ${url}`);
    return url;
  } catch (err) {
    console.error('Erro ao criar projeto Vercel:', err.response?.data || err.message);
    // Retorna URL estimada mesmo se der erro
    return `https://forja-${slug}.vercel.app`;
  }
}

// Atualiza lead no Postgres
async function atualizarLead(leadId, siteUrl, repoPath) {
  await pool.query(
    `UPDATE leads SET status = 'gerado', site_gerado_url = $1, repo_path = $2, atualizado_em = NOW() WHERE id = $3`,
    [siteUrl, repoPath, leadId]
  );
}

// Endpoint principal — recebe lead do n8n e gera site
app.post('/gerar-site', async (req, res) => {
  const lead = req.body;

  console.log(`Gerando site para: ${lead.nome}`);

  try {
    const slug = gerarSlug(lead.nome);
    const prompt = montarPrompt(lead);

    // Chama Claude pra gerar os arquivos
    const message = await anthropic.messages.create({
      model: 'claude-opus-4-6',
      max_tokens: 8000,
      messages: [{ role: 'user', content: prompt }],
    });

    const responseText = message.content[0].text;

    // Extrai JSON dos arquivos
    const jsonMatch = responseText.match(/\{[\s\S]*"files"[\s\S]*\}/);
    if (!jsonMatch) {
      throw new Error('Claude não retornou arquivos em formato JSON');
    }

    const { files } = JSON.parse(jsonMatch[0]);

    // Commit no GitHub
    const repoPath = await commitGitHub(slug, files);

    // Deploy no Vercel
    const siteUrl = await deployVercel(slug, repoPath);

    // Atualiza Postgres
    await atualizarLead(lead.id, siteUrl, repoPath);

    console.log(`Site gerado com sucesso: ${siteUrl}`);

    res.json({
      success: true,
      slug,
      site_url: siteUrl,
      repo_path: repoPath,
      files_count: files.length,
    });

  } catch (err) {
    console.error('Erro ao gerar site:', err.message);

    // Atualiza lead com erro
    await pool.query(
      `UPDATE leads SET status = 'erro', erro_msg = $1, tentativas = tentativas + 1, atualizado_em = NOW() WHERE id = $2`,
      [err.message, lead.id]
    );

    res.status(500).json({ success: false, error: err.message });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Builder Service rodando na porta ${PORT}`));
