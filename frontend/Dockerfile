FROM nginxinc/nginx-unprivileged:1.29-alpine

COPY index.html /usr/share/nginx/html/index.html
COPY patient.css /usr/share/nginx/html/patient.css
COPY patient.js /usr/share/nginx/html/patient.js
COPY nginx.conf /etc/nginx/conf.d/default.conf

EXPOSE 8080
