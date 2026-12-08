FROM nginx:1.31.10-alpine-slim

# The upstream image lags Alpine security fixes (zlib, OpenSSL, BusyBox).
RUN apk upgrade --no-cache && rm /etc/nginx/conf.d/default.conf
COPY nginx.conf /etc/nginx/conf.d/suomiwow.conf
COPY maintenance.html /usr/share/nginx/html/maintenance.html

EXPOSE 80 443

CMD ["nginx", "-g", "daemon off;"]
