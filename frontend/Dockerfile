FROM node:22-alpine AS build
WORKDIR /site
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
# Text is compressed once here, so the gateway never spends its small CPU share on it.
RUN npm run build && find dist -type f \( -name '*.js' -o -name '*.css' -o -name '*.html' -o -name '*.svg' -o -name '*.bin' \) -exec gzip -9 -k {} +

FROM nginxinc/nginx-unprivileged:1.29-alpine

USER 0
# One worker: the gateway is given a quarter of one processor, and a worker for every core
# would have them all waiting on each other for it.
RUN apk upgrade --no-cache && rm -rf /usr/share/nginx/html/* \
  && sed -i 's/^worker_processes .*/worker_processes 1;/; s/#tcp_nopush/tcp_nopush/' /etc/nginx/nginx.conf \
  && grep -q '^worker_processes 1;' /etc/nginx/nginx.conf
USER 101

COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /site/dist /usr/share/nginx/html

EXPOSE 8080
