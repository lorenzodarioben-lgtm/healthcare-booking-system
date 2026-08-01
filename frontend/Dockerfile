FROM nginxinc/nginx-unprivileged:1.29-alpine

COPY index.html /usr/share/nginx/html/index.html
COPY patient.css /usr/share/nginx/html/patient.css
COPY patient.js /usr/share/nginx/html/patient.js
COPY admin.html /usr/share/nginx/html/admin.html
COPY admin.css /usr/share/nginx/html/admin.css
COPY admin.js /usr/share/nginx/html/admin.js
COPY nginx.conf /etc/nginx/conf.d/default.conf

EXPOSE 8080
