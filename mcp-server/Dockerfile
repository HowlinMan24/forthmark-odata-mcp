FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json tsconfig.json ./
RUN npm ci
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM node:22-alpine
WORKDIR /app
# A font, so chart images (sap_chart) have readable text.
RUN apk add --no-cache font-dejavu
ENV NODE_ENV=production PORT=3000
# The MCP Registry reads this label to check that the image belongs to the listed server.
LABEL io.modelcontextprotocol.server.name="io.github.HowlinMan24/forthmark-odata-mcp" \
      org.opencontainers.image.source="https://github.com/HowlinMan24/forthmark-odata-mcp" \
      org.opencontainers.image.licenses="MIT"
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY catalog ./catalog
COPY package.json ./
USER node
EXPOSE 3000
CMD ["node", "dist/index.js"]
