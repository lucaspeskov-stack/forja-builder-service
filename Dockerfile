FROM node:20-slim

WORKDIR /app

# Instala git
RUN apt-get update && apt-get install -y git && rm -rf /var/lib/apt/lists/*

# Instala Claude Code globalmente
RUN npm install -g @anthropic-ai/claude-code

# Cria usuário não-root
RUN useradd -m -u 1001 builder
RUN chown -R builder:builder /app

# Copia arquivos
COPY --chown=builder:builder package*.json ./
RUN npm install

COPY --chown=builder:builder . .

# Muda para usuário não-root
USER builder

EXPOSE 3000

CMD ["node", "index.js"]
