FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY dist ./dist
ENV BETHANNY_TRANSPORT=http BETHANNY_PORT=8791 BETHANNY_SKILLS_DIR=/skills
EXPOSE 8791
CMD ["node", "dist/server.js"]
