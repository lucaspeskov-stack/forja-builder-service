function rodarClaudeCode(prompt, workDir) {
  return new Promise((resolve, reject) => {
    console.log(`[Builder] Iniciando Claude Code em: ${workDir}`);
    console.log(`[Builder] Prompt: ${prompt.substring(0, 200)}...`);

    const claude = spawn('claude', [
      '-p', prompt,
      '--allowedTools', 'Bash,Read,Write,Edit',
      '--dangerously-skip-permissions',
      '--output-format', 'json'
    ], {
      cwd: workDir,
      env: {
        ...process.env,
        ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
        GIT_AUTHOR_NAME: 'Forja Builder',
        GIT_AUTHOR_EMAIL: 'builder@forja.com.br',
        GIT_COMMITTER_NAME: 'Forja Builder',
        GIT_COMMITTER_EMAIL: 'builder@forja.com.br',
      },
      timeout: 600000 // 10 minutos
    });

    let output = '';
    let errorOutput = '';

    claude.stdout.on('data', (data) => {
      const text = data.toString();
      output += text;
      console.log('[Claude stdout]', text.substring(0, 300));
    });

    claude.stderr.on('data', (data) => {
      const text = data.toString();
      errorOutput += text;
      console.log('[Claude stderr]', text.substring(0, 300));
    });

    claude.on('close', (code) => {
      console.log(`[Builder] Claude Code terminou com código: ${code}`);
      console.log(`[Builder] Output total: ${output.length} chars`);
      console.log(`[Builder] Error total: ${errorOutput.length} chars`);
      
      if (code === 0) {
        resolve(output);
      } else {
        reject(new Error(`Claude Code falhou com código ${code}: ${errorOutput.substring(0, 500)}`));
      }
    });

    claude.on('error', (err) => {
      console.log(`[Builder] Erro spawn: ${err.message}`);
      reject(new Error(`Erro ao iniciar Claude Code: ${err.message}`));
    });
  });
}
