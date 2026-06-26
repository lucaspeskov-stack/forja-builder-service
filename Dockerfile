FROM node:20-slim

WORKDIR /app

# Instala git e outras dependências
RUN apt-get update && apt-get install -y git && rm -rf /var/lib/apt/lists/*

# Instala Claude Code globalmente
RUN npm install -g @anthropic-ai/claude-code

# Copia arquivos do projeto
COPY package*.json ./
RUN npm install

COPY . .

EXPOSE 3000

CMD ["node", "index.js"]
