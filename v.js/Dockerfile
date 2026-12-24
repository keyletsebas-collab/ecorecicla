# Reciminsa Ops & Reciminsa Field Gateway (Versión v.js)
FROM node:20-alpine

WORKDIR /app

COPY package.json ./
COPY . ./

RUN mkdir -p /app/data

ENV NODE_ENV=production
ENV PORT=3040

EXPOSE 3040

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD wget -qO- http://localhost:3040/api/v1/health >/dev/null || exit 1

CMD ["node", "server.js"]

