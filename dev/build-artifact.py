#!/usr/bin/env python3
"""Gera a prévia (CSS+JS inline, modo demo) a partir de public/.
  python3 dev/build-artifact.py saida.html   -> um HTML único
  python3 dev/build-artifact.py pasta/       -> pasta/index.html + pasta/dl/zapflow.zip.b64.txt (download embutido)"""
import re, sys, pathlib, subprocess
root = pathlib.Path(__file__).resolve().parent.parent / 'public'
css = (root/'app.css').read_text(); demo = (root/'demo.js').read_text(); app = (root/'app.js').read_text(); qrjs = (root/'qr.js').read_text()
head = '''<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>ZapFlow</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:wght@500;700&family=Geist:wght@400;500;600&family=Geist+Mono:wght@400;500;600&display=swap">
</head><body>
<style>
'''
out = head + css + '\n</style>\n<div id="root" style="height:100%"></div>\n<div id="modal-root"></div>\n<div id="toasts" aria-live="polite"></div>\n<script>window.__ZF_DEMO=true;</script>\n<script>\n' + qrjs + '\n</script>\n<script>\n' + demo + '\n</script>\n<script>\n' + app + '\n</script>\n'
out += '</body></html>\n'
dst = pathlib.Path(sys.argv[1])
if dst.suffix == '.html': dst.write_text(out)
else:
    (dst / 'dl').mkdir(parents=True, exist_ok=True); (dst / 'index.html').write_text(out)
    proj = pathlib.Path(__file__).resolve().parent.parent
    subprocess.run(['node', '-e', "import('./lib/setup.js').then(m=>require('fs').writeFileSync(process.argv[1],m.buildZip().toString('base64')))", str(dst / 'dl' / 'zapflow.zip.b64.txt')], cwd=proj, check=True)  # .zip não é servido como arquivo: vai em base64
print('bytes', len(out))
