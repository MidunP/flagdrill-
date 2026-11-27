FROM node:20-alpine

WORKDIR /app

COPY package.json ./
RUN npm install

COPY src ./src

EXPOSE 4001
CMD ["./node_modules/.bin/tsx", "src/index.ts"]
