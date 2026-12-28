FROM nginxinc/nginx-unprivileged:1.29-alpine

USER 0
RUN apk upgrade --no-cache && rm -f /usr/share/nginx/html/index.html /usr/share/nginx/html/50x.html
USER 101

COPY nginx.conf /etc/nginx/conf.d/default.conf

EXPOSE 8080
