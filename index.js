const express = require('express');
const { spawn } = require('child_process');
const { execSync } = require('child_process');
const { Pool } = require('pg');
const fs = require('fs');
const axios = require('axios');

const app = express();
app.use(express.json());

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

const GITHUB_TOKEN = process.env.GITHUB_TOKEN;
const GITHUB_OWNER = 'lucaspeskov-stack';
const GITHUB_REPO = 'nexus';
const VERCEL_TOKEN = process.env.VERCEL_TOKEN;
const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;

app.get('/', (req, res) => res.json({ status: 'Builder Service v3 running' }));

function gerarSlug(nome) {
  return nome
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .substring(0, 40);
}

function montarPrompt(lead, slug) {
  return `Crie um site completo, moderno e premium para ${lead.nome}, um negócio de ${lead.categoria} localizado em ${lead.cidade}.

Informações do negócio:
- Nome: ${lead.nome}
- Telefone: ${lead.telefone}
- Endereço: ${lead.endereco}
${lead.rating ? `- Avaliação: ${lead.rating} estrelas (${lead.total_reviews} avaliações)` : ''}
${lead.website_url ? `- Website atual: ${lead.website_url}` : ''}

Requisitos técnicos:
- Stack: React + Vite + Tailwind CSS
- Qualidade: altíssima, premium, realista
- Totalmente responsivo
- Animações suaves no scroll
- Interativo com hover e cliques

Seções obrigatórias:
1. Hero com imagem de fundo e CTA
2. Serviços oferecidos
3. Avaliações/depoimentos
4. Sobre o negócio
5. Localização com Google Maps embed
6. Rodapé com contato e redes sociais

Passos a executar:
1. Crie todos os arquivos do projeto React+Vite na pasta atual
2. Execute: npm install
3. Execute: git add -A
4. Execute: git commit -m "feat: site ${slug} gerado pela Forja"
5. Execute: git push origin main

Execute tudo diretamente sem fazer perguntas ou pedir confirmações.`;
}

function rodarClaudeCode(prompt, workDir) {
  return new Promise((resolve, reject) => {
    console.log(`[Builder] Iniciando Claude Code em: ${workDir}`);

    const claude = spawn('claude', [
      '-p', prompt,
      '--model', 'claude-sonnet-4-5',
      '--allowedTools', 'Bash,Read,Write,Edit',
      '--dangerously-skip-permissions',
      '--output-format', 'json',
      '--max-turns', '30'
    ], {
      cwd: workDir,
      env: {
        ...process.env,
        ANTHROPIC_API_KEY,
        HOME: '/home/builder',
        GIT_AUTHOR_NAME: 'Forja Builder',
        GIT_AUTHOR_EMAIL: 'builder@forja.com.br',
        GIT_COMMITTER_NAME: 'Forja Builder',
        GIT_COMMITTER_EMAIL: 'builder@forja.com.br',
      },
      timeout: 600000
    });

    let output = '';
    let errorOutput = '';

    claude.stdout.on('data', (data) => {
      const text = data.toString();
      output += text;
      console.log('[Claude stdout]', text.substring(0, 500));
    });

    claude.stderr.on('data', (data) => {
      const text = data.toString();
      errorOutput += text;
      console.log('[Claude stderr]', text.substring(0, 500));
    });

    claude.on('close', (code) => {
      console.log(`[Builder] Claude Code terminou com código: ${code}`);
      console.log(`[Builder] Output total: ${output.length} chars`);

      if (code === 0) {
        resolve(output);
      } else {
        reject(new Error(`Claude Code falhou (código ${code}): ${errorOutput.substring(0, 500)}`));
      }
    });

    claude.on('error', (err) => {
      console.log(`[Builder] Erro spawn: ${err.message}`);
      reject(new Error(`Erro ao iniciar Claude Code: ${err.message}`));
    });
  });
}

function prepararDiretorio(slug) {
  const workDir = `/tmp/forja-${slug}-${Date.now()}`;
  fs.mkdirSync(workDir, { recursive: true });

  execSync(`git init -b main`, { cwd: workDir });
  execSync(`git config user.email "builder@forja.com.br"`, { cwd: workDir });
  execSync(`git config user.name "Forja Builder"`, { cwd: workDir });

  const remoteUrl = `https://${GITHUB_TOKEN}@github.com/${GITHUB_OWNER}/${GITHUB_REPO}.git`;
  execSync(`git remote add origin ${remoteUrl}`, { cwd: workDir });

  const clienteDir = `${workDir}/clientes/${slug}`;
  fs.mkdirSync(clienteDir, { recursive: true });

  console.log(`[Builder] Diretório preparado: ${clienteDir}`);
  return { workDir, clienteDir };
}

async function deployVercel(slug) {
  const projectName = `forja-${slug}`;

  try {
    await axios.post(
      'https://api.vercel.com/v1/projects',
      {
        name: projectName,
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
    console.log(`[Vercel] Projeto criado: ${projectName}`);
  } catch (err) {
    if (err.response?.data?.error?.code === 'conflict') {
      console.log(`[Vercel] Projeto já existe: ${projectName}`);
    } else {
      console.error('[Vercel] Erro:', err.response?.data || err.message);
    }
  }

  return `https://${projectName}.vercel.app`;
}

async function atualizarLead(leadId, siteUrl, repoPath, status = 'gerado') {
  await pool.query(
    `UPDATE leads SET status = $1, site_gerado_url = $2, repo_path = $3, atualizado_em = NOW() WHERE id = $4`,
    [status, siteUrl, repoPath, leadId]
  );
}

function limparDiretorio(workDir) {
  try {
    execSync(`rm -rf ${workDir}`);
    console.log(`[Builder] Diretório limpo: ${workDir}`);
  } catch (err) {
    console.error('[Builder] Erro ao limpar diretório:', err.message);
  }
}

app.post('/gerar-site', async (req, res) => {
  const lead = req.body;
  console.log(`\n=== Gerando site para: ${lead.nome} ===`);

  const slug = gerarSlug(lead.nome);
  let workDir = null;

  try {
    const dirs = prepararDiretorio(slug);
    workDir = dirs.workDir;

    const prompt = montarPrompt(lead, slug);

    await rodarClaudeCode(prompt, dirs.clienteDir);

    const siteUrl = await deployVercel(slug);
    const repoPath = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/tree/main/clientes/${slug}`;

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
    ).catch(() => {});

    res.status(500).json({ success: false, error: err.message });
  } finally {
    if (workDir) limparDiretorio(workDir);
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Builder Service v3 rodando na porta ${PORT}`));
