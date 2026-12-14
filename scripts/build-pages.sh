#!/usr/bin/env sh
# Assemble the GitHub Pages site in _site/: the app's static files only (no tests,
# no local server), plus a root page that opens the configurator.
set -eu
cd "$(dirname "$0")/.."
rm -rf _site
mkdir -p _site/apps
cp -R src layouts examples _site/
cp -R apps/web _site/apps/web
rm -f _site/apps/web/serve.py
cp LICENSE _site/
cat > _site/index.html <<'HTML'
<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>ZMK Next Configurator</title>
    <meta http-equiv="refresh" content="0; url=apps/web/" />
    <link rel="canonical" href="apps/web/" />
  </head>
  <body>
    <p><a href="apps/web/">Open the ZMK Next Configurator</a></p>
  </body>
</html>
HTML
echo "Built _site/"
