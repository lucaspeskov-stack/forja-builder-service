FROM node:20-slim

WORKDIR /app

RUN apt-get update && apt-get install -y git && rm -rf /var/lib/apt/lists/*

RUN npm install -g @anthropic-ai/claude-code

RUN useradd -m -u 1001 builder
RUN chown -R builder:builder /app

COPY --chown=builder:builder package*.json ./
RUN npm install

COPY --chown=builder:builder . .

USER builder

EXPOSE 3000

CMD ["node", "index.js"]
