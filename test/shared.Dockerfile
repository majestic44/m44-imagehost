FROM php:8.4-apache
RUN apt-get update \
    && apt-get install -y --no-install-recommends libjpeg62-turbo-dev libpng-dev libwebp-dev \
    && docker-php-ext-configure gd --with-jpeg --with-webp \
    && docker-php-ext-install -j2 gd pdo_mysql \
    && a2enmod rewrite \
    && rm -rf /var/lib/apt/lists/*
RUN printf '%s\n' '<Directory /var/www/html>' 'AllowOverride All' 'Require all granted' '</Directory>' \
    > /etc/apache2/conf-available/imagehost-test.conf \
    && a2enconf imagehost-test \
    && printf '%s\n' 'upload_max_filesize=20M' 'post_max_size=24M' > /usr/local/etc/php/conf.d/imagehost-test.ini
WORKDIR /var/www
COPY public/ html/
COPY --chown=www-data:www-data private/ private/
RUN mkdir html/imagehost && cp -a html/.htaccess html/*.* html/assets html/demo-assets html/imagehost/ \
    && sed -i '/RewriteEngine On/a RewriteRule ^imagehost(/|$) - [L]' html/.htaccess
ENV M44_PRIVATE_DIR=/var/www/private M44_ALLOW_HTTP=1
