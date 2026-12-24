FROM node:22-alpine
ENV NODE_ENV=production PORT=3002
WORKDIR /app
COPY package.json ./
COPY src ./src
USER node
EXPOSE 3002
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "src/server.js"]
