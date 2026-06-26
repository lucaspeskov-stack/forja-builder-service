const express = require('express');
const { execSync, spawn } = require('child_process');
const { Pool } = require('pg');
const fs = require('fs');
const path = require('path');
const axios = require('axios');

const app = express();
app.use(express.json());

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

const GITHUB_TOKEN = process.env.GITHUB_TOKEN;
const GITHUB_OWNER = 'lucaspeskov-stack';
const GITHUB_REPO = 'nexus';
const VERCEL_TOKEN = process.env.VERCEL_TOKEN;
const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;

// Health check
app.get('/', (req, res) => res.json({ status: 'Builder Service v2 running' }));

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
function montarPrompt(lead, slug, workDir) {
  return `/ui-ux-pro-max construa um site sobre ${lead.categoria} localizado em ${lead.cidade}.

Nome: ${lead.nome}
Telefone: ${lead.telefone}
Endereço: ${lead.endereco}
${lead.rating ? `Avaliação: ${lead.rating} estrelas (${lead.total_reviews} avaliações)` : ''}
${lead.website_url ? `Website atual: ${lead.website_url}` : ''}

Qualidade: altíssima qualidade, premium, realista e interativo com cliques e scroll.

Estrutura: hero no topo, seção com imagens, avaliações, serviços, sobre a empresa, localização/maps.

Utilize essas informações para aperfeiçoar o site.

Crie o site na pasta atual (${workDir}).
Faça commit e push no GitHub no repositório ${GITHUB_OWNER}/${GITHUB_REPO} na pasta clientes/${slug}/.

Não faça esclarecimentos — execute diretamente.`;
}

// Roda Claude Code headless
function rodarClaudeCode(prompt, workDir) {
  return new Promise((resolve, reject) => {
    console.log(`Rodando Claude Code em: ${workDir}`);

    const claude = spawn('claude', [
      '-p', prompt,
      '--allowedTools', 'Bash,Read,Write,Edit',
      '--dangerously-skip-permissions',
      '--output-format', 'json'
    ], {
      cwd: workDir,
      env: {
        ...process.env,
        ANTHROPIC_API_KEY,
        GIT_AUTHOR_NAME: 'Forja Builder',
        GIT_AUTHOR_EMAIL: 'builder@forja.com.br',
        GIT_COMMITTER_NAME: 'Forja Builder',
        GIT_COMMITTER_EMAIL: 'builder@forja.com.br',
      },
      timeout: 300000 // 5 minutos
    });

    let output = '';
    let errorOutput = '';

    claude.stdout.on('data', (data) => {
      output += data.toString();
      console.log('[Claude]', data.toString().substring(0, 100));
    });

    claude.stderr.on('data', (data) => {
      errorOutput += data.toString();
    });

    claude.on('close', (code) => {
      if (code === 0) {
        resolve(output);
      } else {
        reject(new Error(`Claude Code falhou com código ${code}: ${errorOutput}`));
      }
    });

    claude.on('error', (err) => {
      reject(new Error(`Erro ao iniciar Claude Code: ${err.message}`));
    });
  });
}

// Prepara diretório de trabalho
function prepararDiretorio(slug) {
  const workDir = `/tmp/forja-${slug}-${Date.now()}`;
  fs.mkdirSync(workDir, { recursive: true });

  // Configura git
  execSync(`git init`, { cwd: workDir });
  execSync(`git config user.email "builder@forja.com.br"`, { cwd: workDir });
  execSync(`git config user.name "Forja Builder"`, { cwd: workDir });
  execSync(`git remote add origin https://${GITHUB_TOKEN}@github.com/${GITHUB_OWNER}/${GITHUB_REPO}.git`, { cwd: workDir });

  // Clona só a pasta clientes do nexus
  try {
    execSync(`git clone --depth 1 --filter=blob:none --sparse https://${GITHUB_TOKEN}@github.com/${GITHUB_OWNER}/${GITHUB_REPO}.git .`, { cwd: workDir });
    execSync(`git sparse-checkout set clientes/${slug}`, { cwd: workDir });
  } catch (err) {
    console.log('Clone falhou, inicializando repo vazio:', err.message);
  }

  return workDir;
}

// Cria projeto no Vercel
async function deployVercel(slug) {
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

    const url = `https://forja-${slug}.vercel.app`;
    console.log(`Projeto Vercel criado: ${url}`);
    return url;
  } catch (err) {
    console.error('Erro Vercel:', err.response?.data || err.message);
    return `https://forja-${slug}.vercel.app`;
  }
}

// Atualiza lead no Postgres
async function atualizarLead(leadId, siteUrl, repoPath, status = 'gerado') {
  await pool.query(
    `UPDATE leads SET status = $1, site_gerado_url = $2, repo_path = $3, atualizado_em = NOW() WHERE id = $4`,
    [status, siteUrl, repoPath, leadId]
  );
}

// Limpa diretório temporário
function limparDiretorio(workDir) {
  try {
    execSync(`rm -rf ${workDir}`);
  } catch (err) {
    console.error('Erro ao limpar diretório:', err.message);
  }
}

// Endpoint principal
app.post('/gerar-site', async (req, res) => {
  const lead = req.body;
  console.log(`\n=== Gerando site para: ${lead.nome} ===`);

  const slug = gerarSlug(lead.nome);
  const workDir = `/tmp/forja-${slug}-${Date.now()}`;

  try {
    // Prepara diretório
    fs.mkdirSync(workDir, { recursive: true });
    execSync(`git init`, { cwd: workDir });
    execSync(`git config user.email "builder@forja.com.br"`, { cwd: workDir });
    execSync(`git config user.name "Forja Builder"`, { cwd: workDir });
    execSync(`git remote add origin https://${GITHUB_TOKEN}@github.com/${GITHUB_OWNER}/${GITHUB_REPO}.git`, { cwd: workDir });

    // Monta prompt
    const prompt = montarPrompt(lead, slug, workDir);

    // Roda Claude Code headless
    await rodarClaudeCode(prompt, workDir);

    // Deploy no Vercel
    const siteUrl = await deployVercel(slug);
    const repoPath = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/tree/main/clientes/${slug}`;

    // Atualiza Postgres
    await atualizarLead(lead.id, siteUrl, repoPath);

    console.log(`✅ Site gerado: ${siteUrl}`);

    res.json({
      success: true,
      slug,
      site_url: siteUrl,
      repo_path: repoPath
    });

  } catch (err) {
    console.error('❌ Erro:', err.message);

    await pool.query(
      `UPDATE leads SET status = 'erro', erro_msg = $1, tentativas = tentativas + 1, atualizado_em = NOW() WHERE id = $2`,
      [err.message.substring(0, 500), lead.id]
    );

    res.status(500).json({ success: false, error: err.message });
  } finally {
    limparDiretorio(workDir);
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Builder Service v2 rodando na porta ${PORT}`));
